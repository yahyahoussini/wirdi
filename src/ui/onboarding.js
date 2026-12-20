// First start: language, then place, then reminders.
import { useState } from 'preact/hooks';
import { html } from './html.js';
import { Icon, Rosette, Segments, placeName } from './common.js';
import { PlacePicker } from './place.js';
import { getState, setSetting, finishOnboarding } from '../state.js';
import { native } from '../native.js';
import { dayKey, clock } from '../lib/dates.js';
import { PRAYERS, timesFor } from '../lib/prayer.js';
import { t, LANGS, guessLang } from '../i18n/index.js';

const DEMO_TILES = ['prayer', 'wird', 'wird', 'prayer', 'prayer', 'wird', 'prayer', 'wird', 'prayer', 'wird', 'wird', 'wird'].map((kind, i) => ({ id: `s${i}`, kind, name: '', done: i < 5 }));

function Art() {
  return html`<div class="onboarding-art"><${Rosette} tiles=${DEMO_TILES} size=${180} bare=${true} /></div>`;
}

export function Onboarding({ info }) {
  const s = getState().settings;
  const [step, setStep] = useState(s.lang ? 'place' : 'lang');
  const suggested = guessLang();

  if (step === 'lang') {
    return html`
      <div class="screen onboarding">
        <${Art} />
        <h1>Wirdi <span lang="ar" dir="rtl">وِرْدِي</span></h1>
        <div class="langs">
          ${LANGS.map((l) => html`
            <button key=${l.id} class=${`btn wide lang${l.id === suggested ? '' : ' ghost'}`} lang=${l.id} dir=${l.dir} onClick=${() => { setSetting('lang', l.id); setStep('place'); }}>${l.name}</button>
          `)}
        </div>
      </div>
    `;
  }

  if (step === 'place') {
    const times = timesFor(s, dayKey());
    return html`
      <div class="screen onboarding">
        <h1>Wirdi <span lang="ar" dir="rtl">وِرْدِي</span></h1>
        <p class="onboarding-lead">${t('onb.lead')}</p>
        <div class="card pad">
          <p class="place-now"><${Icon} name="pin" size=${18} /> <strong>${placeName(s.loc)}</strong> <span>${s.loc.mode === 'auto' ? t('place.modeAuto') : t('onb.guess')}</span></p>
          <div class="mini-times">
            ${PRAYERS.map((p) => html`<span key=${p}><small>${t(`prayer.${p}`)}</small><b dir="ltr">${clock(times[p], s.clock12)}</b></span>`)}
          </div>
          <${PlacePicker} />
        </div>
        <p class="note">${t('onb.placeNote')}</p>
        <button class="btn wide" onClick=${() => setStep('start')}>${t('common.continue')}</button>
        <button class="link" onClick=${() => setStep('lang')}>${t('onb.changeLang')}</button>
      </div>
    `;
  }

  return html`
    <div class="screen onboarding">
      <${Art} />
      <h1>${t('onb.readyTitle')}</h1>
      <p class="onboarding-lead">${t('onb.readyLead')}</p>
      ${native.onPhone && html`
        <div class="card fields">
          <div class="field">
            <span class="field-text"><span>${t('settings.reminders')}</span><small>${info.notifications ? t('onb.remindersOn') : t('onb.remindersAsk')}</small></span>
            ${info.notifications ? html`<span class="ok">${t('onb.on')}</span>` : html`<button class="btn small" onClick=${() => native.requestNotifications()}>${t('common.allow')}</button>`}
          </div>
        </div>
      `}
      <div class="card fields">
        <${Segments} label=${t('onb.look')} value=${s.theme} options=${[['light', t('settings.themeLight')], ['dark', t('settings.themeDark')], ['auto', t('settings.themeAuto')]]} onChange=${(v) => setSetting('theme', v)} />
      </div>
      <p class="note">${t('onb.privacy')}</p>
      <button class="btn wide" onClick=${finishOnboarding}>${t('common.start')}</button>
      <button class="link" onClick=${() => setStep('place')}>${t('common.back')}</button>
    </div>
  `;
}
