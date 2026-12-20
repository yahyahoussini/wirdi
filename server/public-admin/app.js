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

/** One call to the admin API. A 401 anywhere but the sign-in form means the session ended. */
async function api(method, path, body) {
  const res = await fetch(`/admin/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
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
 */
function barChart({ title, unit, rows, withheldNote }) {
  const shown = rows.filter((r) => r.value !== null);
  const total = shown.reduce((sum, r) => sum + r.value, 0);
  const peak = shown.reduce((best, r) => (best === null || r.value > best.value ? r : best), null);
  const sayValue = (r) => (r.value === null ? withheldNote || 'Not shown' : `${count(r.value)} ${unit}`);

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
    const axis = axisFor(peak ? peak.value : 0);
    const band = (width - left - right) / rows.length;
    // Thin bars with air between them: a little over half of each day's slot, and never thick.
    const barW = Math.max(2, Math.min(16, Math.round(band * 0.58)));
    const y = (value) => top + plotH - (value / axis.top) * plotH;
    const el = svg('svg', {
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      tabindex: '0',
      'aria-label': `${title}, last ${rows.length} days. Total ${count(total)} ${unit}${peak && peak.value ? `, highest ${count(peak.value)} on ${longDay(peak.day)}` : ''}. Use the arrow keys to read each day, or open the table below.`,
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

  const table = h('table', null,
    h('thead', null, h('tr', null, h('th', null, 'Day'), h('th', { class: 'num' }, title))),
    h('tbody', null, rows.slice().reverse().map((r) => h('tr', null, h('td', null, longDay(r.day)), h('td', { class: 'num' }, r.value === null ? 'not shown' : count(r.value))))));
  const figure = h('figure', { class: 'chart card' },
    h('figcaption', null, h('span', { class: 'chart-title' }, title), h('span', { class: 'chart-sum' }, `${count(total)} in ${rows.length} days`)),
    plot,
    h('details', { class: 'table-view' }, h('summary', null, 'Show as a table'), h('div', { class: 'scroll' }, table)));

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
      h('h2', null, 'What this dashboard cannot show'),
      h('p', null, 'It cannot show what a person prays or reads. Prayers, Quran pages and adhkar stay on the person’s phone; the server does not hold them, so nobody here can look them up. An account is an email address, a language, a platform and the day it was last used. A backup is encrypted on the phone and cannot be opened here.')),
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
    h('p', { class: 'section-note' }, `A phone whose owner switched sharing on sends one line a day: how many prayers, pages and adhkar, with no account and no address. Only the sums are kept. A day’s sums are shown once at least ${least} phones reported that day; below that they stay hidden (a small dot), because a sum of very few is close to one person’s day.`),
    h('div', { class: 'grid2' },
      barChart({ title: 'Reports per day', unit: 'reports', rows: pulse('reports') }),
      barChart({ title: 'Prayers logged per day', unit: 'prayers', rows: pulse('prayers'), withheldNote: `Hidden: fewer than ${least} reports` }),
      barChart({ title: 'Quran pages per day', unit: 'pages', rows: pulse('pages'), withheldNote: `Hidden: fewer than ${least} reports` }),
      barChart({ title: 'Adhkar sets per day', unit: 'adhkar sets', rows: pulse('adhkar'), withheldNote: `Hidden: fewer than ${least} reports` })));
}

/** A small window that asks before a change. With `mustType`, the button works only once that text is typed. */
function ask({ title, text, action, danger, mustType, onYes }) {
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
  typed && h('div', null, h('label', { htmlFor: 'confirm-text' }, 'Type the email address to confirm'), typed),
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

async function accountsScreen(view) {
  const state = { q: '', status: '', page: 1 };
  const list = h('div', null);
  let timer = 0;
  const search = h('input', { type: 'search', id: 'q', placeholder: 'Part of an email address, or an account id', autocomplete: 'off' });
  const status = h('select', { id: 'status' }, h('option', { value: '' }, 'All'), h('option', { value: 'active' }, 'Active'), h('option', { value: 'disabled' }, 'Disabled'));

  const refresh = () => load(list, async () => {
    const data = await api('GET', `/accounts?q=${encodeURIComponent(state.q)}&status=${state.status}&page=${state.page}`);
    const cell = (label, value, cls) => h('td', { 'data-label': label, class: cls }, value);
    const rows = data.items.map((a) => h('tr', null,
      cell('Email', a.email, 'email'),
      cell('Created', shortDay(a.createdDay)),
      cell('Last seen', shortDay(a.lastSeenDay)),
      cell('Language', a.lang),
      cell('Platform', a.platform),
      cell('Backup', a.hasBackup ? 'yes' : 'no'),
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
          text: `This erases ${a.email} and its backup from the server for good. It cannot be undone. What is on the person’s phone stays there.`,
          action: 'Delete for good',
          danger: true,
          mustType: a.email,
          onYes: async () => { await api('DELETE', `/accounts/${a.id}`); refresh(); },
        }) }, 'Delete'))));
    list.replaceChildren(
      h('div', { class: 'card table-card' }, rows.length
        ? h('table', { class: 'stack' },
          h('thead', null, h('tr', null, ['Email', 'Created', 'Last seen', 'Language', 'Platform', 'Backup', 'Status', ''].map((t) => h('th', null, t)))),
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
    h('div', { class: 'head' }, h('h1', null, 'Accounts')),
    h('div', { class: 'filters' },
      h('div', null, h('label', { htmlFor: 'q' }, 'Search'), search),
      h('div', null, h('label', { htmlFor: 'status' }, 'Status'), status)),
    list);
  await refresh();
}

const ACTIONS = {
  login: 'Signed in',
  logout: 'Signed out',
  'login.failed': 'Sign-in failed',
  'account.disable': 'Disabled an account',
  'account.enable': 'Enabled an account',
  'account.delete': 'Deleted an account',
  'admin.create': 'Admin created (command line)',
  'admin.remove': 'Admin removed (command line)',
};

async function auditScreen(view) {
  const list = h('div', null);
  const go = (page) => load(list, async () => {
    const data = await api('GET', `/audit?page=${page}`);
    list.replaceChildren(
      h('div', { class: 'card table-card' }, data.items.length
        ? h('table', { class: 'stack' },
          h('thead', null, h('tr', null, ['When', 'Admin', 'What', 'Account id'].map((t) => h('th', null, t)))),
          h('tbody', null, data.items.map((row) => h('tr', null,
            h('td', { 'data-label': 'When' }, new Date(row.at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })),
            h('td', { 'data-label': 'Admin', class: 'email' }, row.admin),
            h('td', { 'data-label': 'What' }, ACTIONS[row.action] || row.action),
            h('td', { 'data-label': 'Account id' }, row.targetId ? h('code', null, row.targetId) : '–')))))
        : h('p', { class: 'empty' }, 'Nothing has been done yet.')),
      pager(data, data.total === 1 ? 'entry' : 'entries', go));
  });
  view.replaceChildren(
    h('div', { class: 'head' }, h('h1', null, 'Audit log'), h('span', { class: 'muted small' }, 'Every sign-in and every change made here, newest first.')),
    list);
  await go(1);
}

const SCREENS = { overview: ['Overview', overviewScreen], accounts: ['Accounts', accountsScreen], audit: ['Audit log', auditScreen] };

function render() {
  if (!me) {
    signInScreen();
    return;
  }
  const name = location.hash.replace(/^#\/?/, '');
  const current = SCREENS[name] ? name : 'overview';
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
  document.title = `${SCREENS[current][0]} · Wirdi admin`;
  load(view, () => SCREENS[current][1](view));
}

window.addEventListener('hashchange', render);

try {
  me = await api('GET', '/me');
} catch {
  me = null;
}
render();
