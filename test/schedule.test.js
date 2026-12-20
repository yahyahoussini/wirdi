import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/state.js';
import { plan, IOS_LIMIT } from '../src/schedule.js';
import { setLang } from '../src/i18n/index.js';
import { dayKey } from '../src/lib/dates.js';

function ready() {
  S._reset('');
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
  S.finishOnboarding();
  setLang('en');
}

test('nothing is planned before the first start is finished', () => {
  S._reset('');
  assert.equal(plan(new Date(2026, 11, 20, 12, 0)).items.length, 0);
});

test('the plan holds only future reminders, in time order, with a renewal nudge on the last day', () => {
  ready();
  const now = new Date(2026, 11, 20, 12, 0);
  const p = plan(now);
  assert.ok(p.items.length > 300);
  for (let i = 0; i < p.items.length; i++) {
    assert.ok(p.items[i].t > now.getTime());
    if (i) assert.ok(p.items[i].t >= p.items[i - 1].t);
  }
  const renew = p.items.filter((i) => i.id === 'sys:renew');
  assert.equal(renew.length, 1);
  assert.ok(p.items[p.items.length - 1].t - renew[0].t < 24 * 3600 * 1000);
  const first = p.items[0];
  assert.equal(first.id, 'p:dhuhr');
  assert.match(first.title, /^Dhuhr \d\d:\d\d$/);
  assert.equal(first.act.type, 'prayer');
});

test('a logged prayer and a finished set are not reminded again that day', () => {
  ready();
  const now = new Date(2026, 11, 20, 12, 0);
  const today = dayKey(now);
  S.setPrayer(today, 'asr', 'on');
  S.markSet(today, 'evening', true);
  const todays = plan(now).items.filter((i) => dayKey(new Date(i.t)) === today);
  assert.ok(!todays.some((i) => i.id === 'p:asr'));
  assert.ok(!todays.some((i) => i.id === 'a:evening'));
  assert.ok(todays.some((i) => i.id === 'p:maghrib'));
});

test('switching a reminder off removes it, and reminders follow the language', () => {
  ready();
  const now = new Date(2026, 11, 20, 12, 0);
  S.setSetting('remind.prayers', false);
  assert.ok(!plan(now).items.some((i) => i.ch === 'prayer'));
  S.setSetting('remind.prayers', true);
  setLang('fr');
  const fr = plan(now).items.find((i) => i.id === 'q:page');
  setLang('en');
  const en = plan(now).items.find((i) => i.id === 'q:page');
  assert.equal(en.title, 'Your Quran page');
  assert.ok(fr.title.length > 0);
});

test('with a limit the plan keeps the soonest reminders and still ends with the nudge', () => {
  ready();
  const p = plan(new Date(2026, 11, 20, 12, 0), { limit: IOS_LIMIT });
  assert.equal(p.items.length, IOS_LIMIT);
  assert.equal(p.items[p.items.length - 1].id, 'sys:renew');
  const spanDays = (p.items[p.items.length - 2].t - p.items[0].t) / 86400000;
  assert.ok(spanDays > 4 && spanDays < 12, String(spanDays));
});
