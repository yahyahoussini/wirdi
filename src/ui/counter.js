// The dhikr counter and its sheets.
import { useState } from 'preact/hooks';
import { html } from './html.js';
import { Icon, Sheet, Arabic, tick } from './common.js';
import { openSheet, closeSheet } from './nav.js';
import { getState, day, addCount, clearCount, choosePhrase, addOwnPhrase, removeOwnPhrase } from '../state.js';
import { native } from '../native.js';
import { dayKey } from '../lib/dates.js';
import { findPhrase, tasbihList } from '../content/index.js';
import { t } from '../i18n/index.js';

const R = 104;
const RING = 2 * Math.PI * R;

function goalOf(phrase, settings) {
  return phrase.key === 't-istighfar' ? settings.istighfarTarget : phrase.target || 100;
}

const nameOf = (phrase) => (phrase.custom ? t('counter.yourOwn') : phrase.title);

export function CounterTab({ now }) {
  const state = getState();
  const today = dayKey(now);
  const phrase = findPhrase(state.tasbih.current, state.tasbih.custom);
  const goal = goalOf(phrase, state.settings);
  const n = day(today).t[phrase.key] || 0;
  const rounds = Math.floor(n / goal);
  const rest = n % goal;
  const share = n > 0 && rest === 0 ? 1 : rest / goal;
  const long = phrase.ar.length > 40;
  const tap = () => {
    addCount(today, phrase.key, 1);
    tick();
    if ((n + 1) % goal === 0 && state.settings.haptics) native.buzz(140);
  };
  return html`
    <div class="screen counter">
      <header class="top plain">
        <div class="top-date"><h1>${t('tab.counter')}</h1><p>${nameOf(phrase)}</p></div>
        <button class="btn ghost small" onClick=${() => openSheet({ name: 'phrases' })}>${t('counter.change')}</button>
      </header>

      <button class="tap" onClick=${tap} aria-label=${t('counter.tapLabel', { title: nameOf(phrase), n })}>
        <span class=${`tap-ar${long ? ' is-long' : ''}`} lang="ar" dir="rtl">${phrase.ar}</span>
        <span class="ring">
          <svg viewBox="0 0 240 240" aria-hidden="true">
            <circle class="ring-track" cx="120" cy="120" r=${R} />
            <circle class="ring-fill" cx="120" cy="120" r=${R} stroke-dasharray=${RING} stroke-dashoffset=${RING * (1 - share)} transform="rotate(-90 120 120)" />
          </svg>
          <span class="ring-text">
            <strong>${n}</strong>
            <span>${n >= goal ? t('counter.roundsDone', { rounds, goal }) : t('counter.ofToday', { goal })}</span>
          </span>
        </span>
        <span class="tap-hint">${t('counter.tapHint')}</span>
      </button>

      <div class="counter-foot">
        <button class="btn ghost" disabled=${n === 0} onClick=${() => addCount(today, phrase.key, -1)}><${Icon} name="minus" size=${18} /> ${t('counter.undoOne')}</button>
        <button class="btn ghost" disabled=${n === 0} onClick=${() => openSheet({ name: 'resetCount', phraseKey: phrase.key })}><${Icon} name="reset" size=${18} /> ${t('counter.reset')}</button>
        <button class="btn ghost" onClick=${() => openSheet({ name: 'aboutPhrase', phraseKey: phrase.key })}><${Icon} name="info" size=${18} /> ${t('counter.about')}</button>
      </div>
    </div>
  `;
}

export function PhrasesSheet() {
  const state = getState();
  const totals = day(dayKey()).t;
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [target, setTarget] = useState(100);
  const all = [...tasbihList(), ...state.tasbih.custom];
  const pick = (key) => {
    choosePhrase(key);
    closeSheet();
  };
  const add = () => {
    const clean = text.trim();
    if (!clean) return;
    addOwnPhrase(clean.slice(0, 160), Math.min(10000, Math.max(1, Math.round(target) || 100)));
    closeSheet();
  };
  return html`
    <${Sheet} title=${t('counter.choose')}>
      <div class="phrases">
        ${all.map((p) => html`
          <div key=${p.key} class=${`phrase${state.tasbih.current === p.key ? ' is-picked' : ''}`}>
            <button class="phrase-main" onClick=${() => pick(p.key)}>
              <span class="phrase-ar" lang="ar" dir="rtl">${p.ar}</span>
              <span class="phrase-line"><span>${nameOf(p)}</span><span>${t('counter.nToday', { n: totals[p.key] || 0 })}</span></span>
            </button>
            ${p.custom && html`<button class="round small" aria-label=${t('counter.remove')} onClick=${() => removeOwnPhrase(p.key)}><${Icon} name="trash" size=${18} /></button>`}
          </div>
        `)}
      </div>
      ${adding
        ? html`
            <div class="form">
              <label>${t('counter.yourDhikr')}<input type="text" dir="auto" value=${text} onInput=${(e) => setText(e.target.value)} placeholder=${t('counter.typeHere')} /></label>
              <label>${t('counter.dailyGoal')}<input type="number" inputmode="numeric" min="1" value=${target} onInput=${(e) => setTarget(Number(e.target.value))} /></label>
              <button class="btn wide" disabled=${!text.trim()} onClick=${add}>${t('counter.addIt')}</button>
            </div>
          `
        : html`<button class="btn ghost wide" onClick=${() => setAdding(true)}><${Icon} name="plus" size=${18} /> ${t('counter.addOwn')}</button>`}
    <//>
  `;
}

export function ResetCountSheet({ sheet }) {
  const phrase = findPhrase(sheet.phraseKey, getState().tasbih.custom);
  const today = dayKey();
  const n = day(today).t[phrase.key] || 0;
  return html`
    <${Sheet} title=${t('counter.resetTitle')}>
      <p class="note">${t('counter.resetNote', { n, title: phrase.custom ? t('counter.thisDhikr') : phrase.title })}</p>
      <div class="pair">
        <button class="btn ghost" onClick=${closeSheet}>${t('counter.keep')}</button>
        <button class="btn danger" onClick=${() => { clearCount(today, phrase.key); closeSheet(); }}>${t('counter.clearToday')}</button>
      </div>
    <//>
  `;
}

export function AboutPhraseSheet({ sheet }) {
  const p = findPhrase(sheet.phraseKey, getState().tasbih.custom);
  return html`
    <${Sheet} title=${p.custom ? t('counter.yourOwnTitle') : p.title}>
      <${Arabic} text=${p.ar} cls="arabic small" />
      ${p.meaning && html`<p class="meaning">${p.meaning}</p>`}
      ${p.virtue && html`<p class="virtue">${p.virtue}</p>`}
      ${p.ref && html`<p class="source">${t('session.source', { ref: p.ref })}${p.grade ? ` ${p.grade}` : ''}</p>`}
      ${p.custom && html`<p class="note">${t('counter.ownNote')}</p>`}
    <//>
  `;
}
