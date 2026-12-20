// Small pieces shared by the screens.
import { html } from './html.js';
import { closeSheet, closePage } from './nav.js';
import { getState } from '../state.js';
import { native } from '../native.js';
import { t, lang } from '../i18n/index.js';
import { cityName } from '../lib/geo.js';

const PATHS = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7.5V12l3 2',
  next: 'M9 5.5l6.5 6.5L9 18.5',
  prev: 'M15 5.5L8.5 12 15 18.5',
  settings: 'M4 7h9M17.5 7H20M4 17h2.5M11 17h9M15.3 9.2a2.2 2.2 0 100-4.4 2.2 2.2 0 000 4.4zM8.7 19.2a2.2 2.2 0 100-4.4 2.2 2.2 0 000 4.4z',
  today: 'M12 2.5l2.8 2.7 3.9-.1-.1 3.9 2.9 3-2.9 3 .1 3.9-3.9-.1-2.8 2.7-2.8-2.7-3.9.1.1-3.9-2.9-3 2.9-3-.1-3.9 3.9.1z',
  book: 'M12 6.5C9.6 5 6.6 4.8 4 5.6v13c2.6-.8 5.6-.6 8 .9 2.4-1.5 5.4-1.7 8-.9v-13c-2.6-.8-5.6-.6-8 .9zM12 6.5v13',
  counter: 'M12 20.5a8.5 8.5 0 100-17 8.5 8.5 0 000 17zM12 15a3 3 0 100-6 3 3 0 000 6z',
  chart: 'M5 20V11M12 20V4M19 20v-6',
  bell: 'M6 16.5V11a6 6 0 1112 0v5.5l1.5 2h-15zM10 20.5a2.1 2.1 0 004 0',
  list: 'M9 7h10.5M9 12h10.5M9 17h10.5M4.6 7h.4M4.6 12h.4M4.6 17h.4',
  minus: 'M6 12h12',
  plus: 'M12 6v12M6 12h12',
  reset: 'M4.5 12a7.5 7.5 0 107.5-7.5H7.5M7.5 4.5l3-3M7.5 4.5l3 3',
  page: 'M7.5 3.5h9a1.5 1.5 0 011.5 1.5v15.5l-6-3.2-6 3.2V5a1.5 1.5 0 011.5-1.5z',
  moon: 'M20 14.2A8 8 0 019.8 4a7.3 7.3 0 1010.2 10.2z',
  sun: 'M12 16.5a4.5 4.5 0 100-9 4.5 4.5 0 000 9zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  sunrise: 'M3.5 18.5h17M7 18.5a5 5 0 0110 0M12 7v3M5.2 10.8l2 2M18.8 10.8l-2 2',
  pin: 'M12 21s6.5-5.6 6.5-10.5a6.5 6.5 0 10-13 0C5.5 15.4 12 21 12 21zM12 12.7a2.3 2.3 0 100-4.6 2.3 2.3 0 000 4.6z',
  info: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v5.5M12 7.6v.3',
  bed: 'M3.5 19V7M3.5 15.5h17V19M20.5 15.5V13a3 3 0 00-3-3h-7v5.5M7 12.2a1.4 1.4 0 100-2.8 1.4 1.4 0 000 2.8',
  trash: 'M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7',
  more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
  compass: 'M12 21a9 9 0 100-18 9 9 0 000 18zM15.5 8.5l-2 5-5 2 2-5z',
  plane: 'M3 13.5l18-8-5.5 14.5-3.2-6.3zM12.3 13.7L21 5.5',
  heart: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0112 7.4a4.3 4.3 0 017.5 2.4C19.5 15.4 12 20 12 20z',
  shield: 'M12 3.5l7 2.5v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6z',
  globe: 'M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c2.6 2.4 3.9 5.4 3.9 9s-1.3 6.6-3.9 9c-2.6-2.4-3.9-5.4-3.9-9S9.4 5.4 12 3z',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16.2 16.2L20.5 20.5',
  target: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 15.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4.5 20.5a7.5 7.5 0 0115 0',
  exit: 'M13.5 4.5h-6A1.5 1.5 0 006 6v12a1.5 1.5 0 001.5 1.5h6M10.5 12h9.5M16.5 8.5L20 12l-3.5 3.5',
};
// Arrows that mean "forward" and "back" are mirrored in right-to-left languages.
const MIRRORED = new Set(['next', 'prev', 'plane', 'exit']);

export function Icon({ name, size = 22, stroke = 1.8 }) {
  return html`<svg class=${`icon${MIRRORED.has(name) ? ' flip' : ''}`} width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width=${stroke} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${PATHS[name] || ''} /></svg>`;
}

export function Sheet({ title, children, onClose = closeSheet }) {
  return html`
    <div class="sheet-wrap" role="dialog" aria-modal="true" aria-label=${title}>
      <button class="sheet-shade" aria-label=${t('common.close')} onClick=${onClose}></button>
      <div class="sheet">
        <div class="sheet-grip" aria-hidden="true"></div>
        ${title && html`<h2 class="sheet-title">${title}</h2>`}
        ${children}
      </div>
    </div>
  `;
}

/** A page that slides over the tabs: back button, title, scrolling body. */
export function Page({ title, children, action = null, onBack = closePage }) {
  return html`
    <div class="screen settings">
      <header class="session-top">
        <button class="round" aria-label=${t('common.back')} onClick=${onBack}><${Icon} name="prev" /></button>
        <div class="session-title"><h1>${title}</h1></div>
        ${action || html`<span class="round ghost" aria-hidden="true"></span>`}
      </header>
      <div class="session-body">${children}</div>
    </div>
  `;
}

const AYAH_END = '\u06DD';

/** Arabic text of a dhikr, with the end-of-ayah marks set apart. */
export function Arabic({ text, cls = 'arabic' }) {
  const parts = String(text).split(AYAH_END);
  return html`
    <p class=${cls} lang="ar" dir="rtl">
      ${parts.map((part, i) => [i > 0 ? html`<span class="ayah" aria-hidden="true">${AYAH_END}</span>` : null, part])}
    </p>
  `;
}

export function tick() {
  if (getState().settings.haptics) native.tick();
}

// --- form rows ------------------------------------------------------------------------------

export function Toggle({ label, hint, value, onChange }) {
  return html`
    <label class="field toggle">
      <span class="field-text"><span>${label}</span>${hint && html`<small>${hint}</small>`}</span>
      <input type="checkbox" role="switch" checked=${value} onChange=${(e) => onChange(e.target.checked)} />
      <span class="switch" aria-hidden="true"></span>
    </label>
  `;
}

export function Stepper({ label, hint, value, unit = '', min, max, step = 1, onChange }) {
  const set = (v) => onChange(Math.min(max, Math.max(min, v)));
  return html`
    <div class="field">
      <span class="field-text"><span>${label}</span>${hint && html`<small>${hint}</small>`}</span>
      <span class="stepper tight">
        <button class="round small" aria-label=${t('common.less', { label })} disabled=${value <= min} onClick=${() => set(value - step)}><${Icon} name="minus" size=${18} /></button>
        <output dir="ltr">${value}${unit}</output>
        <button class="round small" aria-label=${t('common.more', { label })} disabled=${value >= max} onClick=${() => set(value + step)}><${Icon} name="plus" size=${18} /></button>
      </span>
    </div>
  `;
}

export function Segments({ label, value, options, onChange }) {
  return html`
    <div class="field stack">
      ${label && html`<span class="field-text"><span>${label}</span></span>`}
      <div class="seg">${options.map(([id, text]) => html`<button key=${id} class=${value === id ? 'is-on' : ''} aria-pressed=${value === id} onClick=${() => onChange(id)}>${text}</button>`)}</div>
    </div>
  `;
}

export function TimeField({ label, hint, value, onChange }) {
  return html`
    <label class="field">
      <span class="field-text"><span>${label}</span>${hint && html`<small>${hint}</small>`}</span>
      <input type="time" value=${value} onChange=${(e) => e.target.value && onChange(e.target.value)} />
    </label>
  `;
}

export function Select({ label, hint, value, options, onChange }) {
  return html`
    <label class="field">
      <span class="field-text"><span>${label}</span>${hint && html`<small>${hint}</small>`}</span>
      <select value=${value} onChange=${(e) => onChange(e.target.value)}>
        ${options.map(([id, text]) => html`<option key=${id} value=${id} selected=${value === id}>${text}</option>`)}
      </select>
    </label>
  `;
}

/**
 * A button that opens another site. In a browser it is an ordinary link, which every browser
 * and preview frame lets through; in a store shell the phone opens it.
 */
export function OutLink({ url, cls = 'btn wide', children }) {
  if (native.opensLinksItself()) return html`<button class=${cls} onClick=${() => native.openUrl(url)}>${children}</button>`;
  return html`<a class=${cls} href=${url} target="_blank" rel="noopener noreferrer">${children}</a>`;
}

/** A tappable line of a list card: icon, title, detail, and a chevron or an action. */
export function Row({ icon, title, detail, done = false, isNow = false, onOpen, action = null }) {
  return html`
    <div class=${`row${done ? ' is-done' : ''}${isNow ? ' is-now' : ''}`}>
      <button class="row-main" onClick=${onOpen}>
        <span class="row-icon"><${Icon} name=${done ? 'check' : icon} size=${20} stroke=${done ? 2.4 : 1.8} /></span>
        <span class="row-text">
          <span class="row-title">${title}${isNow && html`<span class="pill">${t('common.now')}</span>`}</span>
          ${detail && html`<span class="row-detail">${detail}</span>`}
        </span>
        ${!action && html`<span class="row-go"><${Icon} name="next" size=${18} /></span>`}
      </button>
      ${action}
    </div>
  `;
}

// --- the star -------------------------------------------------------------------------------

const C = 100;
const pt = (r, a) => `${(C + r * Math.cos(a)).toFixed(2)},${(C + r * Math.sin(a)).toFixed(2)}`;

function tilePath(i, n) {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const w = (Math.PI / n) * 0.86;
  return `M${pt(49, a)}L${pt(72, a + w)}L${pt(97, a)}L${pt(72, a - w)}Z`;
}

function starPath(n) {
  let d = '';
  for (let i = 0; i < 2 * n; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    d += `${i ? 'L' : 'M'}${pt(i % 2 ? 45 : 36, a)}`;
  }
  return `${d}Z`;
}

/** The day as a star: one tile per item, filled as it is done. */
export function Rosette({ tiles, size = 164, nowId = '', bare = false }) {
  const n = tiles.length;
  const done = tiles.filter((x) => x.done).length;
  return html`
    <svg class="rosette" width=${size} height=${size} viewBox="0 0 200 200" role="img" aria-label=${bare ? '' : t('today.doneOf', { done, total: n })}>
      ${tiles.map(
        (x, i) => html`<path
          key=${x.id}
          class=${`tile ${x.kind === 'prayer' ? 'tile-prayer' : 'tile-wird'}${x.done ? ' is-done' : ''}${x.missed ? ' is-missed' : ''}${x.id === nowId ? ' is-now' : ''}`}
          d=${tilePath(i, n)}
        ><title>${x.name}</title></path>`,
      )}
      <path class="rosette-star" d=${starPath(n)} />
      ${!bare && html`<text class="rosette-count" x="100" y="106" text-anchor="middle">${done}</text>`}
      ${!bare && html`<text class="rosette-total" x="100" y="124" text-anchor="middle">${t('today.ofTotal', { total: n })}</text>`}
    </svg>
  `;
}

export const STAR_BADGE = 'M24 2 30.4 8.6 39.6 8.4 39.4 17.6 46 24 39.4 30.4 39.6 39.6 30.4 39.4 24 46 17.6 39.4 8.4 39.6 8.6 30.4 2 24 8.6 17.6 8.4 8.4 17.6 8.6Z';

/** A place's name in the language of the screen. */
export const placeName = (place) => (place ? cityName(place.name, place.country, lang()) : '');
