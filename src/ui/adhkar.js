// The Adhkar tab and the reading session: one dua on the screen at a time.
import { useState, useEffect, useRef } from 'preact/hooks';
import { html } from './html.js';
import { Icon, Arabic, tick, STAR_BADGE } from './common.js';
import { goTab, openPage, closePage } from './nav.js';
import { getState, setProgress, countDhikr, uncountDhikr, resetSet, setSetting } from '../state.js';
import { native } from '../native.js';
import { dayKey } from '../lib/dates.js';
import { dayStatus } from '../lib/prayer.js';
import { section, itemsOf, repeats, DAILY_SETS, NEED_SETS } from '../content/index.js';
import { t, tn, lang } from '../i18n/index.js';

export function setTitle(setId, prayer) {
  if (setId === 'afterPrayer' && prayer) return t('set.afterPrayer.of', { prayer: t(`prayer.${prayer}`) });
  const s = section(setId);
  return s ? s.title : '';
}

function SetCard({ setId, prayer, dayId }) {
  const s = section(setId);
  const mode = getState().settings.adhkarMode;
  const items = itemsOf(setId, mode, prayer);
  const prog = setProgress(dayId, setId, prayer);
  const read = items.filter((it) => (prog.c[it.key] || 0) >= repeats(it)).length;
  const daily = DAILY_SETS.includes(setId);
  const status = daily && prog.done ? t('adhkar.doneToday') : daily && read ? t('adhkar.readOf', { read, total: items.length }) : tn('adhkar.nDuas', items.length);
  return html`
    <button class=${`set${daily && prog.done ? ' is-done' : ''}`} onClick=${() => openPage({ name: 'session', setId, prayer })}>
      <span class="set-text">
        <span class="set-title">${setTitle(setId, prayer)}</span>
        <span class="set-when">${s.when}</span>
        <span class="set-status">${daily && !!prog.done && html`<${Icon} name="check" size=${14} stroke=${2.6} />`}${status}</span>
      </span>
      ${lang() !== 'ar' && html`<span class="set-ar" lang="ar" dir="rtl">${s.titleAr}</span>`}
    </button>
  `;
}

export function AdhkarTab({ now }) {
  const s = getState().settings;
  const status = dayStatus(s, now);
  const prayer = status.current || 'isha';
  return html`
    <div class="screen">
      <header class="top plain"><div class="top-date"><h1>${t('tab.adhkar')}</h1><p>${t('adhkar.lead')}</p></div></header>

      <div class="seg" role="group" aria-label=${t('adhkar.modeLabel')}>
        <button class=${s.adhkarMode === 'short' ? 'is-on' : ''} aria-pressed=${s.adhkarMode === 'short'} onClick=${() => setSetting('adhkarMode', 'short')}>${t('adhkar.short')}</button>
        <button class=${s.adhkarMode === 'full' ? 'is-on' : ''} aria-pressed=${s.adhkarMode === 'full'} onClick=${() => setSetting('adhkarMode', 'full')}>${t('adhkar.full')}</button>
      </div>
      <p class="seg-note">${s.adhkarMode === 'short' ? t('adhkar.shortNote') : t('adhkar.fullNote')}</p>

      <section class="block">
        <div class="block-head"><h2>${t('adhkar.everyDay')}</h2></div>
        <div class="sets">${DAILY_SETS.map((id) => html`<${SetCard} key=${id} setId=${id} prayer=${id === 'afterPrayer' ? prayer : null} dayId=${status.key} />`)}</div>
      </section>
      <section class="block">
        <div class="block-head"><h2>${t('adhkar.whenNeeded')}</h2></div>
        <div class="sets">${NEED_SETS.map((id) => html`<${SetCard} key=${id} setId=${id} prayer=${null} dayId=${status.key} />`)}</div>
      </section>
    </div>
  `;
}

function Flag({ item }) {
  if (!item.flag) return null;
  return html`<p class="flag"><strong>${item.flag === 'weak' ? t('session.weak') : t('session.disputed')}</strong> ${item.grade}</p>`;
}

function Finished({ title, onAgain }) {
  return html`
    <div class="finished">
      <svg width="96" height="96" viewBox="0 0 48 48" aria-hidden="true"><path class="finished-star" d=${STAR_BADGE} /><path class="finished-check" d="M16 24.5l5.5 5.5L32.5 19" /></svg>
      <h2>${t('session.doneTitle', { title })}</h2>
      <p>${t('session.accept')}</p>
      <button class="btn wide" onClick=${() => goTab('today')}>${t('today.backToToday')}</button>
      <button class="link" onClick=${onAgain}>${t('session.again')}</button>
    </div>
  `;
}

export function Session({ page }) {
  const { setId, prayer } = page;
  const s = getState().settings;
  const [dayId] = useState(() => dayKey());
  const items = itemsOf(setId, s.adhkarMode, prayer);
  const prog = setProgress(dayId, setId, prayer);
  const isRead = (it) => (prog.c[it.key] || 0) >= repeats(it);
  const [index, setIndex] = useState(() => {
    const first = items.findIndex((it) => !isRead(it));
    return first < 0 ? 0 : first;
  });
  const [finished, setFinished] = useState(() => items.length > 0 && items.every(isRead));
  const [listOpen, setListOpen] = useState(false);
  const body = useRef(null);
  const timer = useRef(0);
  const title = setTitle(setId, prayer);

  useEffect(() => {
    native.keepAwake(true);
    return () => {
      native.keepAwake(false);
      clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [index]);

  if (!items.length) return null;

  const at = Math.min(index, items.length - 1);
  const item = items[at];
  const goal = repeats(item);
  const said = Math.min(goal, prog.c[item.key] || 0);
  const complete = said >= goal;
  const last = at === items.length - 1;
  const advance = () => {
    clearTimeout(timer.current);
    if (last) setFinished(true);
    else setIndex(at + 1);
  };
  const tap = () => {
    if (complete) return advance();
    const reached = countDhikr(dayId, setId, prayer, item);
    tick();
    if (reached) {
      if (goal > 1 && s.haptics) native.buzz(60);
      timer.current = setTimeout(advance, goal > 1 ? 550 : 250);
    }
  };

  if (finished) {
    return html`
      <div class="screen session">
        <header class="session-top">
          <button class="round" aria-label=${t('common.back')} onClick=${closePage}><${Icon} name="prev" /></button>
          <div class="session-title"><h1>${title}</h1></div>
          <span class="round ghost" aria-hidden="true"></span>
        </header>
        <${Finished} title=${title} onAgain=${() => { resetSet(dayId, setId, prayer); setIndex(0); setFinished(false); }} />
      </div>
    `;
  }

  return html`
    <div class="screen session" style=${`--ar-scale:${s.arabicScale}`}>
      <header class="session-top">
        <button class="round" aria-label=${t('common.back')} onClick=${closePage}><${Icon} name="prev" /></button>
        <div class="session-title"><h1>${title}</h1><p>${t('common.nOf', { n: at + 1, total: items.length })}</p></div>
        <button class="round" aria-label=${t('session.all')} onClick=${() => setListOpen(true)}><${Icon} name="list" /></button>
      </header>
      <div class="segments" aria-hidden="true">
        ${items.map((it, i) => html`<span key=${it.key} class=${`${isRead(it) ? 'is-read' : ''}${i === at ? ' is-here' : ''}`}></span>`)}
      </div>

      <div class="session-body" ref=${body}>
        <h2 class="dua-title">${item.title}</h2>
        ${item.note && html`<p class="dua-note">${item.note}</p>`}
        <${Arabic} text=${item.ar} />
        ${item.meaning && s.showMeaning && html`<p class="meaning">${item.meaning}</p>`}
        ${item.meaning && html`<button class="link" onClick=${() => setSetting('showMeaning', !s.showMeaning)}>${s.showMeaning ? t('session.hideMeaning') : t('session.showMeaning')}</button>`}
        ${item.virtue && html`<p class="virtue">${item.virtue}</p>`}
        <${Flag} item=${item} />
        <p class="source">${t('session.source', { ref: item.ref })}${item.grade && !item.flag ? ` ${item.grade}` : ''}</p>
      </div>

      <footer class="session-foot">
        <button class="round" aria-label=${t('session.prev')} disabled=${at === 0} onClick=${() => { clearTimeout(timer.current); setIndex(at - 1); }}><${Icon} name="prev" /></button>
        <button class=${`count${complete ? ' is-complete' : ''}`} onClick=${tap}>
          <span class="count-fill" style=${`width:${(said / goal) * 100}%`}></span>
          ${complete
            ? html`<span class="count-main"><${Icon} name="check" size=${22} stroke=${2.6} /> ${last ? t('session.finish') : t('session.next')}</span>`
            : goal === 1
              ? html`<span class="count-main">${t('session.iReadIt')}</span>`
              : html`<span class="count-main"><strong>${said}</strong> ${t('today.ofTotal', { total: goal })}</span><span class="count-hint">${t('session.tapEach')}</span>`}
        </button>
        <button class="round" aria-label=${complete ? t('session.next') : t('session.skip')} disabled=${last && !complete} onClick=${advance}><${Icon} name="next" /></button>
      </footer>

      ${listOpen && html`
        <div class="sheet-wrap" role="dialog" aria-modal="true" aria-label=${t('session.all')}>
          <button class="sheet-shade" aria-label=${t('common.close')} onClick=${() => setListOpen(false)}></button>
          <div class="sheet">
            <div class="sheet-grip" aria-hidden="true"></div>
            <h2 class="sheet-title">${title}</h2>
            <div class="jump">
              ${items.map((it, i) => html`
                <button key=${it.key} class=${`jump-item${i === at ? ' is-here' : ''}`} onClick=${() => { setIndex(i); setListOpen(false); }}>
                  <span class=${`jump-mark${isRead(it) ? ' is-read' : ''}`}>${isRead(it) ? html`<${Icon} name="check" size=${14} stroke=${2.6} />` : i + 1}</span>
                  <span class="jump-title">${it.title}</span>
                  ${repeats(it) > 1 && html`<span class="jump-count">${tn('adhkar.nTimes', repeats(it))}</span>`}
                </button>
              `)}
            </div>
            ${said > 0 && !complete && html`<button class="link" onClick=${() => uncountDhikr(dayId, setId, prayer, item)}>${t('session.takeBack')}</button>`}
          </div>
        </div>
      `}
    </div>
  `;
}
