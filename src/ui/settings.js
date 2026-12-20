// Settings.
import { html } from './html.js';
import { Icon, Page, Toggle, Stepper, Segments, TimeField, Select, placeName } from './common.js';
import { openSheet, toast } from './nav.js';
import { getState, setSetting, exportBackup, importBackup } from '../state.js';
import { native } from '../native.js';
import { dayKey, clock } from '../lib/dates.js';
import { PRAYERS, METHODS, METHOD_IDS, timesFor, resolveMethod } from '../lib/prayer.js';
import { EXTRAS } from '../lib/summary.js';
import { SCHOOLS } from '../lib/travel.js';
import { THEMES } from '../lib/daily.js';
import { section } from '../content/index.js';
import { t, LANGS } from '../i18n/index.js';

function ReminderStatus({ info }) {
  if (!native.onPhone) return html`<p class="notice">${t('settings.previewOnly')}</p>`;
  return html`
    <div class="status">
      <div class=${`status-row${info.notifications ? ' is-ok' : ' is-off'}`}>
        <span class="status-mark"><${Icon} name=${info.notifications ? 'check' : 'bell'} size=${16} stroke=${2.4} /></span>
        <span>${info.notifications ? t('settings.notifOn') : t('settings.notifOff')}</span>
        ${!info.notifications && html`<button class="btn small" onClick=${() => native.requestNotifications()}>${t('common.allow')}</button>`}
      </div>
      <div class=${`status-row${info.exact ? ' is-ok' : ' is-off'}`}>
        <span class="status-mark"><${Icon} name=${info.exact ? 'check' : 'clock'} size=${16} stroke=${2.4} /></span>
        <span>${info.exact ? t('settings.exactOn') : t('settings.exactOff')}</span>
        ${!info.exact && html`<button class="btn small" onClick=${() => native.openAlarmSettings()}>${t('settings.fix')}</button>`}
      </div>
    </div>
  `;
}

export function methodNote(settings) {
  const id = resolveMethod(settings);
  const m = METHODS[id];
  const isha = m.ishaMinutes ? t('settings.ishaMinutes', { min: m.ishaMinutes }) : t('settings.ishaAngle', { deg: m.isha });
  return t('settings.methodNote', { method: t(`method.${id}`), fajr: m.fajr, isha });
}

export function SettingsPage({ info }) {
  const s = getState().settings;
  const r = s.remind;
  const times = timesFor(s, dayKey());
  const use12 = s.clock12;
  const test = () => {
    native.testNotification(10);
    toast(t('settings.testSent'));
  };
  const save = () => native.exportBackup(exportBackup(), `wirdi-backup-${dayKey()}.json`);
  const restore = () => native.importBackup((text) => toast(importBackup(text) ? t('backup.restored') : t('backup.notWirdi')));
  const auto = resolveMethod({ ...s, method: 'auto' });
  const methodOptions = [['auto', t('settings.methodAuto', { method: t(`method.${auto}`) })], ...METHOD_IDS.map((id) => [id, t(`method.${id}`)])];
  const farNorth = Math.abs(s.loc.lat) >= 45;

  return html`
    <${Page} title=${t('settings.title')}>
      <section class="block">
        <div class="block-head"><h2>${t('settings.language')}</h2></div>
        <div class="card fields">
          <${Segments} value=${s.lang} options=${LANGS.map((l) => [l.id, l.name])} onChange=${(id) => setSetting('lang', id)} />
        </div>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('settings.prayerTimes')}</h2></div>
        <div class="card fields">
          <button class="field as-button" onClick=${() => openSheet({ name: 'place' })}>
            <span class="field-text"><span>${t('settings.place')}</span><small>${s.loc.mode === 'auto' ? t('place.modeAuto') : t('place.modeManual')}</small></span>
            <span class="field-value">${placeName(s.loc)} <${Icon} name="next" size=${16} /></span>
          </button>
          <${Select} label=${t('settings.method')} value=${s.method} options=${methodOptions} onChange=${(v) => setSetting('method', v)} />
          <${Segments} label=${t('settings.asr')} value=${s.asr} options=${[['standard', t('settings.asrStandard')], ['hanafi', t('settings.asrHanafi')]]} onChange=${(v) => setSetting('asr', v)} />
          ${farNorth && html`<${Select} label=${t('settings.highLat')} hint=${t('settings.highLatHint')} value=${s.highLat} options=${[['auto', t('settings.highLat.auto')], ['middle', t('settings.highLat.middle')], ['seventh', t('settings.highLat.seventh')], ['angle', t('settings.highLat.angle')]]} onChange=${(v) => setSetting('highLat', v)} />`}
          ${PRAYERS.map((p) => html`<${Stepper} key=${p} label=${`${t(`prayer.${p}`)} ${clock(times[p], use12)}`} value=${s.adjust[p]} unit=${` ${t('unit.min')}`} min=${-30} max=${30} onChange=${(v) => setSetting(`adjust.${p}`, v)} />`)}
          <${Stepper} label=${t('settings.hijri')} hint=${t('settings.hijriHint')} value=${s.hijriShift} unit=${` ${t('unit.day')}`} min=${-2} max=${2} onChange=${(v) => setSetting('hijriShift', v)} />
          <${Toggle} label=${t('settings.clock12')} value=${s.clock12} onChange=${(v) => setSetting('clock12', v)} />
        </div>
        <p class="note">${methodNote(s)} ${t('settings.compareNote')}</p>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('settings.school')}</h2></div>
        <div class="card fields">
          <${Select} label=${t('settings.schoolLabel')} hint=${t('settings.schoolHint')} value=${s.school} options=${[['', t('settings.schoolNone')], ...SCHOOLS.map((id) => [id, t(`school.${id}`)])]} onChange=${(v) => setSetting('school', v)} />
        </div>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('settings.reminders')}</h2></div>
        <${ReminderStatus} info=${info} />
        <div class="card fields">
          <${Toggle} label=${t('settings.prayerTimes')} hint=${t('settings.remindPrayersHint')} value=${r.prayers} onChange=${(v) => setSetting('remind.prayers', v)} />
          <${Toggle} label=${t('set.morning')} value=${r.morning} onChange=${(v) => setSetting('remind.morning', v)} />
          ${r.morning && html`<${Stepper} label=${t('settings.afterFajr')} value=${r.morningAfter} min=${0} max=${120} step=${5} onChange=${(v) => setSetting('remind.morningAfter', v)} />`}
          <${Toggle} label=${t('notif.duha.title')} value=${r.duha} onChange=${(v) => setSetting('remind.duha', v)} />
          ${r.duha && html`<${Stepper} label=${t('settings.afterSunrise')} hint=${t('settings.sunriseAt', { time: clock(times.sunrise, use12) })} value=${r.duhaAfter} min=${20} max=${240} step=${5} onChange=${(v) => setSetting('remind.duhaAfter', v)} />`}
          <${Toggle} label=${t('set.evening')} value=${r.evening} onChange=${(v) => setSetting('remind.evening', v)} />
          ${r.evening && html`<${Stepper} label=${t('settings.afterAsr')} value=${r.eveningAfter} min=${0} max=${120} step=${5} onChange=${(v) => setSetting('remind.eveningAfter', v)} />`}
          <${Toggle} label=${t('item.quranPage')} value=${r.quran} onChange=${(v) => setSetting('remind.quran', v)} />
          ${r.quran && html`<${TimeField} label=${t('settings.quranTime')} value=${r.quranAt} onChange=${(v) => setSetting('remind.quranAt', v)} />`}
          <${Toggle} label=${t('set.sleep')} value=${r.sleep} onChange=${(v) => setSetting('remind.sleep', v)} />
          ${r.sleep && html`<${TimeField} label=${t('settings.sleepTime')} value=${r.sleepAt} onChange=${(v) => setSetting('remind.sleepAt', v)} />`}
          <${Toggle} label=${t('daily.title')} hint=${t('settings.dailyHint')} value=${r.daily} onChange=${(v) => setSetting('remind.daily', v)} />
          ${r.daily && html`<${TimeField} label=${t('settings.dailyTime')} value=${r.dailyAt} onChange=${(v) => setSetting('remind.dailyAt', v)} />`}
          ${r.daily && THEMES.map((id) => html`<${Toggle} key=${id} label=${section(id).title} value=${r[`daily_${id}`] !== false} onChange=${(v) => setSetting(`remind.daily_${id}`, v)} />`)}
          <${Toggle} label=${t('fact.title')} hint=${t('settings.factHint')} value=${r.fact} onChange=${(v) => setSetting('remind.fact', v)} />
          ${r.fact && html`<${TimeField} label=${t('settings.factTime')} value=${r.factAt} onChange=${(v) => setSetting('remind.factAt', v)} />`}
        </div>
        <p class="note">${t('settings.remindNote')}</p>
        ${native.onPhone && html`
          <div class="pair">
            <button class="btn ghost" onClick=${test}>${t('settings.test')}</button>
            <button class="btn ghost" onClick=${() => native.openAppSettings()}>${t('settings.phoneSettings')}</button>
          </div>
          <p class="note">${t('settings.samsungNote')}</p>
        `}
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('settings.whatCounts')}</h2></div>
        <div class="card fields">
          ${EXTRAS.map((id) => html`<${Toggle} key=${id} label=${t(`extra.${id}`)} hint=${t(`extra.${id}.hint`)} value=${s.track[id]} onChange=${(v) => setSetting(`track.${id}`, v)} />`)}
          <${Stepper} label=${t('settings.istighfarDaily')} value=${s.istighfarTarget} min=${10} max=${1000} step=${10} onChange=${(v) => setSetting('istighfarTarget', v)} />
          <${Stepper} label=${t('settings.mushafPages')} value=${s.quranPages} min=${100} max=${1200} onChange=${(v) => setSetting('quranPages', v)} />
        </div>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('settings.reading')}</h2></div>
        <div class="card fields">
          <${Segments} label=${t('adhkar.modeLabel')} value=${s.adhkarMode} options=${[['short', t('adhkar.short')], ['full', t('adhkar.full')]]} onChange=${(v) => setSetting('adhkarMode', v)} />
          <${Stepper} label=${t('settings.arabicSize')} value=${Math.round(s.arabicScale * 100)} unit="%" min=${80} max=${160} step=${10} onChange=${(v) => setSetting('arabicScale', v / 100)} />
          <p class="arabic sample" lang="ar" dir="rtl" style=${`--ar-scale:${s.arabicScale}`}>سُبْحَانَ اللَّهِ وَبِحَمْدِهِ</p>
          <${Toggle} label=${t('session.showMeaning')} value=${s.showMeaning} onChange=${(v) => setSetting('showMeaning', v)} />
          <${Toggle} label=${t('settings.vibrate')} value=${s.haptics} onChange=${(v) => setSetting('haptics', v)} />
          <${Segments} label=${t('settings.theme')} value=${s.theme} options=${[['auto', t('settings.themeAuto')], ['light', t('settings.themeLight')], ['dark', t('settings.themeDark')]]} onChange=${(v) => setSetting('theme', v)} />
        </div>
      </section>

      <section class="block">
        <div class="block-head"><h2>${t('settings.yourData')}</h2></div>
        <p class="note">${t('settings.dataNote')}</p>
        ${native.canSaveFiles()
          ? html`
            <div class="pair">
              <button class="btn ghost" onClick=${save}>${t('backup.save')}</button>
              <button class="btn ghost" onClick=${restore}>${t('backup.restore')}</button>
            </div>
            <p class="note">${t('backup.note')}</p>`
          : html`<p class="notice">${t('backup.previewOnly')}</p>`}
      </section>
    <//>
  `;
}
