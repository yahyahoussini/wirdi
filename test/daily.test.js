import test from 'node:test';
import assert from 'node:assert/strict';
import { THEMES, themesOf, dailyPool, dhikrOfDay } from '../src/lib/daily.js';
import { addDays } from '../src/lib/dates.js';
import * as S from '../src/state.js';
import { plan } from '../src/schedule.js';
import { setLang } from '../src/i18n/index.js';

test('the dhikr of the day is the same all day and changes the next day', () => {
  setLang('en');
  const a = dhikrOfDay('2026-12-20');
  const again = dhikrOfDay('2026-12-20');
  const next = dhikrOfDay('2026-12-21');
  assert.ok(a && a.item.ar && a.item.ref, 'has Arabic text and a source');
  assert.equal(a.item.id, again.item.id);
  assert.notEqual(a.item.id, next.item.id);
  assert.notEqual(a.theme, next.theme, 'themes take turns');
});

test('every dhikr of the chosen themes comes round, each with a source', () => {
  setLang('en');
  const pool = dailyPool(THEMES);
  assert.ok(pool.length >= 20);
  const seen = new Set();
  let key = '2027-01-01';
  for (let i = 0; i < pool.length; i += 1) {
    const pick = dhikrOfDay(key);
    seen.add(pick.item.id);
    assert.ok(pick.item.ref, `${pick.item.id} has a source`);
    key = addDays(key, 1);
  }
  assert.equal(seen.size, pool.length);
});

test('only the chosen themes are used, and none chosen means all', () => {
  setLang('en');
  assert.deepEqual(themesOf({ daily_rizq: true, daily_life: false, daily_health: false }), ['rizq']);
  assert.deepEqual(themesOf({ daily_rizq: false, daily_life: false, daily_health: false }), THEMES);
  let key = '2027-03-01';
  for (let i = 0; i < 12; i += 1) {
    assert.equal(dhikrOfDay(key, ['rizq']).theme, 'rizq');
    key = addDays(key, 1);
  }
  assert.equal(dhikrOfDay('2027-03-01', ['rizq']).title, 'Provision and debt');
});

test('the plan carries one dhikr reminder a day, in the chosen language, and none when switched off', () => {
  S._reset('');
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
  S.finishOnboarding();
  setLang('fr');
  const now = new Date(2026, 11, 20, 8, 0, 0);
  let items = plan(now, { days: 7 }).items.filter((i) => i.id === 'd:daily');
  assert.equal(items.length, 7);
  assert.match(items[0].title, /^Dhikr du jour · /);
  assert.ok(/[\u0600-\u06FF]/.test(items[0].body), 'the body is the Arabic dhikr');
  assert.ok(items[0].big.includes(items[0].body) && items[0].big.length > items[0].body.length, 'the long form adds meaning and source');
  assert.equal(items[0].route, 'dhikr');
  assert.equal(new Date(items[0].t).getHours(), 10);
  assert.notEqual(items[0].body, items[1].body);
  S.setSetting('remind.daily', false);
  items = plan(now, { days: 7 }).items.filter((i) => i.id === 'd:daily');
  assert.equal(items.length, 0);
  assert.equal(S.getState().settings.remind.daily, false);
  setLang('en');
});
