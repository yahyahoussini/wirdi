// The Today screen: the star, the five prayers, the day's wird, and the week.
import { useState } from 'preact/hooks';
import { html } from './html.js';
import { Icon, Sheet, Rosette, Row, Arabic, tick, placeName } from './common.js';
import { goTab, openPage, openSheet, closeSheet, toast } from './nav.js';
import { hasQuran } from '../quran-text.js';
import { openDailyReading } from './quran.js';
import { content } from '../content/remote.js';
import { getState, day, setPrayer, toggleExtra, setProgress, markSet, readQuranPage, undoQuranPage, toggleQuranDay, setQuranPage, dismissTravelHint } from '../state.js';
import { native } from '../native.js';
import { dayKey, addDays, lastDays, clock, longDate, weekdayLetter, hijriDate, atTime, yearOf } from '../lib/dates.js';
import { PRAYERS, timesFor, dayStatus } from '../lib/prayer.js';
import { tiles, dayScore, streak, allFivePrayed, quranRead, bothAdhkar, prayerTally, prayed, EXTRAS } from '../lib/summary.js';
import { travelInfo } from '../lib/travel.js';
import { itemsOf, repeats } from '../content/index.js';
import { dhikrOfDay, themesOf } from '../lib/daily.js';
import { factOfDay, factText } from '../lib/facts.js';
import { t, tn, locale, lang } from '../i18n/index.js';

/** "in 2 h 5 min" */
export function fromNow(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return t('rel.now');
  if (m < 60) return t('rel.min', { m });
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? t('rel.hm', { h, m: rest }) : t('rel.h', { h });
}

function setSummary(key, setId, mode) {
  const prog = setProgress(key, setId, null);
  const items = itemsOf(setId, mode);
  return { read: items.filter((it) => (prog.c[it.key] || 0) >= repeats(it)).length, total: items.length, done: !!prog.done };
}

/** Which item of the day to point at right now. */
function nowItem(state, key, now, times, currentPrayer) {
  const d = day(key);
  const ms = now.getTime();
  if (currentPrayer && !d.p[currentPrayer]) return currentPrayer;
  const done = (id) => !!(d.a[id] && d.a[id].done);
  if (ms >= times.fajr.getTime() && ms < times.dhuhr.getTime() && !done('morning')) return 'morning';
  if (ms >= times.asr.getTime() && ms < times.isha.getTime() && !done('evening')) return 'evening';
  if (ms >= atTime(key, state.settings.remind.sleepAt).getTime() && !done('sleep')) return 'sleep';
  return '';
}

function PrayerButton({ prayer, at, status, isNow, use12, onTap }) {
  const mark = status === 'on' ? 'check' : status === 'late' ? 'clock' : status === 'missed' ? 'close' : '';
  const said = t(status === 'on' ? 'prayer.status.on' : status === 'late' ? 'prayer.status.late' : status === 'missed' ? 'prayer.status.missed' : 'prayer.status.none');
  return html`
    <button class=${`prayer ${status ? `is-${status}` : ''}${isNow ? ' is-now' : ''}`} onClick=${onTap} aria-label=${`${t(`prayer.${prayer}`)} ${clock(at, use12)}, ${said}`}>
      <span class="prayer-mark">${mark && html`<${Icon} name=${mark} size=${16} stroke=${2.4} />`}</span>
      <span class="prayer-name">${t(`prayer.${prayer}`)}</span>
      <span class="prayer-time" dir="ltr">${clock(at, use12)}</span>
    </button>
  `;
}

function Week({ today }) {
  const keys = lastDays(today, 7);
  const tally = prayerTally(keys);
  const loc = locale();
  return html`
    <section class="block">
      <div class="block-head">
        <h2>${t('today.week')}</h2>
        <button class="link" onClick=${() => goTab('insights')}>${t('today.thirtyDays')}</button>
      </div>
      <div class="card week">
        <div class="bars" role="img" aria-label=${t('today.barsLabel')}>
          ${keys.map((key) => {
            const score = dayScore(key);
            const pct = score.total ? Math.round((score.done / score.total) * 100) : 0;
            return html`
              <div class=${`bar${key === today ? ' is-today' : ''}`} key=${key}>
                <span class="bar-value">${score.done}</span>
                <span class="bar-track"><span class="bar-fill" style=${`height:${Math.max(pct, 3)}%`}></span></span>
                <span class="bar-day">${weekdayLetter(key, loc)}</span>
              </div>
            `;
          })}
        </div>
        <p class="week-line">${t('today.weekLine', { total: dayScore(today).total, prayed: tally.on + tally.late, of: tally.total })}</p>
        <p class="streaks-head">${t('today.daysInRow')}</p>
        <div class="streaks">
          <div class="streak"><strong>${streak(allFivePrayed, today)}</strong><span>${t('today.streak.prayers')}</span></div>
          <div class="streak"><strong>${streak(quranRead, today)}</strong><span>${t('today.streak.quran')}</span></div>
          <div class="streak"><strong>${streak(bothAdhkar, today)}</strong><span>${t('today.streak.adhkar')}</span></div>
        </div>
      </div>
    </section>
  `;
}

export function Today({ now, info = {} }) {
  const state = getState();
  const s = state.settings;
  const today = dayKey(now);
  const [back, setBack] = useState(0);
  const key = addDays(today, -back);
  const isToday = back === 0;
  const d = day(key);
  const times = timesFor(s, key);
  const status = dayStatus(s, now);
  const list = tiles(key);
  const score = dayScore(key);
  const pointAt = isToday ? nowItem(state, key, now, times, status.current) : '';
  const hijri = hijriDate(key, s.hijriShift, locale());
  const travel = travelInfo(s, today);
  const use12 = s.clock12;

  const tapPrayer = (p) => {
    if (d.p[p]) return openSheet({ name: 'prayer', key, prayer: p });
    if (isToday && times[p].getTime() > now.getTime()) return toast(t('today.startsAt', { prayer: t(`prayer.${p}`), time: clock(times[p], use12) }));
    setPrayer(key, p, 'on');
    tick();
  };
  const openSet = (setId) => {
    if (isToday) openPage({ name: 'session', setId, prayer: null });
    else markSet(key, setId, !(d.a[setId] && d.a[setId].done));
  };
  const setRow = (setId, icon) => {
    const sum = setSummary(key, setId, s.adhkarMode);
    const detail = sum.done ? t('common.done') : sum.read ? t('adhkar.readOf', { read: sum.read, total: sum.total }) : isToday ? tn('adhkar.nDuas', sum.total) : t('today.notDoneTap');
    return html`<${Row} icon=${icon} title=${t(`set.${setId}`)} detail=${detail} done=${sum.done} isNow=${pointAt === setId} onOpen=${() => openSet(setId)} />`;
  };

  const readToday = d.q.length > 0;
  // With the text in the app, one press opens the reader at the next page.
  const canRead = hasQuran() && s.quranPages === 604;
  const quranDetail = isToday
    ? readToday
      ? d.q.length === 1 ? t('quran.readTodayPage', { page: d.q[0] }) : tn('quran.readTodayPages', d.q.length)
      : t('quran.pageOf', { page: state.quran.page, pages: s.quranPages })
    : readToday ? t('quran.read') : t('quran.notReadTap');
  const istighfar = d.t['t-istighfar'] || 0;
  const afterFor = isToday && status.current && prayed(d.p[status.current]) && !setProgress(key, 'afterPrayer', status.current).done ? status.current : null;
  const extras = EXTRAS.filter((id) => s.track[id]);

  return html`
    <div class="screen today">
      <header class="top">
        <button class="round" aria-label=${t('today.prevDay')} onClick=${() => setBack(back + 1)}><${Icon} name="prev" /></button>
        <div class="top-date">
          <h1>${longDate(key, locale())}</h1>
          <p>${isToday ? hijri : t('today.earlierDay')}</p>
        </div>
        ${isToday
          ? html`<button class="round" aria-label=${t('settings.title')} onClick=${() => openPage({ name: 'settings' })}><${Icon} name="settings" /></button>`
          : html`<button class="round" aria-label=${t('today.nextDay')} onClick=${() => setBack(back - 1)}><${Icon} name="next" /></button>`}
      </header>

      ${isToday && native.onPhone && info.notifications === false && html`
        <div class="alert">
          <span>${t('today.notifOff')}</span>
          <button class="btn small" onClick=${() => native.requestNotifications()}>${t('common.allow')}</button>
        </div>
      `}

      ${isToday && travel.suggest && html`
        <div class="alert travel-hint">
          <span>${t('travel.hint', { km: Math.round(travel.km), home: placeName(travel.home) })}</span>
          <button class="btn small" onClick=${() => openPage({ name: 'travel' })}>${t('travel.open')}</button>
          <button class="round small" aria-label=${t('common.close')} onClick=${dismissTravelHint}><${Icon} name="close" size=${16} /></button>
        </div>
      `}

      <section class="hero card">
        <${Rosette} tiles=${list} nowId=${pointAt} />
        <div class="hero-text">
          ${isToday
            ? html`
                <p class="hero-kicker">${t('today.nextPrayer')}</p>
                <p class="hero-big">${t(`prayer.${status.next.prayer}`)} <span dir="ltr">${clock(status.next.at, use12)}</span></p>
                <p class="hero-sub">${fromNow(status.next.at.getTime() - now.getTime())}</p>
              `
            : html`
                <p class="hero-kicker">${t('today.thatDay')}</p>
                <p class="hero-big">${score.done} <span>${t('today.ofTotal', { total: score.total })}</span></p>
                <button class="link" onClick=${() => setBack(0)}>${t('today.backToToday')}</button>
              `}
        </div>
      </section>

      <section class="block">
        <div class="block-head">
          <h2>${t('today.prayers')}</h2>
          <button class="link place-chip" onClick=${() => openSheet({ name: 'place' })}><${Icon} name="pin" size=${15} /> ${placeName(s.loc)}</button>
        </div>
        <div class="prayers">
          ${PRAYERS.map((p) => html`<${PrayerButton} key=${p} prayer=${p} at=${times[p]} status=${d.p[p]} isNow=${pointAt === p} use12=${use12} onTap=${() => tapPrayer(p)} />`)}
        </div>
        <button class="sunline" onClick=${() => openSheet({ name: 'times', key })}>
          <span><${Icon} name="sunrise" size=${16} /> ${t('time.sunriseShort')} <b dir="ltr">${clock(times.sunrise, use12)}</b></span>
          <span><${Icon} name="moon" size=${16} /> ${t('time.sunsetShort')} <b dir="ltr">${clock(times.sunset, use12)}</b></span>
        </button>
        ${travel.on && html`
          <button class="after travel-line" onClick=${() => openPage({ name: 'travel' })}>
            <span>${travel.shorten ? t('travel.lineShort') : t('travel.lineFull')}</span>
            <span class="after-go">${tn('travel.dayN', travel.days)} <${Icon} name="next" size=${16} /></span>
          </button>
        `}
        ${afterFor && html`
          <button class="after" onClick=${() => openPage({ name: 'session', setId: 'afterPrayer', prayer: afterFor })}>
            <span>${t('today.adhkarAfter', { prayer: t(`prayer.${afterFor}`) })}</span>
            <span class="after-go">${t('common.start')} <${Icon} name="next" size=${16} /></span>
          </button>
        `}
        ${extras.length > 0 && html`
          <div class="extras">
            ${extras.map((id) => html`
              <button key=${id} class=${`extra${d.x[id] ? ' is-done' : ''}`} aria-pressed=${!!d.x[id]} onClick=${() => { toggleExtra(key, id); tick(); }}>
                <span class="extra-mark">${d.x[id] && html`<${Icon} name="check" size=${14} stroke=${2.6} />`}</span>
                ${t(`extra.${id}`)}
              </button>
            `)}
          </div>
        `}
      </section>

      <section class="block">
        <div class="block-head"><h2>${isToday ? t('today.todaysWird') : t('today.wird')}</h2></div>
        <div class="rows card">
          ${setRow('morning', 'sunrise')}
          ${setRow('evening', 'moon')}
          <${Row}
            icon="page"
            title=${t('item.quranPage')}
            detail=${quranDetail}
            done=${readToday}
            onOpen=${() => (isToday ? openSheet({ name: 'quran' }) : toggleQuranDay(key))}
            action=${isToday && !readToday && (canRead
              ? html`<button class="btn small" onClick=${openDailyReading}>${t('quran.readNow')}</button>`
              : html`<button class="btn small" onClick=${() => { readQuranPage(key); tick(); }}>${t('quran.markRead')}</button>`)}
          />
          <${Row}
            icon="counter"
            title=${t('item.istighfar')}
            detail=${t('common.nOf', { n: istighfar, total: s.istighfarTarget })}
            done=${istighfar >= s.istighfarTarget}
            onOpen=${() => (isToday ? goTab('counter') : toast(t('today.counterTodayOnly')))}
          />
          ${setRow('sleep', 'bed')}
        </div>
      </section>

      ${isToday && html`<${DhikrCard} today=${today} />`}

      ${isToday && html`<${FactCard} today=${today} />`}

      ${isToday && html`<${Week} today=${today} />`}
    </div>
  `;
}

/** The dhikr of the day, shown short on Today; the sheet shows it whole. */
function DhikrCard({ today }) {
  const s = getState().settings;
  const pick = dhikrOfDay(today, themesOf(s.remind));
  if (!pick) return null;
  return html`
    <section class="block">
      <div class="block-head"><h2>${t('daily.title')}</h2><p>${pick.title}</p></div>
      <button class="card pad dhikr-card" onClick=${() => openSheet({ name: 'dhikr' })}>
        <${Arabic} text=${pick.item.ar} cls="arabic clamp" />
        ${s.showMeaning && pick.item.meaning && html`<p class="dhikr-meaning clamp">${pick.item.meaning}</p>`}
        <span class="dhikr-more">${t('daily.open')} <${Icon} name="next" size=${14} /></span>
      </button>
    </section>
  `;
}

export function DhikrSheet() {
  const s = getState().settings;
  const pick = dhikrOfDay(dayKey(), themesOf(s.remind));
  if (!pick) return null;
  const { item, theme, title } = pick;
  return html`
    <${Sheet} title=${t('daily.title')}>
      <p class="sheet-lead">${title}${item.title ? ` · ${item.title}` : ''}</p>
      <div class="dhikr-full" style=${`--ar-scale:${s.arabicScale}`}>
        <${Arabic} text=${item.ar} />
        ${item.meaning && html`<p class="dhikr-meaning">${item.meaning}</p>`}
        ${repeats(item) > 1 && html`<p class="note">${t('daily.repeat', { n: repeats(item) })}</p>`}
        ${item.ref && html`<p class="note source">${item.ref}</p>`}
      </div>
      <button class="btn wide" onClick=${() => { closeSheet(); goTab('adhkar'); openPage({ name: 'session', setId: theme, prayer: null }); }}>${t('daily.moreIn', { set: title })}</button>
      <button class="link" onClick=${closeSheet}>${t('common.close')}</button>
    <//>
  `;
}

/**
 * The fact of the day: a short text about the religion from the Wirdi team, with its source.
 * It is plain text and is drawn as text only. With no facts on the device there is no card.
 */
function FactCard({ today }) {
  const fact = factOfDay(today, content.facts());
  const said = fact && factText(fact, lang());
  if (!said) return null;
  return html`
    <section class="block">
      <div class="block-head"><h2>${t('fact.title')}</h2></div>
      <button class="card pad dhikr-card fact-card" onClick=${() => openSheet({ name: 'fact' })}>
        <span class="fact-text clamp" lang=${said.lang} dir=${said.dir}>${said.text}</span>
        <span class="fact-source" dir="auto">${fact.source}</span>
        <span class="dhikr-more">${t('daily.open')} <${Icon} name="next" size=${14} /></span>
      </button>
    </section>
  `;
}

/** The fact of the day, whole. A reminder can be opened after its fact was taken back: then the sheet says so. */
export function FactSheet() {
  const fact = factOfDay(dayKey(), content.facts());
  const said = fact && factText(fact, lang());
  return html`
    <${Sheet} title=${t('fact.title')}>
      ${said
        ? html`
            <div class="fact-full">
              <p class="fact-text" lang=${said.lang} dir=${said.dir}>${said.text}</p>
              <p class="note source">${t('fact.sourceLabel')} <bdi>${fact.source}</bdi></p>
            </div>
          `
        : html`<p class="note">${t('fact.none')}</p>`}
      <p class="note">${t('fact.note')}</p>
      <button class="link" onClick=${closeSheet}>${t('common.close')}</button>
    <//>
  `;
}

// --- sheets opened from Today ---------------------------------------------------------------

const CHOICES = [['on', 'check', 'prayer.choice.on'], ['late', 'clock', 'prayer.choice.late'], ['missed', 'close', 'prayer.choice.missed']];

export function PrayerSheet({ sheet }) {
  const { key, prayer } = sheet;
  const s = getState().settings;
  const status = day(key).p[prayer];
  const at = timesFor(s, key)[prayer];
  const pick = (value) => {
    setPrayer(key, prayer, value);
    closeSheet();
  };
  return html`
    <${Sheet} title=${`${t(`prayer.${prayer}`)}, ${clock(at, s.clock12)}`}>
      <div class="choices">
        ${CHOICES.map(([value, icon, label]) => html`
          <button key=${value} class=${`choice is-${value}${status === value ? ' is-picked' : ''}`} onClick=${() => pick(value)}>
            <span class="choice-mark"><${Icon} name=${icon} size=${18} stroke=${2.2} /></span>${t(label)}
          </button>
        `)}
        <button class="choice is-clear" onClick=${() => pick(null)}>${t('prayer.choice.clear')}</button>
      </div>
    <//>
  `;
}

export function QuranSheet() {
  const state = getState();
  const pages = state.settings.quranPages;
  const today = dayKey();
  const d = day(today);
  const page = state.quran.page;
  const readSoFar = page - 1;
  const left = pages - readSoFar;
  const endKey = addDays(today, d.q.length ? left : left - 1);
  const again = () => { readQuranPage(today); tick(); };
  return html`
    <${Sheet} title=${t('quran.sheetTitle')}>
      <p class="quran-page">${t('quran.page', { page })}<span> ${t('quran.ofPages', { pages })}</span></p>
      <div class="meter" role="img" aria-label=${t('quran.meterLabel', { read: readSoFar, pages })}><span style=${`width:${(readSoFar / pages) * 100}%`}></span></div>
      ${d.q.length === 0
        ? html`<button class="btn wide" onClick=${again}>${t('quran.iRead', { page })}</button>`
        : html`
            <p class="quran-done"><${Icon} name="check" size=${18} stroke=${2.4} /> ${d.q.length === 1 ? t('quran.readTodayPage', { page: d.q[0] }) : tn('quran.readTodayPages', d.q.length)}</p>
            <div class="pair">
              <button class="btn ghost" onClick=${() => undoQuranPage(today)}>${t('common.undo')}</button>
              <button class="btn" onClick=${again}>${t('quran.iReadToo', { page })}</button>
            </div>
          `}
      <div class="stepper">
        <span>${t('quran.bookmark')}</span>
        <button class="round" aria-label=${t('quran.pageBack')} onClick=${() => setQuranPage(page - 1)}><${Icon} name="minus" /></button>
        <input type="number" inputmode="numeric" min="1" max=${pages} value=${page} aria-label=${t('quran.pageNumber')} onChange=${(e) => setQuranPage(Number(e.target.value))} />
        <button class="round" aria-label=${t('quran.pageForward')} onClick=${() => setQuranPage(page + 1)}><${Icon} name="plus" /></button>
      </div>
      ${hasQuran() && pages === 604 && html`
        <button class="btn ghost wide" onClick=${() => { closeSheet(); openPage({ name: 'mushaf', page, focus: null }); }}><${Icon} name="book" size=${18} /> ${t('mushaf.openAt', { page })}</button>
      `}
      <p class="note">${t('quran.finishNote', { date: longDate(endKey, locale()), year: yearOf(endKey), pages })}</p>
    <//>
  `;
}

/** All the times of a day, with sunrise, sunset and the night's marks. */
export function TimesSheet({ sheet }) {
  const s = getState().settings;
  const times = timesFor(s, sheet.key);
  const rows = [
    ['prayer.fajr', times.fajr], ['time.sunrise', times.sunrise], ['prayer.dhuhr', times.dhuhr], ['prayer.asr', times.asr],
    ['time.sunset', times.sunset], ['prayer.maghrib', times.maghrib], ['prayer.isha', times.isha], ['time.midnight', times.midnight], ['time.lastThird', times.lastThird],
  ];
  return html`
    <${Sheet} title=${t('times.title', { place: placeName(s.loc) })}>
      <div class="timelist">
        ${rows.map(([label, at]) => html`<div class="timelist-row" key=${label}><span>${t(label)}</span><b dir="ltr">${clock(at, s.clock12)}</b></div>`)}
      </div>
      <p class="note">${t('times.note')}</p>
    <//>
  `;
}
