import test from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, addDays, lastDays, daysBetween, atTime, clock, longDate, hijriDate, weekdayLetter } from '../src/lib/dates.js';

test('a day runs until 03:00', () => {
  assert.equal(dayKey(new Date(2026, 11, 21, 2, 59)), '2026-12-20');
  assert.equal(dayKey(new Date(2026, 11, 21, 3, 0)), '2026-12-21');
  assert.equal(dayKey(new Date(2026, 11, 20, 23, 30)), '2026-12-20');
});

test('adding days crosses months and years', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
  assert.deepEqual(lastDays('2027-01-02', 3), ['2026-12-31', '2027-01-01', '2027-01-02']);
  assert.equal(daysBetween('2026-12-20', '2026-12-24'), 4);
});

test('a time before the rollover belongs to the next calendar date', () => {
  assert.equal(atTime('2026-12-20', '21:00').getDate(), 20);
  const late = atTime('2026-12-20', '01:30');
  assert.equal(late.getDate(), 21);
  assert.equal(late.getHours(), 1);
});

test('clock text, 24-hour and 12-hour', () => {
  const d = new Date(2026, 11, 20, 18, 5);
  assert.equal(clock(d), '18:05');
  assert.equal(clock(d, true), '6:05 PM');
  assert.equal(clock(new Date(2026, 11, 20, 0, 7), true), '12:07 AM');
  assert.equal(clock(new Date(NaN)), '--:--');
});

test('dates are written in each language with Latin digits', () => {
  assert.match(longDate('2026-12-20', 'en-GB'), /Sunday 20 December/);
  assert.match(longDate('2026-12-20', 'fr-FR'), /dimanche 20 décembre/);
  const ar = longDate('2026-12-20', 'ar-MA-u-nu-latn');
  assert.match(ar, /20/);
  assert.match(ar, /الأحد/);
  assert.ok(weekdayLetter('2026-12-20', 'fr-FR').length >= 1);
});

test('the Hijri date is calculated and can be shifted a day', () => {
  const a = hijriDate('2026-12-20', 0, 'en-GB');
  const b = hijriDate('2026-12-20', 1, 'en-GB');
  assert.match(a, /\d+ .+ 14\d\d/);
  assert.notEqual(a, b);
  assert.match(hijriDate('2026-12-20', 0, 'ar-MA-u-nu-latn'), /14\d\d/);
});
