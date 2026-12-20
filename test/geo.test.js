import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, nearestCity, searchCities, countryFromTimeZone, placeLabel, biggestCityOf } from '../src/lib/geo.js';

test('distance between Casablanca and Rabat is about 87 km', () => {
  const km = distanceKm({ lat: 33.5731, lon: -7.5898 }, { lat: 34.0209, lon: -6.8416 });
  assert.ok(km > 80 && km < 95, String(km));
  assert.equal(distanceKm({ lat: 1, lon: 1 }, { lat: 1, lon: 1 }), 0);
});

test('a position is named after the nearest listed city', () => {
  assert.equal(nearestCity(33.59, -7.6).name, 'Casablanca');
  assert.equal(nearestCity(21.42, 39.83).name, 'Mecca');
  assert.equal(nearestCity(-40, -140), null);
  assert.deepEqual(placeLabel(32.34, -6.35), { name: 'Beni Mellal', country: 'MA' });
});

test('city search ignores accents and case, and prefers the given country', () => {
  assert.equal(searchCities('casab')[0].name, 'Casablanca');
  assert.equal(searchCities('fes')[0].country, 'MA');
  assert.ok(searchCities('tanger', 8, 'MA').some((c) => c.country === 'MA') || searchCities('tangier', 8, 'MA')[0].country === 'MA');
  assert.deepEqual(searchCities('x'), []);
  assert.ok(searchCities('paris').some((c) => c.country === 'FR'));
});

test('time zones map to countries, and the biggest city of a country is known', () => {
  assert.equal(countryFromTimeZone('Africa/Casablanca'), 'MA');
  assert.equal(countryFromTimeZone('Asia/Riyadh'), 'SA');
  assert.equal(countryFromTimeZone('Antarctica/Troll'), '');
  assert.equal(biggestCityOf('MA').name, 'Casablanca');
});

test('city names follow the language, and the search knows them', async () => {
  const { cityName, searchCities } = await import('../src/lib/geo.js');
  assert.equal(cityName('Marrakesh', 'MA', 'ar'), 'مراكش');
  assert.equal(cityName('Marrakesh', 'MA', 'fr'), 'Marrakech');
  assert.equal(cityName('Marrakesh', 'MA', 'en'), 'Marrakesh');
  assert.equal(cityName('Oujda-Angad', 'MA', 'en'), 'Oujda');
  assert.equal(cityName('Mecca', 'SA', 'en'), 'Makkah');
  assert.equal(cityName('Springfield', 'US', 'ar'), 'Springfield');
  assert.equal(searchCities('طنجة')[0].name, 'Tangier');
  assert.equal(searchCities('الدار البيضاء')[0].name, 'Casablanca');
  assert.equal(searchCities('بيضاء')[0].name, 'Casablanca');
  assert.equal(searchCities('tanger')[0].name, 'Tangier');
  assert.equal(searchCities('marrakech')[0].name, 'Marrakesh');
  assert.equal(searchCities('makkah')[0].name, 'Mecca');
  assert.equal(searchCities('rabat')[0].name, 'Rabat');
});
