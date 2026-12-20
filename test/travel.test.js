import test from 'node:test';
import assert from 'node:assert/strict';
import { travelInfo, rakatFor, RAKAT, SUGGEST_KM, placeStamp } from '../src/lib/travel.js';

const casa = { lat: 33.5731, lon: -7.5898, name: 'Casablanca' };
const marrakech = { lat: 31.6295, lon: -7.9811, name: 'Marrakech' };
const rabat = { lat: 34.0209, lon: -6.8416, name: 'Rabat' };
const off = { on: false, since: null, shorten: true, combine: false, dismissedAt: '' };

test("only the four-rak'at prayers are shortened", () => {
  assert.deepEqual([RAKAT.fajr.short, RAKAT.dhuhr.short, RAKAT.asr.short, RAKAT.maghrib.short, RAKAT.isha.short], [2, 2, 2, 3, 2]);
  const on = travelInfo({ home: casa, loc: marrakech, travel: { ...off, on: true, since: '2026-12-18' } }, '2026-12-20');
  assert.equal(rakatFor('dhuhr', on), 2);
  assert.equal(rakatFor('maghrib', on), 3);
  const full = travelInfo({ home: casa, loc: marrakech, travel: { ...off, on: true, since: '2026-12-18', shorten: false } }, '2026-12-20');
  assert.equal(rakatFor('dhuhr', full), 4);
});

test('the day of the journey counts from the day it began', () => {
  const info = travelInfo({ home: casa, loc: marrakech, travel: { ...off, on: true, since: '2026-12-18' } }, '2026-12-20');
  assert.equal(info.days, 3);
  assert.equal(travelInfo({ home: casa, loc: casa, travel: off }, '2026-12-20').days, 0);
});

test('travel mode is suggested far from home, never switched on, and a dismissed hint stays away', () => {
  const far = travelInfo({ home: casa, loc: marrakech, travel: off }, '2026-12-20');
  assert.ok(far.km > 200);
  assert.equal(far.suggest, true);
  assert.equal(far.on, false);
  const nearHome = travelInfo({ home: casa, loc: { lat: 33.7, lon: -7.4 }, travel: off }, '2026-12-20');
  assert.ok(nearHome.km < SUGGEST_KM);
  assert.equal(nearHome.suggest, false);
  const dismissed = travelInfo({ home: casa, loc: marrakech, travel: { ...off, dismissedAt: placeStamp(marrakech) } }, '2026-12-20');
  assert.equal(dismissed.suggest, false);
  const rabatInfo = travelInfo({ home: casa, loc: rabat, travel: off }, '2026-12-20');
  assert.equal(rabatInfo.suggest, rabatInfo.km >= SUGGEST_KM);
});
