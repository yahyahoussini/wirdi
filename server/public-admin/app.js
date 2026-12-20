// The Wirdi dashboard, in plain JavaScript with no build step. It talks only to /admin/api on its own
// host. Everything it shows is put on the page as text, never as HTML, so an email address or any
// other value from the server can never run as code.

const root = document.getElementById('app');
let me = null;

// ---- small helpers ----

/** Makes an element. Props starting with "on" are listeners; children that are null or false are skipped. */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

function svg(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs || {})) if (value !== null && value !== undefined) el.setAttribute(key, value);
  for (const kid of kids) if (kid) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

const count = (n) => Number(n).toLocaleString('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const shortDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const longDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const weekDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' });
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function bytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`;
}

/**
 * One call to the admin API. A 401 anywhere but the sign-in form means the session ended.
 * `file` is sent as it is, byte for byte (the Quran text file); everything else goes as JSON.
 */
async function api(method, path, body, file) {
  const res = await fetch(`/admin/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: file ? { 'Content-Type': 'text/plain' } : body ? { 'Content-Type': 'application/json' } : {},
    body: file || (body ? JSON.stringify(body) : undefined),
  });
  if (res.status === 204) return null;
  let data = null;
  try {
    data = await res.json();
  } catch {
    // An answer without JSON is handled below by its status.
  }
  if (!res.ok) {
    const err = new Error((data && data.message) || 'The request did not work. Try again.');
    err.status = res.status;
    if (res.status === 429) err.message = 'Too many tries. Wait a few minutes, then try again.';
    // A "too large" that is not the server's own came from the proxy in front of it.
    if (res.status === 413 && !(data && data.message)) err.message = 'The upload was refused as too large before it reached the Wirdi server. The proxy in front of it has to let 4 MB through.';
    throw err;
  }
  return data;
}

/** Runs a screen's loader and shows its error in the page; a lost session goes back to sign-in. */
async function load(target, work) {
  try {
    await work();
  } catch (err) {
    if (err.status === 401) {
      me = null;
      render();
      return;
    }
    target.replaceChildren(h('p', { class: 'error', role: 'alert' }, err.message));
  }
}

// ---- charts ----

/** A round top for the value axis: the smallest step of 1, 2 or 5 (times ten, a hundred…) that needs at most four. */
function axisFor(max) {
  if (max <= 0) return { top: 1, step: 1 };
  for (let power = 1; ; power *= 10) {
    for (const m of [1, 2, 5]) {
      const step = m * power;
      if (Math.ceil(max / step) <= 4) return { top: Math.ceil(max / step) * step, step };
    }
  }
}

/**
 * A bar chart of one number per day. `rows` is [{ day, value }], oldest first; a value of null means
 * the server withheld it (too few reports that day), which is drawn as a small dot and said in words.
 * Hover, touch or the arrow keys read out each day; the table under it holds the same numbers.
 * A row may carry `say`, its own words for the read-out. `axisTop` fixes the top of the value axis (a
 * day has five prayers at most). `withTable: false` leaves the table out when the page shows one already.
 */
function barChart({ title, unit, rows, withheldNote, axisTop, withTable = true }) {
  const shown = rows.filter((r) => r.value !== null);
  const total = shown.reduce((sum, r) => sum + r.value, 0);
  const peak = shown.reduce((best, r) => (best === null || r.value > best.value ? r : best), null);
  const sayValue = (r) => r.say || (r.value === null ? withheldNote || 'Not shown' : `${count(r.value)} ${unit}`);

  const tip = h('div', { class: 'tip', hidden: true, role: 'status' });
  const plot = h('div', { class: 'plot' }, tip);
  let active = -1;
  let bars = [];
  let geometry = null;

  function show(i) {
    if (active >= 0 && bars[active]) bars[active].classList.remove('on');
    active = i;
    if (i < 0 || !geometry) {
      tip.hidden = true;
      return;
    }
    if (bars[i]) bars[i].classList.add('on');
    tip.replaceChildren(h('strong', null, sayValue(rows[i])), longDay(rows[i].day));
    tip.hidden = false;
    const centre = geometry.left + (i + 0.5) * geometry.band;
    const left = Math.min(Math.max(0, centre - tip.offsetWidth / 2), geometry.width - tip.offsetWidth);
    const barTop = geometry.tops[i];
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(0, barTop - tip.offsetHeight - 6)}px`;
  }

  function draw() {
    const width = Math.max(220, Math.floor(plot.clientWidth));
    const height = 160;
    const left = 34;
    const right = 6;
    const top = 18;
    const bottom = 22;
    const plotH = height - top - bottom;
    const axis = axisTop ? { top: axisTop, step: Math.max(1, Math.ceil(axisTop / 5)) } : axisFor(peak ? peak.value : 0);
    const band = (width - left - right) / rows.length;
    // Thin bars with air between them: a little over half of each day's slot, and never thick.
    const barW = Math.max(2, Math.min(16, Math.round(band * 0.58)));
    const y = (value) => top + plotH - (value / axis.top) * plotH;
    const el = svg('svg', {
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      tabindex: '0',
      'aria-label': `${title}, last ${rows.length} days. Total ${count(total)} ${unit}${peak && peak.value ? `, highest ${count(peak.value)} on ${longDay(peak.day)}` : ''}. Use the arrow keys to read each day, or ${withTable ? 'open' : 'read'} the table below.`,
    });

    for (let tick = 0; tick <= axis.top; tick += axis.step) {
      el.append(svg('line', { class: 'grid-line', x1: left, x2: width - right, y1: y(tick) + 0.5, y2: y(tick) + 0.5 }));
      el.append(svg('text', { class: 'axis-text', x: left - 6, y: y(tick) + 4, 'text-anchor': 'end' }, axis.top >= 10000 ? compact.format(tick) : count(tick)));
    }
    const marks = [0, Math.floor((rows.length - 1) / 2), rows.length - 1];
    for (const i of new Set(marks)) {
      const anchor = i === 0 ? 'start' : i === rows.length - 1 ? 'end' : 'middle';
      const x = i === 0 ? left : i === rows.length - 1 ? width - right : left + (i + 0.5) * band;
      el.append(svg('text', { class: 'axis-text', x, y: height - 6, 'text-anchor': anchor }, shortDay(rows[i].day)));
    }

    bars = [];
    const tops = [];
    rows.forEach((row, i) => {
      const x = left + i * band + (band - barW) / 2;
      const base = top + plotH;
      let mark = null;
      if (row.value === null) {
        mark = svg('circle', { class: 'withheld', cx: x + barW / 2, cy: base - 4, r: 1.5 });
        tops.push(base - 8);
      } else if (row.value > 0) {
        const barTop = Math.min(y(row.value), base - 1);
        const r = Math.min(4, barW / 2, base - barTop);
        // Rounded at the data end, square on the baseline.
        mark = svg('path', { class: 'bar', d: `M${x},${base}V${barTop + r}Q${x},${barTop} ${x + r},${barTop}H${x + barW - r}Q${x + barW},${barTop} ${x + barW},${barTop + r}V${base}Z` });
        tops.push(barTop);
      } else {
        tops.push(base);
      }
      bars.push(mark);
      if (mark) el.append(mark);
    });
    // One label only, on the highest day; the axis, the read-out and the table carry the rest.
    if (peak && peak.value > 0) {
      const i = rows.indexOf(peak);
      const x = Math.min(Math.max(left + (i + 0.5) * band, left + 12), width - right - 12);
      el.append(svg('text', { class: 'bar-label', x, y: tops[i] - 5, 'text-anchor': 'middle' }, peak.value >= 10000 ? compact.format(peak.value) : count(peak.value)));
    }
    // The whole column of a day answers to the pointer, not just the thin bar.
    rows.forEach((row, i) => {
      const hit = svg('rect', { class: 'hit', x: left + i * band, y: 0, width: band, height });
      hit.addEventListener('pointerenter', () => show(i));
      hit.addEventListener('pointerdown', () => show(i));
      el.append(hit);
    });
    // A finger leaves the chart the moment it lifts, so on touch the read-out stays until a tap elsewhere.
    el.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') show(-1); });
    el.addEventListener('blur', () => show(-1));
    el.addEventListener('focus', () => { if (el.matches(':focus-visible') && active < 0) show(rows.length - 1); });
    el.addEventListener('keydown', (event) => {
      const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (event.key === 'Escape') show(-1);
      if (!move) return;
      event.preventDefault();
      show(Math.min(rows.length - 1, Math.max(0, (active < 0 ? (move > 0 ? -1 : rows.length) : active) + move)));
    });

    geometry = { left, band, width, tops };
    const old = plot.querySelector('svg');
    if (old) old.replaceWith(el);
    else plot.append(el);
    active = -1;
    tip.hidden = true;
  }

  const table = withTable && h('table', null,
    h('thead', null, h('tr', null, h('th', null, 'Day'), h('th', { class: 'num' }, title))),
    h('tbody', null, rows.slice().reverse().map((r) => h('tr', null, h('td', null, longDay(r.day)), h('td', { class: 'num' }, r.value === null ? 'not shown' : count(r.value))))));
  const figure = h('figure', { class: 'chart card' },
    h('figcaption', null, h('span', { class: 'chart-title' }, title), h('span', { class: 'chart-sum' }, `${count(total)} in ${rows.length} days`)),
    plot,
    table && h('details', { class: 'table-view' }, h('summary', null, 'Show as a table'), h('div', { class: 'scroll' }, table)));

  // Drawn at the real width so the text keeps its size on a phone; drawn again when the width changes.
  let lastWidth = 0;
  new ResizeObserver(() => {
    const width = Math.floor(plot.clientWidth);
    if (width && width !== lastWidth) {
      lastWidth = width;
      draw();
    }
  }).observe(plot);
  return figure;
}

// ---- screens ----

function signInScreen() {
  const email = h('input', { type: 'email', id: 'email', autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', id: 'password', autocomplete: 'current-password', required: true });
  const button = h('button', { class: 'btn primary', type: 'submit' }, 'Sign in');
  const problem = h('p', { class: 'error', role: 'alert', hidden: true });
  const form = h('form', {
    class: 'card',
    onsubmit: async (event) => {
      event.preventDefault();
      button.disabled = true;
      problem.hidden = true;
      try {
        await api('POST', '/login', { email: email.value.trim(), password: password.value });
        me = await api('GET', '/me');
        render();
      } catch (err) {
        problem.textContent = err.status === 401 || err.status === 400 ? 'The email or the password is not right.' : err.message;
        problem.hidden = false;
        button.disabled = false;
      }
    },
  },
  h('div', null, h('label', { htmlFor: 'email' }, 'Email'), email),
  h('div', null, h('label', { htmlFor: 'password' }, 'Password'), password),
  button, problem);
  root.replaceChildren(h('div', { class: 'signin' },
    h('div', { class: 'mark' }, h('img', { src: 'favicon.svg', alt: '' }), h('h1', null, 'Wirdi admin')),
    form));
  email.focus();
}

function tile(label, value, sub, extra) {
  return h('div', { class: `card tile${extra ? ` ${extra}` : ''}` }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub && h('div', { class: 'sub' }, sub));
}

function shares(title, values, names) {
  const total = Object.values(values).reduce((a, b) => a + b, 0);
  return h('div', { class: 'card' }, h('h2', null, title),
    h('div', { class: 'shares' }, Object.entries(names).map(([key, name]) => {
      const fill = h('span', { class: 'fill' });
      fill.style.width = `${total ? (values[key] / total) * 100 : 0}%`;
      return h('div', { class: 'share' }, h('span', null, name), h('span', { class: 'track' }, fill), h('span', { class: 'n' }, count(values[key] || 0)));
    })));
}

async function overviewScreen(view) {
  view.replaceChildren(h('p', { class: 'loading' }, 'Loading…'));
  const o = await api('GET', '/overview');
  const least = o.pulseMinReports;
  const pulse = (key) => o.pulse.map((p) => ({ day: p.day, value: p[key] }));
  view.replaceChildren(
    h('div', { class: 'head' }, h('h1', null, 'Overview'), h('span', { class: 'muted small' }, `Server day: ${longDay(o.today)} (UTC)`)),
    h('section', { class: 'notice' },
      h('h2', null, 'What this dashboard can and cannot show'),
      o.sharing === false && h('p', { class: 'switched-off' },
        h('strong', null, 'Sharing is switched off on this server.'),
        ' No phone can switch it on and no new progress is taken (the setting ALLOW_SHARING is 0). What a person shared before stays until they erase it, which they can still do at any time.'),
      h('p', null, 'For anyone who has not agreed to share their progress, it cannot show what a person prays or reads. Their prayers, Quran pages and adhkar stay on the phone; the server does not hold them, so nobody here can look them up. For them an account is an email address, a language, a platform and the day it was last used.'),
      h('p', null, 'A person who switched sharing on, with a separate yes, sends one line a day: how many prayers (and how many on time), Quran pages, adhkar sets and counter taps, and their streak. Never which prayer, which page or at what hour. They can stop at any time, and what they shared is erased in the same step. Opening one person’s page is written to the audit log. A backup is encrypted on the phone and cannot be opened here.')),
    h('div', { class: 'tiles' },
      tile('Accounts', count(o.accounts.total), `${count(o.accounts.active)} active · ${count(o.accounts.disabled)} disabled`, 'hero'),
      tile('Seen in the last 7 days', count(o.seen.last7), 'accounts'),
      tile('Seen in the last 30 days', count(o.seen.last30), 'accounts'),
      tile('Backups stored', count(o.backups.count), 'encrypted, unreadable here'),
      tile('Backup space', bytes(o.backups.bytes), 'in total')),
    h('div', { class: 'grid2' },
      shares('Accounts by language', o.byLang, { en: 'English', fr: 'French', ar: 'Arabic' }),
      shares('Accounts by platform', o.byPlatform, { android: 'Android', ios: 'iPhone', web: 'Web' })),
    barChart({ title: 'New accounts per day', unit: 'new accounts', rows: o.newPerDay.map((d) => ({ day: d.day, value: d.count })) }),
    h('h2', { class: 'section-title' }, 'Totals from phones that share them'),
    h('p', { class: 'section-note' }, `A phone whose owner opted in to these totals sends one line a day: how many prayers, pages and adhkar, with no account and no address. This is apart from the progress a person shares under their account. Only the sums are kept. A day’s sums are shown once at least ${least} phones reported that day; below that they stay hidden (a small dot), because a sum of very few is close to one person’s day.`),
    h('div', { class: 'grid2' },
      barChart({ title: 'Reports per day', unit: 'reports', rows: pulse('reports') }),
      barChart({ title: 'Prayers logged per day', unit: 'prayers', rows: pulse('prayers'), withheldNote: `Hidden: fewer than ${least} reports` }),
      barChart({ title: 'Quran pages per day', unit: 'pages', rows: pulse('pages'), withheldNote: `Hidden: fewer than ${least} reports` }),
      barChart({ title: 'Adhkar sets per day', unit: 'adhkar sets', rows: pulse('adhkar'), withheldNote: `Hidden: fewer than ${least} reports` })));
}

/**
 * A small window that asks before a change. With `mustType`, the button works only once that text is
 * typed; `typeLabel` says what to type when it is not an email address.
 */
function ask({ title, text, action, danger, mustType, typeLabel, onYes }) {
  const typed = mustType ? h('input', { type: 'text', id: 'confirm-text', autocomplete: 'off' }) : null;
  const yes = h('button', { class: `btn ${danger ? 'danger solid' : 'primary'}`, type: 'submit', disabled: !!mustType }, action);
  const problem = h('p', { class: 'error', role: 'alert', hidden: true });
  const box = h('dialog', null);
  if (typed) typed.addEventListener('input', () => { yes.disabled = typed.value.trim().toLowerCase() !== mustType.toLowerCase(); });
  box.append(h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      yes.disabled = true;
      try {
        await onYes();
        box.close();
      } catch (err) {
        problem.textContent = err.message;
        problem.hidden = false;
        yes.disabled = false;
      }
    },
  },
  h('h2', null, title), h('p', null, text),
  typed && h('div', null, h('label', { htmlFor: 'confirm-text' }, typeLabel || 'Type the email address to confirm'), typed),
  problem,
  h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => box.close() }, 'Cancel'), yes)));
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
}

function pager(data, noun, go) {
  return h('div', { class: 'pager' },
    h('span', { class: 'muted small' }, `Page ${data.page} of ${data.pages} · ${count(data.total)} ${noun}`),
    h('div', { class: 'btns' },
      h('button', { class: 'btn', disabled: data.page <= 1, onclick: () => go(data.page - 1) }, 'Previous'),
      h('button', { class: 'btn', disabled: data.page >= data.pages, onclick: () => go(data.page + 1) }, 'Next')));
}

// What the account list was last asked for. Kept while the dashboard is open, so coming back from one
// account's page lands on the same search and the same page of the list.
const listState = { q: '', status: '', page: 1 };

/** What the list says about sharing, kept short: the streak, then the sums of the last 7 days. */
function sharingCell(a) {
  if (!a.sharing) return h('span', { class: 'muted' }, 'no');
  const week = a.last7;
  return h('div', { class: 'shared' },
    h('span', { class: 'shared-top' }, h('span', { class: 'badge sharing' }, 'shares'), `streak ${count(a.streak)}`),
    h('span', { class: 'shared-week' }, week.days
      ? `7 days: ${week.prayers}/35 prayers · ${count(week.pages)} pages · ${count(week.adhkar)} adhkar`
      : '7 days: nothing sent'));
}

async function accountsScreen(view) {
  const state = listState;
  const list = h('div', null);
  let timer = 0;
  const search = h('input', { type: 'search', id: 'q', placeholder: 'Part of an email address, or an account id', autocomplete: 'off' });
  const status = h('select', { id: 'status' }, h('option', { value: '' }, 'All'), h('option', { value: 'active' }, 'Active'), h('option', { value: 'disabled' }, 'Disabled'));
  search.value = state.q;
  status.value = state.status;

  const refresh = () => load(list, async () => {
    const data = await api('GET', `/accounts?q=${encodeURIComponent(state.q)}&status=${state.status}&page=${state.page}`);
    const cell = (label, value, cls) => h('td', { 'data-label': label, class: cls }, value);
    const rows = data.items.map((a) => h('tr', null,
      cell('Email', h('a', { href: `#/accounts/${a.id}` }, a.email), 'email'),
      cell('Created', shortDay(a.createdDay)),
      cell('Last seen', shortDay(a.lastSeenDay)),
      cell('Language', a.lang),
      cell('Platform', a.platform),
      cell('Backup', a.hasBackup ? 'yes' : 'no'),
      cell('Shared progress', sharingCell(a)),
      cell('Status', h('span', { class: `badge ${a.status}` }, a.status)),
      h('td', { class: 'actions' },
        a.status === 'active'
          ? h('button', { class: 'btn small', onclick: () => ask({
            title: 'Disable this account?',
            text: `${a.email} is signed out on every phone and cannot sign in until you enable the account again. Nothing is erased.`,
            action: 'Disable',
            onYes: async () => { await api('PATCH', `/accounts/${a.id}`, { status: 'disabled' }); refresh(); },
          }) }, 'Disable')
          : h('button', { class: 'btn small', onclick: async (event) => {
            event.target.disabled = true;
            await load(list, async () => { await api('PATCH', `/accounts/${a.id}`, { status: 'active' }); });
            refresh();
          } }, 'Enable'),
        h('button', { class: 'btn small danger', onclick: () => ask({
          title: 'Delete this account?',
          text: `This erases ${a.email}, its backup and any progress it shared from the server for good. It cannot be undone. What is on the person’s phone stays there.`,
          action: 'Delete for good',
          danger: true,
          mustType: a.email,
          onYes: async () => { await api('DELETE', `/accounts/${a.id}`); refresh(); },
        }) }, 'Delete'))));
    list.replaceChildren(
      h('div', { class: 'card table-card wide' }, rows.length
        ? h('table', { class: 'stack' },
          h('thead', null, h('tr', null, ['Email', 'Created', 'Last seen', 'Language', 'Platform', 'Backup', 'Shared progress', 'Status', ''].map((t) => h('th', null, t)))),
          h('tbody', null, rows))
        : h('p', { class: 'empty' }, state.q || state.status ? 'No account matches.' : 'No account yet.')),
      pager(data, data.total === 1 ? 'account' : 'accounts', (page) => { state.page = page; refresh(); }));
  });

  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { state.q = search.value.trim(); state.page = 1; refresh(); }, 250);
  });
  status.addEventListener('change', () => { state.status = status.value; state.page = 1; refresh(); });
  view.replaceChildren(
    h('div', { class: 'head' }, h('h1', null, 'Accounts'), h('span', { class: 'muted small' }, 'Press an email address to open the account. Each opening is written to the audit log.')),
    h('div', { class: 'filters' },
      h('div', null, h('label', { htmlFor: 'q' }, 'Search'), search),
      h('div', null, h('label', { htmlFor: 'status' }, 'Status'), status)),
    list);
  await refresh();
}

const LANG_NAMES = { en: 'English', fr: 'French', ar: 'Arabic' };
const PLATFORM_NAMES = { android: 'Android', ios: 'iPhone', web: 'Web' };

const fact = (label, value) => h('div', null, h('dt', null, label), h('dd', null, value));

/** Said in place of the numbers when a person does not share. There is nothing else to show. */
function notSharing() {
  return h('section', { class: 'notice' },
    h('h2', null, 'This person does not share their progress'),
    h('p', null, 'So there is nothing more to show: the server holds no prayer, page or adhkar numbers for this account. Sharing is switched on by the person, in the app, with a separate yes, and they can switch it off again at any time.'));
}

/** The numbers a person shares: the streak, the last 7 days, two small charts and the table of 60 days. */
function sharedProgress(a, p) {
  // Every day gets a line, also the days for which the phone sent nothing. The 60 days end today;
  // they stretch a little if this computer's clock and the server's do not agree, so no row is left out.
  const byDay = new Map(p.days.map((d) => [d.day, d]));
  const today = new Date().toISOString().slice(0, 10);
  const last = p.days.length ? p.days[p.days.length - 1].day : today;
  const end = last > today ? last : today;
  const first = p.days.length ? p.days[0].day : end;
  const start = first < addDays(end, -59) ? first : addDays(end, -59);
  const days = [];
  for (let day = start; day <= end && days.length < 70; day = addDays(day, 1)) days.push(day);

  const week = a.last7;
  const rows = (key, say) => days.map((day) => {
    const d = byDay.get(day);
    return d ? { day, value: d[key], say: say && say(d) } : { day, value: 0, say: 'Nothing sent' };
  });
  const num = (value) => h('td', { class: 'num' }, count(value));
  // The weekday is the first thing to go on a narrow phone (the style sheet hides it there).
  const dayCell = (day) => h('td', null, h('span', { class: 'weekday' }, `${weekDay(day)}, `), shortDay(day));
  const table = h('table', { class: 'days' },
    h('thead', null, h('tr', null, h('th', null, 'Day'), ['Prayers', 'On time', 'Pages', 'Adhkar', 'Counter'].map((t) => h('th', { class: 'num' }, t)))),
    h('tbody', null, days.slice().reverse().map((day) => {
      const d = byDay.get(day);
      return d
        ? h('tr', null, dayCell(day), num(d.prayers), num(d.onTime), num(d.pages), num(d.adhkar), num(d.tasbih))
        : h('tr', { class: 'gap' }, dayCell(day), h('td', { class: 'num', colSpan: 5 }, 'nothing sent'));
    })));

  return [
    h('h2', { class: 'section-title' }, 'Shared progress'),
    h('p', { class: 'section-note' },
      `This person agreed to share their progress on ${p.consentDay ? longDay(p.consentDay) : 'a day that was not kept'}. `,
      p.updatedDay ? `Their phone last sent numbers on ${longDay(p.updatedDay)}. ` : 'Their phone has sent nothing yet. ',
      'These are daily counts: how many, never which prayer, which page or at what hour.'),
    h('div', { class: 'tiles' },
      tile('Streak', count(p.streak), p.streak === 1 ? 'day in a row' : 'days in a row'),
      tile('Prayers, last 7 days', `${week.prayers} of 35`, `${week.onTime} on time`),
      tile('Quran pages, last 7 days', count(week.pages)),
      tile('Adhkar sets, last 7 days', count(week.adhkar)),
      tile('Days sent, last 7', `${week.days} of 7`)),
    h('div', { class: 'grid2' },
      barChart({ title: 'Prayers per day', unit: 'prayers', axisTop: 5, withTable: false, rows: rows('prayers', (d) => `${d.prayers} prayers, ${d.onTime} on time`) }),
      barChart({ title: 'Quran pages per day', unit: 'pages', withTable: false, rows: rows('pages') })),
    h('h2', { class: 'section-title' }, `The last ${days.length} days`),
    h('p', { class: 'section-note' }, 'Newest first. “Counter” is the total of the tasbih counter that day.'),
    h('div', { class: 'card table-card' }, h('div', { class: 'days-scroll' }, table)),
  ];
}

/** One account: what the server holds about it, and what the person shares, when they share. */
async function accountScreen(view, id) {
  const body = h('div', null, h('p', { class: 'loading' }, 'Loading…'));
  view.replaceChildren(h('p', { class: 'crumb' }, h('a', { href: '#/accounts' }, '← All accounts')), body);
  await load(body, async () => {
    const { account: a, progress } = await api('GET', `/accounts/${id}`);
    body.replaceChildren(
      h('div', { class: 'head' }, h('h1', { class: 'email' }, a.email), h('span', { class: 'muted small' }, 'Opening this page was written to the audit log.')),
      h('div', { class: 'card account-card' },
        h('h2', null, 'Account'),
        h('dl', { class: 'facts' },
          fact('Status', h('span', { class: `badge ${a.status}` }, a.status)),
          fact('Created', longDay(a.createdDay)),
          fact('Last seen', longDay(a.lastSeenDay)),
          fact('Language', LANG_NAMES[a.lang] || a.lang),
          fact('Platform', PLATFORM_NAMES[a.platform] || a.platform),
          fact('Backup', a.hasBackup ? 'yes, encrypted' : 'no'),
          fact('Shares progress', a.sharing ? 'yes' : 'no'),
          fact('Account id', h('code', null, a.id)))),
      ...(progress ? sharedProgress(a, progress) : [notSharing()]));
  });
}

// ---- content: the Quran text and the daily facts ----

// The same ceiling as the server's. Checked here too, so a wrong file is not sent for nothing.
const QURAN_FILE_MAX = 4 * 1024 * 1024;
const FACT_LANGS = [['ar', 'Arabic'], ['fr', 'French'], ['en', 'English']];
// What the list of facts was last asked for; kept while the dashboard is open, like the account list.
const factsState = { status: '', page: 1 };

/** The start of a fact, short enough for one line of the list: the first language that has a text. */
function preview(f) {
  const chars = Array.from((f.en || f.fr || f.ar).replace(/\s+/g, ' '));
  return chars.length > 90 ? `${chars.slice(0, 90).join('')}…` : chars.join('');
}

/**
 * The Quran text: what is stored now, and the one way to change it, which is a whole new file.
 * `q` is null when nothing is stored. `after(message)` draws the card again once something changed.
 */
function quranCard(q, after, said) {
  const file = h('input', { type: 'file', id: 'quran-file', accept: '.txt,text/plain' });
  const upload = h('button', { class: 'btn primary', type: 'button' }, q ? 'Upload and replace' : 'Upload');
  const problem = h('p', { class: 'error', role: 'alert', hidden: true });
  const refuse = (text) => {
    problem.textContent = text;
    problem.hidden = false;
  };
  upload.addEventListener('click', async () => {
    const chosen = file.files && file.files[0];
    problem.hidden = true;
    if (!chosen) {
      refuse('Choose the file first.');
      return;
    }
    if (chosen.size > QURAN_FILE_MAX) {
      refuse('The file is larger than 4 MB. The Tanzil file is much smaller: is this the right one?');
      return;
    }
    upload.disabled = true;
    try {
      // The file itself is handed over, not its text: reading it here could change a byte.
      await api('PUT', '/content/quran', null, chosen);
      await after('The file was checked and stored.');
    } catch (err) {
      if (err.status === 401) {
        me = null;
        render();
        return;
      }
      // The server's own sentence says what is wrong with the file.
      refuse(err.message);
      upload.disabled = false;
    }
  });
  const remove = q && h('button', { class: 'btn danger', type: 'button', onclick: () => ask({
    title: 'Delete the Quran text?',
    text: 'The server will hold no Quran text, and the app will find none to download until you upload the file again. A phone that already has it keeps its copy.',
    action: 'Delete',
    danger: true,
    mustType: 'delete',
    typeLabel: 'Type the word delete to confirm',
    onYes: async () => {
      await api('DELETE', '/content/quran');
      await after('The Quran text was deleted.');
    },
  }) }, 'Delete');

  return h('section', { class: 'card content-card' },
    h('h2', null, 'Quran text'),
    h('p', { class: 'form-note' }, 'Upload the file from the Tanzil Project unchanged. Its terms allow exact copies only and ask for a credit, which the app shows.'),
    q
      ? [
        h('dl', { class: 'facts' },
          fact('Stored since', longDay(q.uploadedDay)),
          fact('Size', bytes(q.bytes)),
          fact('Ayahs', count(q.ayahs)),
          fact('Version', count(q.version)),
          fact('SHA-256 of the file', h('code', null, q.sha256))),
        h('h3', { class: 'sub-title' }, 'The notice that came with the file'),
        // The file's own lines, put on the page as text.
        h('pre', { class: 'notice-lines', tabindex: '0' }, q.notice.join('\n')),
      ]
      : h('p', { class: 'none-yet' }, 'No Quran text is stored yet, so the app has none to download.'),
    h('div', { class: 'upload' },
      h('div', { class: 'pick' }, h('label', { htmlFor: 'quran-file' }, q ? 'Another file, to replace this one' : 'The file to upload'), file),
      h('div', { class: 'row-btns' }, upload, remove)),
    said && h('p', { class: 'ok', role: 'status' }, said),
    problem);
}

/** The Quran text card, the form for one fact, and the list of facts. */
async function contentScreen(view) {
  const state = factsState;
  const quranBox = h('div', null, h('p', { class: 'loading' }, 'Loading…'));
  const sums = h('p', { class: 'section-note' });
  const list = h('div', null);
  // The fact that is in the form now, or null while the form adds a new one.
  let editing = null;

  const showSums = (f) => {
    sums.textContent = `${count(f.total)} ${f.total === 1 ? 'fact' : 'facts'}: ${count(f.published)} published, ${count(f.drafts)} ${f.drafts === 1 ? 'draft' : 'drafts'}. The app shows one published fact a day.`;
  };
  const showQuran = (said) => load(quranBox, async () => {
    const c = await api('GET', '/content');
    showSums(c.facts);
    quranBox.replaceChildren(quranCard(c.quran, showQuran, said));
  });

  // ---- the form ----
  const boxes = Object.fromEntries(FACT_LANGS.map(([lang]) => [lang, h('textarea', {
    id: `fact-${lang}`,
    lang,
    // Arabic is written from the right; the other two from the left.
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    rows: 4,
    maxLength: 700,
  })]));
  const source = h('input', { type: 'text', id: 'fact-source', required: true, maxLength: 300, autocomplete: 'off' });
  const status = h('select', { id: 'fact-status' }, h('option', { value: 'draft' }, 'Draft'), h('option', { value: 'published' }, 'Published'));
  const formTitle = h('h2', null);
  const save = h('button', { class: 'btn primary', type: 'submit' });
  const cancel = h('button', { class: 'btn', type: 'button', onclick: () => fill(null) }, 'Cancel');
  const saved = h('p', { class: 'ok', role: 'status', hidden: true });
  const problem = h('p', { class: 'error', role: 'alert', hidden: true });

  /** Puts a fact in the form to change it, or empties the form for a new one. */
  function fill(f) {
    editing = f;
    for (const [lang] of FACT_LANGS) boxes[lang].value = f ? f[lang] : '';
    source.value = f ? f.source : '';
    status.value = f ? f.status : 'draft';
    formTitle.textContent = f ? `Change fact ${f.id}` : 'Add a fact';
    save.textContent = f ? 'Save the changes' : 'Add the fact';
    cancel.hidden = !f;
    problem.hidden = true;
  }

  const form = h('form', {
    class: 'card content-card fact-form',
    onsubmit: async (event) => {
      event.preventDefault();
      const body = { ar: boxes.ar.value, fr: boxes.fr.value, en: boxes.en.value, source: source.value, status: status.value };
      const publishes = body.status === 'published' && (!editing || editing.status !== 'published');
      const send = async () => {
        if (editing) await api('PATCH', `/content/facts/${editing.id}`, body);
        else await api('POST', '/content/facts', body);
        saved.textContent = body.status === 'published' ? 'Saved. The app shows this fact.' : 'Saved as a draft. The app does not show it.';
        saved.hidden = false;
        fill(null);
        await showFacts();
      };
      problem.hidden = true;
      saved.hidden = true;
      // Publishing asks first, from the form as from the list.
      if (publishes) {
        askToPublish(body.source, send);
        return;
      }
      save.disabled = true;
      try {
        await send();
      } catch (err) {
        if (err.status === 401) {
          me = null;
          render();
          return;
        }
        problem.textContent = err.message;
        problem.hidden = false;
      }
      save.disabled = false;
    },
  },
  formTitle,
  h('p', { class: 'form-note' }, 'Each fact needs its source. Have someone qualified check a religious text before you publish it.'),
  h('div', { class: 'fact-texts' }, FACT_LANGS.map(([lang, name]) => h('div', null, h('label', { htmlFor: `fact-${lang}` }, name), boxes[lang]))),
  h('div', { class: 'fact-meta' },
    h('div', null, h('label', { htmlFor: 'fact-source' }, 'Source (needed): where this comes from'), source),
    h('div', null, h('label', { htmlFor: 'fact-status' }, 'Status'), status)),
  h('div', { class: 'row-btns' }, save, cancel),
  saved, problem);

  // ---- the list ----
  function askToPublish(sourceText, onYes) {
    ask({
      title: 'Publish this fact?',
      text: `The app will show it to everyone, with its source (${sourceText}). Have someone qualified check a religious text before you publish it.`,
      action: 'Publish',
      onYes,
    });
  }
  const setStatus = (f, next) => api('PATCH', `/content/facts/${f.id}`, { status: next }).then(() => {
    if (editing && editing.id === f.id) fill(null);
    return showFacts();
  });

  const filter = h('select', { id: 'facts-status' }, h('option', { value: '' }, 'All'), h('option', { value: 'published' }, 'Published'), h('option', { value: 'draft' }, 'Drafts'));
  filter.value = state.status;
  filter.addEventListener('change', () => {
    state.status = filter.value;
    state.page = 1;
    showFacts();
  });

  function showFacts() {
    return load(list, async () => {
      const [c, data] = await Promise.all([api('GET', '/content'), api('GET', `/content/facts?status=${state.status}&page=${state.page}`)]);
      // The last fact of the last page was deleted or changed its status: show the page before it.
      if (data.page > data.pages) {
        state.page = data.pages;
        await showFacts();
        return;
      }
      showSums(c.facts);
      const cell = (label, value, cls) => h('td', { 'data-label': label, class: cls }, value);
      const rows = data.items.map((f) => h('tr', null,
        cell('Status', h('span', { class: `badge ${f.status}` }, f.status)),
        // dir="auto" lets a line of Arabic start from the right and a line of French from the left.
        cell('Fact', h('div', { class: 'preview' },
          h('span', { dir: 'auto' }, preview(f)),
          h('span', { class: 'langs' }, FACT_LANGS.filter(([lang]) => f[lang]).map(([, name]) => name).join(' · '))), 'fact-text'),
        cell('Source', f.source, 'source'),
        cell('Changed', shortDay(f.updatedDay)),
        h('td', { class: 'actions' },
          h('button', { class: 'btn small', onclick: () => { saved.hidden = true; fill(f); boxes.ar.focus(); } }, 'Change'),
          f.status === 'draft'
            ? h('button', { class: 'btn small', onclick: () => askToPublish(f.source, () => setStatus(f, 'published')) }, 'Publish')
            : h('button', { class: 'btn small', onclick: () => ask({
              title: 'Unpublish this fact?',
              text: 'The app stops showing it. It stays here as a draft, and you can publish it again.',
              action: 'Unpublish',
              onYes: () => setStatus(f, 'draft'),
            }) }, 'Unpublish'),
          h('button', { class: 'btn small danger', onclick: () => ask({
            title: 'Delete this fact?',
            text: `Fact ${f.id} (“${preview(f)}”) is erased from the server for good.${f.status === 'published' ? ' The app stops showing it.' : ''}`,
            action: 'Delete for good',
            danger: true,
            onYes: async () => {
              await api('DELETE', `/content/facts/${f.id}`);
              if (editing && editing.id === f.id) fill(null);
              await showFacts();
            },
          }) }, 'Delete'))));
      list.replaceChildren(
        h('div', { class: 'card table-card wide' }, rows.length
          ? h('table', { class: 'stack' },
            h('thead', null, h('tr', null, ['Status', 'Fact', 'Source', 'Changed', ''].map((t) => h('th', null, t)))),
            h('tbody', null, rows))
          : h('p', { class: 'empty' }, state.status ? 'No fact matches.' : 'No fact yet.')),
        pager(data, data.total === 1 ? 'fact' : 'facts', (page) => { state.page = page; showFacts(); }));
    });
  }

  fill(null);
  view.replaceChildren(
    h('div', { class: 'head' }, h('h1', null, 'Content'), h('span', { class: 'muted small' }, 'What the app takes from this server. Every change here is written to the audit log.')),
    quranBox,
    h('h2', { class: 'section-title' }, 'Daily facts'),
    sums,
    form,
    h('div', { class: 'filters one' }, h('div', null, h('label', { htmlFor: 'facts-status' }, 'Show'), filter)),
    list);
  await Promise.all([showQuran(), showFacts()]);
}

const ACTIONS = {
  login: 'Signed in',
  logout: 'Signed out',
  'login.failed': 'Sign-in failed',
  'account.disable': 'Disabled an account',
  'account.enable': 'Enabled an account',
  'account.delete': 'Deleted an account',
  'account.view': 'Opened an account’s page',
  'admin.create': 'Admin created (command line)',
  'admin.remove': 'Admin removed (command line)',
  'content.quran.upload': 'Uploaded the Quran text',
  'content.quran.delete': 'Deleted the Quran text',
  'content.fact.create': 'Added a fact',
  'content.fact.update': 'Changed a fact',
  'content.fact.delete': 'Deleted a fact',
};

/** What a log line is about: an account id, or the number of a fact. Never a text. */
function auditTarget(row) {
  if (!row.targetId) return '–';
  return row.action.startsWith('content.fact.') ? `fact ${row.targetId}` : h('code', null, row.targetId);
}

async function auditScreen(view) {
  const list = h('div', null);
  const go = (page) => load(list, async () => {
    const data = await api('GET', `/audit?page=${page}`);
    list.replaceChildren(
      h('div', { class: 'card table-card' }, data.items.length
        ? h('table', { class: 'stack' },
          h('thead', null, h('tr', null, ['When', 'Admin', 'What', 'Account or fact'].map((t) => h('th', null, t)))),
          h('tbody', null, data.items.map((row) => h('tr', null,
            h('td', { 'data-label': 'When' }, new Date(row.at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })),
            h('td', { 'data-label': 'Admin', class: 'email' }, row.admin),
            h('td', { 'data-label': 'What' }, ACTIONS[row.action] || row.action),
            h('td', { 'data-label': 'Account or fact' }, auditTarget(row))))))
        : h('p', { class: 'empty' }, 'Nothing has been done yet.')),
      pager(data, data.total === 1 ? 'entry' : 'entries', go));
  });
  view.replaceChildren(
    h('div', { class: 'head' }, h('h1', null, 'Audit log'), h('span', { class: 'muted small' }, 'Every sign-in and every change made here, newest first.')),
    list);
  await go(1);
}

const SCREENS = { overview: ['Overview', overviewScreen], accounts: ['Accounts', accountsScreen], content: ['Content', contentScreen], audit: ['Audit log', auditScreen] };

function render() {
  if (!me) {
    signInScreen();
    return;
  }
  const name = location.hash.replace(/^#\/?/, '');
  // "#/accounts/<id>" is one account's page; it belongs under Accounts in the menu.
  const opened = /^accounts\/([0-9a-f]{24})$/.exec(name);
  const current = opened ? 'accounts' : SCREENS[name] ? name : 'overview';
  const view = h('main', null);
  root.replaceChildren(
    h('header', { class: 'top' }, h('div', { class: 'top-in' },
      h('span', { class: 'brand' }, 'Wirdi ', h('span', null, 'admin')),
      h('nav', { class: 'nav' }, Object.entries(SCREENS).map(([key, [label]]) => h('a', { href: `#/${key}`, 'aria-current': key === current ? 'page' : null }, label))),
      h('div', { class: 'who' }, h('span', { class: 'email' }, me.email),
        h('button', { class: 'btn ghost', onclick: async (event) => {
          event.target.disabled = true;
          try {
            await api('POST', '/logout');
          } catch {
            // Signed out already.
          }
          me = null;
          render();
        } }, 'Sign out')))),
    view);
  // The title names no person: it stays in the browser's history.
  document.title = `${opened ? 'Account' : SCREENS[current][0]} · Wirdi admin`;
  load(view, () => (opened ? accountScreen(view, opened[1]) : SCREENS[current][1](view)));
}

window.addEventListener('hashchange', render);

try {
  me = await api('GET', '/me');
} catch {
  me = null;
}
render();
