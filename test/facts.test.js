// The fact of the day: which fact a day gets, in which language it is shown, its reminder, and
// its card and sheet on Today. The facts here are filler that says so, never a real text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { fillerFacts } from './content-helpers.js';
import { factOfDay, factText, FACT_LANGS } from '../src/lib/facts.js';
import { content } from '../src/content/remote.js';
import * as S from '../src/state.js';
import { plan } from '../src/schedule.js';
import { setLang, LANGS, t } from '../src/i18n/index.js';
import { nav, followRoute } from '../src/ui/nav.js';
import { App } from '../src/ui/app.js';
import { Today, FactSheet } from '../src/ui/today.js';
import { SettingsPage } from '../src/ui/settings.js';
import { addDays, dayKey } from '../src/lib/dates.js';

const info = { notifications: true, exact: true, night: false, version: 'test' };
const draw = (Comp, props = {}) => renderToString(h(Comp, props));
const reminders = (planned) => planned.items.filter((i) => i.id === 'f:fact');

/** A phone past the first-start screens, with these facts on it. */
function ready(lang = 'en', facts = []) {
  S._reset('');
  S.setSetting('lang', lang);
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
  S.finishOnboarding();
  setLang(lang);
  nav.tab = 'today';
  nav.page = null;
  nav.sheet = null;
  content._set({ facts });
}

test('the fact of the day is the same all day, another the next day, and every fact comes round', () => {
  const facts = fillerFacts(5);
  const today = factOfDay('2026-12-20', facts);
  assert.equal(factOfDay('2026-12-20', facts), today);
  assert.notEqual(factOfDay('2026-12-21', facts).id, today.id);
  const seen = new Set();
  let key = '2027-01-01';
  for (let i = 0; i < facts.length; i += 1) {
    seen.add(factOfDay(key, facts).id);
    key = addDays(key, 1);
  }
  assert.equal(seen.size, facts.length);
  // The same method as the dhikr of the day: the number of the day picks the place in the list.
  assert.equal(factOfDay('1970-01-01', facts), facts[0]);
  assert.equal(factOfDay('1970-01-03', facts), facts[2]);
  assert.equal(factOfDay('1969-12-31', facts), facts[4]);
  assert.equal(factOfDay('2026-12-21', fillerFacts(1)).id, 1, 'one fact is the fact of every day');
  assert.equal(factOfDay('2026-12-20', []), null);
  assert.equal(factOfDay('2026-12-20', undefined), null);
});

test("a fact is shown in the person's language when it has it, else in the first of English, French, Arabic that it has", () => {
  assert.deepEqual(FACT_LANGS, ['en', 'fr', 'ar']);
  const [all] = fillerFacts(1);
  assert.deepEqual(factText(all, 'en'), { text: all.en, lang: 'en', dir: 'ltr' });
  assert.deepEqual(factText(all, 'fr'), { text: all.fr, lang: 'fr', dir: 'ltr' });
  assert.deepEqual(factText(all, 'ar'), { text: all.ar, lang: 'ar', dir: 'rtl' });
  const [frAr] = fillerFacts(1, ['fr', 'ar']);
  assert.deepEqual(factText(frAr, 'en'), { text: frAr.fr, lang: 'fr', dir: 'ltr' }, 'no English: French comes before Arabic');
  const [enAr] = fillerFacts(1, ['en', 'ar']);
  assert.deepEqual(factText(enAr, 'fr'), { text: enAr.en, lang: 'en', dir: 'ltr' });
  const [enFr] = fillerFacts(1, ['en', 'fr']);
  assert.deepEqual(factText(enFr, 'ar'), { text: enFr.en, lang: 'en', dir: 'ltr' });
  const [arOnly] = fillerFacts(1, ['ar']);
  assert.deepEqual(factText(arOnly, 'en'), { text: arOnly.ar, lang: 'ar', dir: 'rtl' }, 'an Arabic fact reads right to left on an English screen too');
  assert.deepEqual(factText(arOnly, 'fr'), { text: arOnly.ar, lang: 'ar', dir: 'rtl' });
  const [frOnly] = fillerFacts(1, ['fr']);
  assert.deepEqual(factText(frOnly, 'ar'), { text: frOnly.fr, lang: 'fr', dir: 'ltr' });
  // A language the app does not have, a text of spaces only, a fact with nothing in it.
  assert.equal(factText(all, 'de').lang, 'en');
  assert.equal(factText({ en: '  ', fr: frOnly.fr, ar: '' }, 'en').lang, 'fr');
  assert.equal(factText({ en: '', fr: ' ', ar: '' }, 'en'), null);
  assert.equal(factText(null, 'en'), null);
});

test('the fact reminder is planned only for days that have a fact, and only while its switch is on', () => {
  ready();
  const now = new Date(2026, 11, 20, 8, 0, 0);
  const r = S.getState().settings.remind;
  assert.deepEqual([r.fact, r.factAt], [true, '16:00'], 'on by default, at four in the afternoon');
  assert.equal(reminders(plan(now, { days: 7 })).length, 0, 'no facts on the phone: nothing is planned');

  content._set({ facts: fillerFacts(3, ['en', 'ar']) });
  let items = reminders(plan(now, { days: 7 }));
  assert.equal(items.length, 7, 'one a day');
  items.forEach((item, i) => {
    const key = addDays('2026-12-20', i);
    const fact = factOfDay(key, content.facts());
    const at = new Date(item.t);
    assert.deepEqual([dayKey(at), at.getHours(), at.getMinutes()], [key, 16, 0]);
    assert.deepEqual([item.title, item.body, item.route, item.ch], ['Fact of the day', fact.en, 'fact', 'wird']);
    assert.equal(item.big, `${fact.en}\n\n${fact.source}`, 'opened out, it shows the source too');
    assert.equal(item.act, undefined, 'there is nothing to tick off');
  });
  assert.notEqual(items[0].body, items[1].body);

  // The words follow the language, with the fallback: these facts have no French.
  setLang('ar');
  const first = factOfDay('2026-12-20', content.facts());
  assert.deepEqual([reminders(plan(now, { days: 1 }))[0].title, reminders(plan(now, { days: 1 }))[0].body], [t('fact.title'), first.ar]);
  setLang('fr');
  assert.deepEqual([reminders(plan(now, { days: 1 }))[0].title, reminders(plan(now, { days: 1 }))[0].body], ['Le saviez-vous ?', first.en]);
  setLang('en');

  // Its own time, and its own switch: the dhikr of the day is not touched by it.
  S.setSetting('remind.factAt', '07:30');
  items = reminders(plan(now, { days: 7 }));
  assert.equal(items.length, 6, "today's time has passed");
  assert.deepEqual([new Date(items[0].t).getHours(), new Date(items[0].t).getMinutes()], [7, 30]);
  S.setSetting('remind.fact', false);
  const off = plan(now, { days: 7 });
  assert.equal(reminders(off).length, 0);
  assert.equal(off.items.filter((i) => i.id === 'd:daily').length, 7);
  S.setSetting('remind.fact', true);
  S.setSetting('remind.daily', false);
  assert.equal(reminders(plan(now, { days: 7 })).length, 6);

  // The facts are taken back on the server: the reminders go with them.
  content._set({ facts: [] });
  assert.equal(reminders(plan(now, { days: 7 })).length, 0);

  // A phone that saved its settings before this reminder existed gets it with its defaults.
  S._reset(JSON.stringify({ v: 2, onboarded: true, settings: { remind: { prayers: false, dailyAt: '09:00' } }, days: {} }));
  assert.deepEqual([S.getState().settings.remind.fact, S.getState().settings.remind.factAt, S.getState().settings.remind.dailyAt], [true, '16:00', '09:00']);
});

test('a tapped fact reminder opens the fact sheet on Today', () => {
  ready('en', fillerFacts(2));
  nav.tab = 'more';
  followRoute('fact');
  assert.deepEqual([nav.tab, nav.page, nav.sheet], ['today', null, { name: 'fact' }]);
  const app = draw(App);
  const fact = factOfDay(dayKey(), content.facts());
  assert.ok(app.includes('role="dialog"') && app.includes(`<p class="fact-text" lang="en" dir="ltr">${fact.en}</p>`));
  nav.sheet = null;
});

for (const { id } of LANGS) {
  test(`${id}: Today shows the fact of the day under the dhikr of the day, and the sheet shows it whole`, () => {
    ready(id);
    const now = new Date();
    const dir = id === 'ar' ? 'rtl' : 'ltr';
    const without = draw(Today, { now, info });
    assert.ok(!without.includes('fact-card') && !without.includes(t('fact.title')), 'no facts on the phone, no card');
    assert.ok(draw(FactSheet).includes(t('fact.none')));

    content._set({ facts: fillerFacts(4) });
    const fact = factOfDay(dayKey(now), content.facts());
    const out = draw(Today, { now, info });
    assert.ok(out.includes(`<h2>${t('fact.title')}</h2>`));
    assert.ok(out.indexOf('fact-card') > out.indexOf(`<h2>${t('daily.title')}</h2>`), 'under the dhikr of the day');
    assert.ok(out.includes(`<span class="fact-text clamp" lang="${id}" dir="${dir}">${fact[id]}</span>`), 'the text, with its language and direction');
    assert.ok(out.includes(`<span class="fact-source" dir="auto">${fact.source}</span>`), 'the source under it');
    // Only today has a fact card: an earlier day is for filling in what was done.
    assert.equal((out.match(/fact-card/g) || []).length, 1);

    const sheet = draw(FactSheet);
    assert.ok(sheet.includes(`<p class="fact-text" lang="${id}" dir="${dir}">${fact[id]}</p>`), 'the sheet shows it whole, not clamped');
    assert.ok(sheet.includes(t('fact.sourceLabel')) && sheet.includes(`<bdi>${fact.source}</bdi>`));
    assert.ok(sheet.includes(t('fact.note')) && !sheet.includes(t('fact.none')));
    for (const shown of [out, sheet]) assert.ok(!/undefined|NaN|\[object|fact\.[a-z]+[A-Z]?[a-z]*</.test(shown.replace(/class="[^"]*"/g, '')));

    // A fact that is not written in the person's language keeps its own language and direction.
    const other = id === 'ar' ? 'fr' : 'ar';
    content._set({ facts: fillerFacts(2, [other]) });
    const foreign = factOfDay(dayKey(now), content.facts());
    const mark = `lang="${other}" dir="${other === 'ar' ? 'rtl' : 'ltr'}">${foreign[other]}<`;
    assert.ok(draw(Today, { now, info }).includes(mark) && draw(FactSheet).includes(mark));
  });

  test(`${id}: Settings has the fact reminder's switch and time under the dhikr of the day`, () => {
    ready(id);
    const on = draw(SettingsPage, { info });
    for (const key of ['fact.title', 'settings.factHint', 'settings.factTime']) assert.ok(on.includes(t(key)), key);
    assert.ok(on.includes('value="16:00"'));
    assert.ok(on.indexOf(t('settings.factHint')) > on.indexOf(t('settings.dailyTime')), 'after the dhikr of the day');
    assert.ok(on.indexOf(t('settings.factHint')) < on.indexOf(t('settings.remindNote')), 'inside the reminders card');
    S.setSetting('remind.fact', false);
    const off = draw(SettingsPage, { info });
    assert.ok(off.includes(t('settings.factHint')) && !off.includes(t('settings.factTime')), 'switched off, its time is put away');
  });
}

test('a fact is drawn as text only: markup inside it is shown, never run', () => {
  const sly = 'Stand-in <b>fact</b> <img src=x onerror=alert(1)> <script>alert(1)</script> &amp; filler';
  ready('en', [{ id: 1, en: sly, fr: sly, ar: sly, source: 'Stand-in <i>source</i>' }]);
  for (const out of [draw(Today, { now: new Date(), info }), draw(FactSheet)]) {
    assert.ok(!/<b>fact|<img|<script|<i>source/.test(out), 'no element is made from a fact');
    assert.ok(out.includes('Stand-in &lt;b>fact&lt;/b>') && out.includes('&lt;script>alert(1)&lt;/script> &amp;amp; filler'));
    assert.ok(out.includes('Stand-in &lt;i>source&lt;/i>'));
  }
  // In a reminder it is the same plain characters.
  const item = reminders(plan(new Date(2026, 11, 20, 8, 0, 0), { days: 1 }))[0];
  assert.equal(item.body, sly);
});
