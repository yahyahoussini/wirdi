// The Quran: a list of surahs, juz and bookmarks, and the mushaf read page by page.
import { useState, useEffect, useReducer, useRef } from 'preact/hooks';
import { html } from './html.js';
import { Icon, Sheet } from './common.js';
import { openPage, openSheet, closePage, closeSheet, toast, goTab, setDailyReader } from './nav.js';
import { getState, day, setReaderPage, isMarked, toggleMark, readPageInReader } from '../state.js';
import { native } from '../native.js';
import { dayKey } from '../lib/dates.js';
import { SURAHS, PAGES, surah, pageOf, juzOf, juzList, surahsOnPage, pageParts, pageRange, ayahAt, arabicDigits, ayahId } from '../lib/quran.js';
import { quranText, loadQuran, hasQuran } from '../quran-text.js';
import { t, tn, lang } from '../i18n/index.js';

/** A surah's name in the reader's language, with its meaning where there is one. */
export function surahName(n) {
  const s = surah(n);
  if (!s) return { name: '', meaning: '', arabic: '' };
  if (lang() === 'ar') return { name: s.arabic, meaning: '', arabic: s.arabic };
  return { name: s.latin, meaning: lang() === 'fr' ? s.french : s.english, arabic: s.arabic };
}

const openMushaf = (page, focus = null, daily = false) => openPage({ name: 'mushaf', page, focus, daily });

/**
 * One tap to the day's reading: the reader opens at the next unread page. Returns false when there
 * is no text to read yet, or the person follows a printed mushaf with another page count.
 */
export function openDailyReading() {
  const state = getState();
  if (!hasQuran() || state.settings.quranPages !== PAGES) return false;
  goTab('today');
  openMushaf(state.quran.page, null, true);
  return true;
}
setDailyReader(openDailyReading);

/** The text, read on first use. A screen that is open when a text arrives from the server reads it then. */
export function useQuranText() {
  const [, redraw] = useReducer((n) => n + 1, 0);
  const have = hasQuran();
  useEffect(() => {
    if (have && !quranText.ready) loadQuran().then(redraw, redraw);
  }, [have, quranText.stamp]);
  return quranText;
}

// --- The Quran tab ---------------------------------------------------------------------------

function SurahRow({ n }) {
  const s = surah(n);
  const { name, meaning, arabic } = surahName(n);
  return html`
    <button class="surah-row" onClick=${() => openMushaf(s.page, [n, 1])}>
      <span class="surah-no" dir="ltr">${n}</span>
      <span class="surah-text">
        <span class="surah-name">${name}${meaning && html`<small>${meaning}</small>`}</span>
        <span class="surah-detail">${tn('mushaf.ayahs', s.count)} · ${t(s.meccan ? 'mushaf.meccan' : 'mushaf.medinan')} · ${t('mushaf.pageN', { page: s.page })}</span>
      </span>
      ${lang() !== 'ar' && html`<span class="surah-ar" lang="ar" dir="rtl">${arabic}</span>`}
    </button>
  `;
}

export function QuranTab() {
  const [view, setView] = useState('surahs');
  const q = getState().quran;
  const at = Math.min(PAGES, Math.max(1, q.at || 1));
  const marks = q.marks || [];
  const here = surahName(surahsOnPage(at)[0]);
  return html`
    <div class="screen">
      <header class="top plain"><div class="top-date"><h1>${t('tab.quran')}</h1><p>${t('mushaf.lead')}</p></div></header>

      <button class="continue card" onClick=${() => openMushaf(at)}>
        <span class="continue-icon"><${Icon} name="book" size=${22} /></span>
        <span class="continue-text"><strong>${t('mushaf.continue')}</strong><span>${t('mushaf.continueAt', { page: at, surah: here.name })}</span></span>
        <span class="row-go"><${Icon} name="next" size=${18} /></span>
      </button>

      <div class="seg" role="group" aria-label=${t('tab.quran')}>
        ${[['surahs', t('mushaf.surahs')], ['juz', t('mushaf.juzs')], ['marks', t('mushaf.marks')]].map(([id, text]) => html`
          <button key=${id} class=${view === id ? 'is-on' : ''} aria-pressed=${view === id} onClick=${() => setView(id)}>${text}</button>
        `)}
      </div>

      ${view === 'surahs' && html`
        <div class="surah-list card">${Array.from({ length: SURAHS }, (_, i) => html`<${SurahRow} key=${i + 1} n=${i + 1} />`)}</div>
      `}
      ${view === 'juz' && html`
        <div class="surah-list card">
          ${juzList().map((j) => html`
            <button key=${j.juz} class="surah-row" onClick=${() => openMushaf(j.page, [j.s, j.a])}>
              <span class="surah-no" dir="ltr">${j.juz}</span>
              <span class="surah-text">
                <span class="surah-name">${t('mushaf.juzN', { n: j.juz })}</span>
                <span class="surah-detail">${t('mushaf.juzStart', { surah: surahName(j.s).name, ayah: j.a })} · ${t('mushaf.pageN', { page: j.page })}</span>
              </span>
            </button>
          `)}
        </div>
      `}
      ${view === 'marks' && (marks.length === 0
        ? html`<p class="note">${t('mushaf.noMarks')}</p>`
        : html`
          <div class="surah-list card">
            ${marks.map(([s, a]) => html`
              <button key=${`${s}:${a}`} class="surah-row" onClick=${() => openMushaf(pageOf(s, a), [s, a])}>
                <span class="surah-no"><${Icon} name="page" size=${16} /></span>
                <span class="surah-text">
                  <span class="surah-name">${t('mushaf.ayahTitle', { surah: surahName(s).name, ayah: a })}</span>
                  <span class="surah-detail">${t('mushaf.pageN', { page: pageOf(s, a) })} · ${t('mushaf.juzN', { n: juzOf(s, a) })}</span>
                </span>
              </button>
            `)}
          </div>
        `)}
      <p class="note">${t('mushaf.riwaya')} ${t('mushaf.source')}</p>
    </div>
  `;
}

// --- The mushaf page -------------------------------------------------------------------------

export function MushafPage({ page: view }) {
  const text = useQuranText();
  const state = getState();
  const page = Math.min(PAGES, Math.max(1, view.page || state.quran.at || 1));
  const focus = view.focus;
  const touch = useRef(null);
  const today = dayKey();
  const readToday = day(today).q.includes(page);
  const sameMushaf = state.settings.quranPages === PAGES;
  // Opened for the day's reading: at the end of the page, one press marks it read and offers the next.
  const daily = !!view.daily && sameMushaf;
  const [justRead, setJustRead] = useState(0);
  const finish = () => {
    readPageInReader(page, today);
    native.tick();
    if (daily) {
      setJustRead(page);
      setTimeout(() => {
        const panel = document.querySelector('.read-next');
        if (panel && panel.scrollIntoView) panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }, 30);
    }
  };
  const next = page >= PAGES ? 1 : page + 1;

  const go = (to) => {
    const p = Math.min(PAGES, Math.max(1, to));
    if (p !== page) openMushaf(p, null, daily);
  };
  useEffect(() => {
    // (The choice after a page belongs to that page only: it is shown while justRead is this page.)
    setReaderPage(page);
    const scroller = document.querySelector('.main');
    if (scroller) scroller.scrollTop = 0;
  }, [page]);
  useEffect(() => {
    native.keepAwake(true);
    // The book opens right to left: the next page is to the left.
    const onKey = (e) => {
      if (e.key === 'ArrowLeft') go(page + 1);
      else if (e.key === 'ArrowRight') go(page - 1);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      native.keepAwake(false);
      document.removeEventListener('keydown', onKey);
    };
  }, [page]);

  const onTouchStart = (e) => {
    const p = e.touches && e.touches[0];
    touch.current = p ? { x: p.clientX, y: p.clientY } : null;
  };
  const onTouchEnd = (e) => {
    const from = touch.current;
    const p = e.changedTouches && e.changedTouches[0];
    touch.current = null;
    if (!from || !p) return;
    const dx = p.clientX - from.x;
    const dy = p.clientY - from.y;
    // A sideways swipe turns the page: to the right for the next one, as with a printed mushaf.
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50) go(dx > 0 ? page + 1 : page - 1);
  };

  const first = surahsOnPage(page)[0];
  const head = surahName(first);
  const opens = ayahAt(pageRange(page).from);
  const juz = juzOf(opens.s, opens.a);

  let body;
  if (text.failure || !hasQuran()) body = html`<p class="notice">${t(text.failure === 'bad' ? 'mushaf.bad' : 'mushaf.missing')}</p>`;
  else if (!text.ready) body = html`<p class="note mushaf-wait">${t('mushaf.loading')}</p>`;
  else {
    const parts = pageParts(page, text.ayahs);
    // Runs of ayahs flow as one paragraph; a surah title or a basmala breaks the flow.
    const blocks = [];
    for (const part of parts) {
      if (part.kind === 'ayah') {
        const last = blocks[blocks.length - 1];
        if (last && last.kind === 'flow') last.ayahs.push(part);
        else blocks.push({ kind: 'flow', ayahs: [part] });
      } else blocks.push(part);
    }
    body = html`
      ${text.standIn && html`<p class="notice warn">${t('mushaf.standIn')}</p>`}
      <div class="mushaf-page" lang="ar" dir="rtl" style=${`--ar-scale:${state.settings.arabicScale}`}>
        ${blocks.map((b, i) => {
          if (b.kind === 'surah') return html`<h2 key=${`s${b.s}`} class="surah-head">${`سورة ${surah(b.s).arabic}`}</h2>`;
          if (b.kind === 'basmala') return html`<p key=${`b${i}`} class="basmala">${b.text}</p>`;
          return html`
            <p key=${`f${b.ayahs[0].id}`} class="mushaf-text">
              ${b.ayahs.map((a) => html`
                <span key=${a.id} class=${`ayah-text${focus && focus[0] === a.s && focus[1] === a.a ? ' is-focus' : ''}${isMarked(a.s, a.a) ? ' is-marked' : ''}`} onClick=${() => openSheet({ name: 'ayah', s: a.s, a: a.a })}>${a.text}<span class="ayah-end">${`\u00A0\u06DD${arabicDigits(a.a)} `}</span></span>
              `)}
            </p>
          `;
        })}
      </div>
      ${daily && (justRead === page
        ? html`
            <div class="read-next card pad" role="status">
              <p class="read-next-title"><${Icon} name="check" size=${18} stroke=${2.4} /> ${t('mushaf.pageDone', { page })}</p>
              <p class="note">${t('mushaf.goOnQ', { page: next })}</p>
              <div class="pair">
                <button class="btn ghost" onClick=${closePage}>${t('mushaf.stopHere')}</button>
                <button class="btn" onClick=${() => openMushaf(next, null, true)}>${t('mushaf.nextPage', { page: next })}</button>
              </div>
            </div>
          `
        : !readToday && html`<button class="btn wide read-done" onClick=${finish}>${t('mushaf.doneRead', { page })}</button>`)}
    `;
  }

  return html`
    <div class="screen mushaf" onTouchStart=${onTouchStart} onTouchEnd=${onTouchEnd}>
      <header class="session-top">
        <button class="round" aria-label=${t('common.back')} onClick=${closePage}><${Icon} name="prev" /></button>
        <div class="session-title"><h1>${head.name}</h1><p>${t('mushaf.juzN', { n: juz })} · ${t('mushaf.pageOf', { page, pages: PAGES })}</p></div>
        <button class="round" aria-label=${t('mushaf.goPage')} onClick=${() => openSheet({ name: 'goPage', page })}><${Icon} name="list" /></button>
      </header>
      <div class="session-body">${body}</div>
      <footer class="mushaf-bar">
        <button class="round" aria-label=${t('mushaf.next')} disabled=${page >= PAGES} onClick=${() => go(page + 1)}><${Icon} name="prev" /></button>
        ${sameMushaf
          ? readToday
            ? html`<span class="mushaf-read"><${Icon} name="check" size=${16} stroke=${2.4} /> ${t('mushaf.readToday')}</span>`
            : html`<button class="btn small" disabled=${!text.ready} onClick=${finish}>${t('mushaf.markRead')}</button>`
          : html`<span class="mushaf-read" dir="ltr">${page} / ${PAGES}</span>`}
        <button class="round" aria-label=${t('mushaf.prev')} disabled=${page <= 1} onClick=${() => go(page - 1)}><${Icon} name="next" /></button>
      </footer>
    </div>
  `;
}

/** What can be done with one ayah: bookmark it, copy it. */
export function AyahSheet({ sheet }) {
  const { s, a } = sheet;
  const marked = isMarked(s, a);
  const text = quranText.ready ? quranText.ayahs[ayahId(s, a)] : '';
  const copy = () => {
    const line = `${text} [${surah(s).arabic} ${a}]`;
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(line))
      .then(() => toast(t('mushaf.copied')), () => {});
    closeSheet();
  };
  return html`
    <${Sheet} title=${t('mushaf.ayahTitle', { surah: surahName(s).name, ayah: a })}>
      <p class="arabic mushaf-quote" lang="ar" dir="rtl">${text}</p>
      <div class="pair">
        <button class="btn ghost" onClick=${copy}>${t('mushaf.copy')}</button>
        <button class="btn" onClick=${() => { toggleMark(s, a); closeSheet(); }}>${marked ? t('mushaf.removeMark') : t('mushaf.addMark')}</button>
      </div>
    <//>
  `;
}

/** Jump to a page by its number. */
export function GoPageSheet({ sheet }) {
  const [value, setValue] = useState(String(sheet.page || 1));
  const n = Math.round(Number(value));
  const ok = n >= 1 && n <= PAGES;
  const go = () => {
    if (!ok) return;
    closeSheet();
    openMushaf(n);
  };
  return html`
    <${Sheet} title=${t('mushaf.goPage')}>
      <div class="stepper">
        <span>${t('mushaf.pageOf', { page: ok ? n : '', pages: PAGES })}</span>
        <input type="number" inputmode="numeric" min="1" max=${PAGES} value=${value} aria-label=${t('quran.pageNumber')} onInput=${(e) => setValue(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && go()} />
      </div>
      <button class="btn wide" disabled=${!ok} onClick=${go}>${t('mushaf.open')}</button>
    <//>
  `;
}
