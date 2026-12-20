// Day keys and date helpers.
// A Wirdi "day" runs until 03:00, so a late Isha or night prayer still counts for the day before.
export const ROLLOVER_HOURS = 3;
const pad = (n) => String(n).padStart(2, '0');

function ymd(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Key of the Wirdi day that the instant `now` belongs to, as YYYY-MM-DD. */
export function dayKey(now = new Date()) {
  return ymd(new Date(now.getTime() - ROLLOVER_HOURS * 3600 * 1000));
}

/** Local noon of a day key. Noon keeps date arithmetic clear of daylight-saving jumps. */
export function parseDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function addDays(key, n) {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

/** The `n` day keys ending at `key`, oldest first. */
export function lastDays(key, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(addDays(key, -i));
  return out;
}

/** Whole days from day key `a` to day key `b` (b - a). */
export function daysBetween(a, b) {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86400000);
}

/** The instant of a wall-clock "HH:MM" on a Wirdi day. Times before the rollover belong to the next calendar date. */
export function atTime(key, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = parseDay(key);
  d.setHours(h, m, 0, 0);
  if (h < ROLLOVER_HOURS) d.setDate(d.getDate() + 1);
  return d;
}

/** Clock text for an instant, in the phone's time zone. Latin digits in every language. */
export function clock(date, use12 = false) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '--:--';
  const h = date.getHours();
  const m = pad(date.getMinutes());
  if (!use12) return `${pad(h)}:${m}`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

const fmtCache = new Map();
function fmt(locale, options) {
  const id = locale + JSON.stringify(options);
  let f = fmtCache.get(id);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(locale, options);
    } catch {
      f = new Intl.DateTimeFormat('en', options);
    }
    fmtCache.set(id, f);
  }
  return f;
}

/** "Sunday 20 December" in the given locale. */
export function longDate(key, locale) {
  return fmt(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(parseDay(key));
}

/** "20 Dec" in the given locale. */
export function shortDate(key, locale) {
  return fmt(locale, { day: 'numeric', month: 'short' }).format(parseDay(key));
}

/** One-letter (narrow) weekday for the bar chart. */
export function weekdayLetter(key, locale) {
  return fmt(locale, { weekday: 'narrow' }).format(parseDay(key));
}

export function yearOf(key) {
  return parseDay(key).getFullYear();
}

/**
 * Hijri date text, calculated with the Umm al-Qura calendar and shifted by `shift` days.
 * Returns '' when the platform has no Islamic calendar data.
 */
export function hijriDate(key, shift = 0, locale = 'en') {
  try {
    const d = parseDay(key);
    d.setDate(d.getDate() + shift);
    const base = locale.split('-u-')[0];
    const tag = `${base}-u-ca-islamic-umalqura-nu-latn`;
    const parts = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'long', year: 'numeric' }).formatToParts(d);
    const get = (type) => (parts.find((p) => p.type === type) || {}).value || '';
    const text = `${get('day')} ${get('month')} ${get('year')}`.trim();
    return /\d/.test(text) ? text : '';
  } catch {
    return '';
  }
}
