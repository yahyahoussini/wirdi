import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/state.js';
import { dayKey } from '../src/lib/dates.js';
import { itemsOf } from '../src/content/index.js';

const V1 = JSON.stringify({
  v: 1, onboarded: true,
  settings: { cityId: 'rabat', cityName: 'Rabat', lat: 34.0209, lon: -6.8416, adjust: { fajr: 2, sunrise: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 }, hijriShift: 1, theme: 'dark', quranPages: 604, remind: { prayers: false } },
  quran: { page: 12, rounds: 0 }, tasbih: { current: 't-istighfar', custom: [] },
  days: { '2026-12-19': { p: { fajr: 'on', isha: 'late' }, x: { witr: 1 }, a: {}, t: { 't-istighfar': 100 }, q: [11] } },
});

test('a saved state from Wirdi 1.0 keeps its data and gains the new settings', () => {
  S._reset(V1);
  const st = S.getState();
  assert.equal(st.v, 2);
  assert.equal(st.onboarded, true);
  assert.deepEqual({ lat: st.settings.loc.lat, name: st.settings.loc.name, mode: st.settings.loc.mode, country: st.settings.loc.country }, { lat: 34.0209, name: 'Rabat', mode: 'manual', country: 'MA' });
  assert.equal(st.settings.home.name, 'Rabat');
  assert.equal(st.settings.lang, 'en');
  assert.equal(st.settings.school, 'maliki');
  assert.equal(st.settings.adjust.fajr, 2);
  assert.equal(st.settings.remind.prayers, false);
  assert.equal(st.settings.remind.sleepAt, '22:30');
  assert.equal(st.settings.travel.on, false);
  assert.equal(st.settings.cityId, undefined);
  assert.equal(st.days['2026-12-19'].p.isha, 'late');
  assert.equal(st.quran.page, 12);
});

test('a backup file from Wirdi 1.0 restores, and a foreign file is refused', () => {
  S._reset('');
  const file = JSON.stringify({ app: 'wirdi', exported: 'x', state: JSON.parse(V1) });
  assert.equal(S.importBackup(file), true);
  assert.equal(S.getState().settings.loc.name, 'Rabat');
  assert.equal(S.importBackup('{"app":"other","state":{}}'), false);
  assert.equal(S.importBackup('not json'), false);
  const again = JSON.parse(S.exportBackup());
  assert.equal(again.app, 'wirdi');
  assert.equal(again.state.days['2026-12-19'].t['t-istighfar'], 100);
});

test('a fresh start has no language yet and a guessed place', () => {
  S._reset('');
  const st = S.getState();
  assert.equal(st.onboarded, false);
  assert.equal(st.settings.lang, '');
  assert.ok(st.settings.loc.name.length > 0);
  assert.equal(st.settings.home, null);
});

test('a position from the phone sets the place, and only a real move changes it', () => {
  S._reset('');
  assert.equal(S.applyPosition({ lat: 33.58831, lon: -7.61138 }), 'first');
  let loc = S.getState().settings.loc;
  assert.deepEqual({ mode: loc.mode, name: loc.name, country: loc.country }, { mode: 'auto', name: 'Casablanca', country: 'MA' });
  assert.equal(S.getState().settings.school, 'maliki');
  S.finishOnboarding();
  assert.equal(S.getState().settings.home.name, 'Casablanca');
  assert.equal(S.applyPosition({ lat: 33.6, lon: -7.6 }), 'same');
  assert.equal(S.applyPosition({ lat: 31.6295, lon: -7.9811 }), 'moved');
  loc = S.getState().settings.loc;
  assert.equal(loc.name, 'Marrakesh');
  assert.equal(S.getState().settings.home.name, 'Casablanca', 'home stays where it was set');
  assert.equal(S.getState().settings.school, 'maliki', 'a later move does not change the school');
});

test('choosing a city by hand sets the country defaults only before the first start is finished', () => {
  S._reset('');
  S.setCity({ name: 'Karachi', country: 'PK', lat: 24.86, lon: 67.01 });
  assert.equal(S.getState().settings.asr, 'hanafi');
  assert.equal(S.getState().settings.school, 'hanafi');
  S.finishOnboarding();
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.59, lon: -7.61 });
  assert.equal(S.getState().settings.asr, 'hanafi', 'the person keeps the choice they have');
});

test('prayers, extras, adhkar counts, the counter and the Quran bookmark', () => {
  S._reset('');
  const today = dayKey();
  S.setPrayer(today, 'fajr', 'on');
  S.setPrayer(today, 'dhuhr', 'missed');
  S.setPrayer(today, 'dhuhr', null);
  assert.deepEqual(S.day(today).p, { fajr: 'on' });
  S.toggleExtra(today, 'witr');
  S.toggleExtra(today, 'witr');
  assert.deepEqual(S.day(today).x, {});

  const items = itemsOf('wake', 'full');
  for (const it of items) for (let i = 0; i < (it.count || 1); i++) S.countDhikr(today, 'wake', null, it);
  assert.ok(S.setProgress(today, 'wake', null).done > 0);
  S.uncountDhikr(today, 'wake', null, items[0]);
  assert.equal(S.setProgress(today, 'wake', null).done, 0);

  S.addCount(today, 't-istighfar', 1);
  S.addCount(today, 't-istighfar', 1);
  S.addCount(today, 't-istighfar', -5);
  assert.equal(S.day(today).t['t-istighfar'], undefined);

  S.setSetting('quranPages', 604);
  S.setQuranPage(604);
  S.readQuranPage(today);
  assert.deepEqual([S.getState().quran.page, S.getState().quran.rounds], [1, 1]);
  S.undoQuranPage(today);
  assert.deepEqual([S.getState().quran.page, S.getState().quran.rounds], [604, 0]);
});

test('a reminder button pressed while the app was closed is logged once', () => {
  S._reset('');
  const today = dayKey();
  const lines = [
    JSON.stringify({ type: 'prayer', key: 'asr', date: today }),
    JSON.stringify({ type: 'prayer', key: 'asr', date: today }),
    JSON.stringify({ type: 'extra', key: 'duha', date: today }),
    JSON.stringify({ type: 'prayer', key: 'nonsense', date: today }),
    'broken',
    JSON.stringify({ type: 'prayer', key: 'isha', date: 'bad-date' }),
  ].join('\n');
  S.applyPending(lines);
  assert.deepEqual(S.day(today).p, { asr: 'on' });
  assert.deepEqual(S.day(today).x, { duha: 1 });
});

test('travel mode remembers the day it began and the dismissed hint', () => {
  S._reset('');
  S.setTravel(true, '2026-12-18');
  assert.deepEqual([S.getState().settings.travel.on, S.getState().settings.travel.since], [true, '2026-12-18']);
  S.setTravel(false, '2026-12-20');
  assert.equal(S.getState().settings.travel.since, null);
  S.dismissTravelHint();
  assert.ok(S.getState().settings.travel.dismissedAt.includes(','));
});

test('a new install opens in the light look', () => {
  S._reset('');
  assert.equal(S.getState().settings.theme, 'light');
});
