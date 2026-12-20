import test from 'node:test';
import assert from 'node:assert/strict';
import { Coordinates, CalculationMethod, PrayerTimes } from 'adhan';
import { timesFor, dayStatus, resolveMethod, methodForCountry, qiblaBearing, METHOD_IDS, PRAYERS } from '../src/lib/prayer.js';

const base = { method: 'auto', asr: 'standard', highLat: 'auto', adjust: {} };
const casa = { ...base, loc: { lat: 33.5731, lon: -7.5898, country: 'MA', name: 'Casablanca' } };
const DAY = '2026-12-20';

test('Morocco gets its own preset, and it matches what Wirdi 1.0 calculated', () => {
  assert.equal(resolveMethod(casa), 'morocco');
  const p = CalculationMethod.Other();
  p.fajrAngle = 19;
  p.ishaAngle = 17;
  const ref = new PrayerTimes(new Coordinates(33.5731, -7.5898), new Date(2026, 11, 20, 12), p);
  const mine = timesFor(casa, DAY);
  for (const k of ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha']) assert.equal(mine[k].getTime(), ref[k].getTime(), k);
});

test('Casablanca on 20 December falls in the expected windows (universal time)', () => {
  // Written in UTC so the test does not depend on which offset Morocco keeps in a given year.
  const utc = (d) => d.getUTCHours() * 60 + d.getUTCMinutes();
  const t = timesFor(casa, DAY);
  assert.ok(utc(t.fajr) >= 5 * 60 + 45 && utc(t.fajr) <= 6 * 60 + 5, `fajr ${t.fajr.toISOString()}`);
  assert.ok(utc(t.sunrise) >= 7 * 60 + 20 && utc(t.sunrise) <= 7 * 60 + 40, `sunrise ${t.sunrise.toISOString()}`);
  assert.ok(utc(t.dhuhr) >= 12 * 60 + 20 && utc(t.dhuhr) <= 12 * 60 + 40, `dhuhr ${t.dhuhr.toISOString()}`);
  assert.ok(utc(t.maghrib) >= 17 * 60 + 15 && utc(t.maghrib) <= 17 * 60 + 35, `maghrib ${t.maghrib.toISOString()}`);
  assert.ok(utc(t.isha) >= 18 * 60 + 40 && utc(t.isha) <= 19 * 60, `isha ${t.isha.toISOString()}`);
});

test('the six times come in order, with the night marks after Isha', () => {
  const t = timesFor(casa, DAY);
  const order = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha', 'midnight', 'lastThird'].map((k) => t[k].getTime());
  for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], `position ${i}`);
});

test('Hanafi Asr is later, and minute adjustments move one prayer only', () => {
  const std = timesFor(casa, DAY);
  const han = timesFor({ ...casa, asr: 'hanafi' }, DAY);
  assert.ok(han.asr.getTime() > std.asr.getTime() + 20 * 60000);
  assert.equal(han.dhuhr.getTime(), std.dhuhr.getTime());
  const adj = timesFor({ ...casa, adjust: { fajr: -3, dhuhr: 5 } }, DAY);
  assert.equal(adj.fajr.getTime(), std.fajr.getTime() - 3 * 60000);
  assert.equal(adj.dhuhr.getTime(), std.dhuhr.getTime() + 5 * 60000);
  assert.equal(adj.isha.getTime(), std.isha.getTime());
});

test('each country starts on its usual method, and every method gives valid times', () => {
  assert.equal(methodForCountry('SA'), 'ummalqura');
  assert.equal(methodForCountry('PK'), 'karachi');
  assert.equal(methodForCountry('US'), 'northamerica');
  assert.equal(methodForCountry('FR'), 'mwl');
  assert.equal(resolveMethod({ ...casa, method: 'egyptian' }), 'egyptian');
  for (const id of METHOD_IDS) {
    const t = timesFor({ ...casa, method: id }, DAY);
    for (const p of PRAYERS) assert.ok(!Number.isNaN(t[p].getTime()), `${id} ${p}`);
  }
});

test('a place in the far north still gets Fajr and Isha in midsummer', () => {
  const oslo = { ...base, loc: { lat: 59.91, lon: 10.75, country: 'NO', name: 'Oslo' } };
  const t = timesFor(oslo, '2026-06-21');
  for (const p of PRAYERS) assert.ok(!Number.isNaN(t[p].getTime()), p);
});

test('the next prayer rolls over to tomorrow after Isha', () => {
  const noon = dayStatus(casa, new Date(2026, 11, 20, 12, 0));
  assert.equal(noon.current, 'fajr');
  assert.equal(noon.next.prayer, 'dhuhr');
  const night = dayStatus(casa, new Date(2026, 11, 20, 23, 0));
  assert.equal(night.current, 'isha');
  assert.equal(night.next.prayer, 'fajr');
  assert.equal(night.next.key, '2026-12-21');
});

test('Qibla bearings: east from Casablanca, south-east from Paris, north-west from Jakarta', () => {
  const casaB = qiblaBearing(33.5731, -7.5898);
  assert.ok(casaB > 90 && casaB < 97, String(casaB));
  const paris = qiblaBearing(48.8566, 2.3522);
  assert.ok(paris > 115 && paris < 122, String(paris));
  const jakarta = qiblaBearing(-6.2, 106.8);
  assert.ok(jakarta > 290 && jakarta < 300, String(jakarta));
});
