// Prayer times, worked out on the phone with the Adhan library. No network is involved.
import { Coordinates, CalculationMethod, PrayerTimes, SunnahTimes, Madhab, HighLatitudeRule, Qibla } from 'adhan';
import { dayKey, parseDay, addDays } from './dates.js';
import { countryFor } from './geo.js';

export const PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
export const ALL_TIMES = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];

/**
 * Calculation methods the app offers. Each entry names the Adhan preset it uses.
 * "morocco" is the one preset the library does not ship: Fajr at 19 degrees and Isha at 17,
 * the same angles the first Wirdi used. They still have to be compared with the official timetable.
 */
export const METHODS = {
  morocco: { make: () => Object.assign(CalculationMethod.Other(), { fajrAngle: 19, ishaAngle: 17 }), fajr: 19, isha: 17 },
  mwl: { make: () => CalculationMethod.MuslimWorldLeague(), fajr: 18, isha: 17 },
  egyptian: { make: () => CalculationMethod.Egyptian(), fajr: 19.5, isha: 17.5 },
  karachi: { make: () => CalculationMethod.Karachi(), fajr: 18, isha: 18 },
  ummalqura: { make: () => CalculationMethod.UmmAlQura(), fajr: 18.5, ishaMinutes: 90 },
  dubai: { make: () => CalculationMethod.Dubai(), fajr: 18.2, isha: 18.2 },
  moonsighting: { make: () => CalculationMethod.MoonsightingCommittee(), fajr: 18, isha: 18 },
  northamerica: { make: () => CalculationMethod.NorthAmerica(), fajr: 15, isha: 15 },
  kuwait: { make: () => CalculationMethod.Kuwait(), fajr: 18, isha: 17.5 },
  qatar: { make: () => CalculationMethod.Qatar(), fajr: 18, ishaMinutes: 90 },
  singapore: { make: () => CalculationMethod.Singapore(), fajr: 20, isha: 18 },
  tehran: { make: () => CalculationMethod.Tehran(), fajr: 17.7, isha: 14 },
  turkey: { make: () => CalculationMethod.Turkey(), fajr: 18, isha: 17 },
};
export const METHOD_IDS = Object.keys(METHODS);

// Starting choice per country. The person can change it in Settings at any time.
const COUNTRY_METHOD = {
  MA: 'morocco', SA: 'ummalqura', AE: 'dubai', KW: 'kuwait', QA: 'qatar', EG: 'egyptian', PK: 'karachi', IN: 'karachi', BD: 'karachi',
  AF: 'karachi', US: 'northamerica', CA: 'northamerica', SG: 'singapore', MY: 'singapore', ID: 'singapore', BN: 'singapore', TR: 'turkey', IR: 'tehran',
};

export function methodForCountry(country) {
  return COUNTRY_METHOD[country] || 'mwl';
}

/** The method in force: the person's own choice, or the starting choice for the country of the place. */
export function resolveMethod(settings) {
  if (settings.method && settings.method !== 'auto' && METHODS[settings.method]) return settings.method;
  const loc = settings.loc || {};
  return methodForCountry(loc.country || countryFor(loc.lat, loc.lon));
}

function paramsFor(settings) {
  const params = METHODS[resolveMethod(settings)].make();
  params.madhab = settings.asr === 'hanafi' ? Madhab.Hanafi : Madhab.Shafi;
  const loc = settings.loc;
  if (settings.highLat === 'seventh') params.highLatitudeRule = HighLatitudeRule.SeventhOfTheNight;
  else if (settings.highLat === 'angle') params.highLatitudeRule = HighLatitudeRule.TwilightAngle;
  else if (settings.highLat === 'middle') params.highLatitudeRule = HighLatitudeRule.MiddleOfTheNight;
  else params.highLatitudeRule = HighLatitudeRule.recommended(new Coordinates(loc.lat, loc.lon));
  const a = settings.adjust || {};
  params.adjustments = { fajr: a.fajr || 0, sunrise: a.sunrise || 0, dhuhr: a.dhuhr || 0, asr: a.asr || 0, maghrib: a.maghrib || 0, isha: a.isha || 0 };
  return params;
}

const cache = new Map();

/**
 * The times of one Wirdi day for the place and method in `settings`.
 * Returns Date objects: fajr, sunrise, dhuhr, asr, sunset, maghrib, isha, midnight, lastThird.
 */
export function timesFor(settings, key) {
  const loc = settings.loc;
  const a = settings.adjust || {};
  const id = [key, loc.lat, loc.lon, resolveMethod(settings), settings.asr, settings.highLat, a.fajr, a.sunrise, a.dhuhr, a.asr, a.maghrib, a.isha].join('|');
  const hit = cache.get(id);
  if (hit) return hit;
  const pt = new PrayerTimes(new Coordinates(loc.lat, loc.lon), parseDay(key), paramsFor(settings));
  const night = new SunnahTimes(pt);
  const out = {
    fajr: pt.fajr, sunrise: pt.sunrise, dhuhr: pt.dhuhr, asr: pt.asr, sunset: pt.sunset, maghrib: pt.maghrib, isha: pt.isha,
    midnight: night.middleOfTheNight, lastThird: night.lastThirdOfTheNight,
  };
  if (cache.size > 400) cache.clear();
  cache.set(id, out);
  return out;
}

export const isValidTime = (d) => d instanceof Date && !Number.isNaN(d.getTime());

/** Where `now` falls in its day: the prayer whose time has come most recently, and the next one. */
export function dayStatus(settings, now = new Date()) {
  const key = dayKey(now);
  const times = timesFor(settings, key);
  let current = null;
  let next = null;
  for (const p of PRAYERS) {
    if (!isValidTime(times[p])) continue;
    if (times[p].getTime() <= now.getTime()) current = p;
    else if (!next) next = { prayer: p, at: times[p], key };
  }
  if (!next) {
    const tomorrow = addDays(key, 1);
    next = { prayer: 'fajr', at: timesFor(settings, tomorrow).fajr, key: tomorrow };
  }
  return { key, times, current, next };
}

/** Direction of the Kaaba from a position, in degrees clockwise from true north. */
export function qiblaBearing(lat, lon) {
  return Qibla(new Coordinates(lat, lon));
}

export const KAABA = { lat: 21.4225, lon: 39.8262 };
