// Travel mode. It informs and never decides: the person turns it on, chooses whether to shorten,
// and reads each school's position. The wording of the rules lives in the language files and is
// marked there as a draft that a qualified reviewer must check before release.
import { daysBetween } from './dates.js';
import { distanceKm } from './geo.js';

export const SCHOOLS = ['maliki', 'hanafi', 'shafii', 'hanbali'];

/** Rak'at of each obligatory prayer for a resident, and when shortened on a journey. */
export const RAKAT = {
  fajr: { full: 2, short: 2 },
  dhuhr: { full: 4, short: 2 },
  asr: { full: 4, short: 2 },
  maghrib: { full: 3, short: 3 },
  isha: { full: 4, short: 2 },
};

/**
 * The distance at which the app may *suggest* opening travel mode. It is a prompt, not a ruling:
 * it sits just under the lowest distance the research found cited for shortening (about 77 km).
 */
export const SUGGEST_KM = 75;

/** Days of intended stay after which each school treats the traveller as a resident (research summary, to be reviewed). */
export const STAY_LIMIT_DAYS = { hanafi: 15, maliki: 4, shafii: 4, hanbali: 4 };

export function travelInfo(settings, todayKey) {
  const tr = settings.travel || {};
  const home = settings.home || null;
  const loc = settings.loc || null;
  const km = home && loc ? distanceKm(home, loc) : 0;
  const days = tr.on && tr.since ? Math.max(0, daysBetween(tr.since, todayKey)) + 1 : 0;
  return {
    on: !!tr.on,
    shorten: tr.on ? tr.shorten !== false : false,
    since: tr.since || null,
    days,
    km,
    home,
    suggest: !tr.on && !!home && km >= SUGGEST_KM && tr.dismissedAt !== placeStamp(loc),
  };
}

/** A coarse stamp of a place (about 10 km), used to remember that a suggestion was dismissed there. */
export function placeStamp(loc) {
  return loc ? `${loc.lat.toFixed(1)},${loc.lon.toFixed(1)}` : '';
}

/** Rak'at to show for a prayer given the travel choice. */
export function rakatFor(prayer, info) {
  const r = RAKAT[prayer];
  return info.on && info.shorten ? r.short : r.full;
}
