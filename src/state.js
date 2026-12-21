// Everything the app remembers, in one object saved on the phone.
// Shape of a day record: p = prayers, x = extra prayers, a = adhkar sets, t = counter totals, q = Quran pages read.
import { native } from './native.js';
import { dayKey } from './lib/dates.js';
import { PRAYERS } from './lib/prayer.js';
import { distanceKm, placeLabel, countryFromTimeZone, deviceTimeZone, biggestCityOf } from './lib/geo.js';
import { itemsOf, repeats, progressKey } from './content/index.js';
import { placeStamp } from './lib/travel.js';

export const STATE_VERSION = 2;
const MALIKI_COUNTRIES = new Set(['MA', 'DZ', 'TN', 'LY', 'MR']);
const HANAFI_COUNTRIES = new Set(['PK', 'IN', 'BD', 'AF', 'TR']);

/** A starting place before the person has chosen one: the largest listed city of the time zone's country. */
export function guessPlace() {
  const country = countryFromTimeZone(deviceTimeZone());
  const city = country && country !== 'MA' ? biggestCityOf(country) : null;
  if (!city) return { mode: 'manual', lat: 33.5731, lon: -7.5898, name: 'Casablanca', country: 'MA', at: 0 };
  return { mode: 'manual', lat: city.lat, lon: city.lon, name: city.name, country, at: 0 };
}

export function schoolForCountry(country) {
  if (MALIKI_COUNTRIES.has(country)) return 'maliki';
  if (HANAFI_COUNTRIES.has(country)) return 'hanafi';
  return '';
}

export function defaults() {
  const loc = guessPlace();
  const school = schoolForCountry(loc.country);
  return {
    v: STATE_VERSION,
    onboarded: false,
    settings: {
      lang: '',
      loc,
      home: null,
      method: 'auto',
      asr: school === 'hanafi' ? 'hanafi' : 'standard',
      highLat: 'auto',
      school,
      clock12: false,
      adjust: { fajr: 0, sunrise: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
      hijriShift: 0,
      // Light first, as asked; the first-start screen offers the switch to dark.
      theme: 'light',
      arabicScale: 1,
      showMeaning: true,
      haptics: true,
      adhkarMode: 'short',
      track: { duha: true, witr: true, rawatib: false, tahajjud: false },
      istighfarTarget: 100,
      quranPages: 604,
      remind: {
        prayers: true, morning: true, morningAfter: 20, duha: true, duhaAfter: 45, evening: true, eveningAfter: 20,
        quran: true, quranAt: '21:00', sleep: true, sleepAt: '22:30',
        // One dhikr a day from the chosen themes.
        daily: true, dailyAt: '10:00', daily_rizq: true, daily_life: true, daily_health: true,
        // The fact of the day, on the days the app has one.
        fact: true, factAt: '16:00',
      },
      travel: { on: false, since: null, shorten: true, combine: false, dismissedAt: '' },
    },
    // page and rounds follow the daily page; at is where the reader was last open; marks are bookmarks [surah, ayah, time].
    quran: { page: 1, rounds: 0, at: 1, marks: [] },
    tasbih: { current: 't-istighfar', custom: [] },
    days: {},
  };
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function merge(target, source) {
  if (!isObj(source)) return target;
  for (const k of Object.keys(source)) {
    if (isObj(target[k]) && isObj(source[k]) && k !== 'days') target[k] = merge(target[k], source[k]);
    else target[k] = source[k];
  }
  return target;
}

/** Brings a saved state from Wirdi 1.x (one Moroccan city, English only) up to the current shape. */
export function migrate(saved) {
  if (!isObj(saved) || !isObj(saved.settings)) return null;
  const s = saved.settings;
  if (!isObj(s.loc) && typeof s.lat === 'number' && typeof s.lon === 'number') {
    s.loc = { mode: 'manual', lat: s.lat, lon: s.lon, name: s.cityName || 'Casablanca', country: 'MA', at: 0 };
    if (saved.onboarded) {
      s.home = { lat: s.lat, lon: s.lon, name: s.loc.name };
      if (!s.lang) s.lang = 'en';
      if (!s.school) s.school = 'maliki';
    }
  }
  delete s.cityId;
  delete s.cityName;
  delete s.lat;
  delete s.lon;
  saved.v = STATE_VERSION;
  return saved;
}

function parse(text) {
  if (!text) return null;
  try {
    return migrate(JSON.parse(text));
  } catch {
    return null;
  }
}

let state = merge(defaults(), parse(native.loadState()));
const listeners = new Set();
let saveTimer = 0;
let afterChange = () => {};

export const getState = () => state;

/** Reads the saved data again. Used at start, once the phone shell has had a chance to restore it. */
export function reloadState() {
  state = merge(defaults(), parse(native.loadState()));
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** One hook that runs after every change. The app uses it to re-plan the reminders. */
export function onChange(fn) {
  afterChange = fn;
}

export function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  native.saveState(JSON.stringify(state));
}

function touch() {
  for (const fn of listeners) fn();
  if (!saveTimer) saveTimer = setTimeout(saveNow, 300);
  afterChange();
}

const EMPTY_DAY = Object.freeze({ p: {}, x: {}, a: {}, t: {}, q: [] });

/** A day's record for reading. Never change what this returns. */
export function day(key) {
  return state.days[key] || EMPTY_DAY;
}

function dayForWrite(key) {
  let d = state.days[key];
  if (!d) d = state.days[key] = { p: {}, x: {}, a: {}, t: {}, q: [] };
  return d;
}

// --- prayers and extras -------------------------------------------------------------------

/** status: 'on', 'late', 'missed', or null to clear. */
export function setPrayer(key, prayer, status) {
  const d = dayForWrite(key);
  if (status) d.p[prayer] = status;
  else delete d.p[prayer];
  touch();
}

export function toggleExtra(key, id) {
  const d = dayForWrite(key);
  if (d.x[id]) delete d.x[id];
  else d.x[id] = 1;
  touch();
}

// --- adhkar sets ---------------------------------------------------------------------------

export function setProgress(key, setId, prayer) {
  return day(key).a[progressKey(setId, prayer)] || { c: {}, done: 0 };
}

/** Counts one repetition of a dhikr. Returns true when that dhikr has reached its number. */
export function countDhikr(key, setId, prayer, item) {
  const d = dayForWrite(key);
  const id = progressKey(setId, prayer);
  const prog = d.a[id] || (d.a[id] = { c: {}, done: 0 });
  const goal = repeats(item);
  const n = Math.min(goal, (prog.c[item.key] || 0) + 1);
  prog.c[item.key] = n;
  if (!prog.done && itemsOf(setId, state.settings.adhkarMode, prayer).every((it) => (prog.c[it.key] || 0) >= repeats(it))) prog.done = Date.now();
  touch();
  return n >= goal;
}

export function uncountDhikr(key, setId, prayer, item) {
  const prog = dayForWrite(key).a[progressKey(setId, prayer)];
  if (!prog || !prog.c[item.key]) return;
  prog.c[item.key] -= 1;
  prog.done = 0;
  touch();
}

/** Marks a whole set done or not done, for filling in an earlier day. */
export function markSet(key, setId, done) {
  const d = dayForWrite(key);
  const prog = d.a[setId] || (d.a[setId] = { c: {}, done: 0 });
  prog.done = done ? Date.now() : 0;
  if (!done) prog.c = {};
  touch();
}

export function resetSet(key, setId, prayer) {
  dayForWrite(key).a[progressKey(setId, prayer)] = { c: {}, done: 0 };
  touch();
}

// --- counter -------------------------------------------------------------------------------

export function addCount(key, phraseKey, delta) {
  const d = dayForWrite(key);
  d.t[phraseKey] = Math.max(0, (d.t[phraseKey] || 0) + delta);
  if (!d.t[phraseKey]) delete d.t[phraseKey];
  touch();
}

export function clearCount(key, phraseKey) {
  delete dayForWrite(key).t[phraseKey];
  touch();
}

export function choosePhrase(phraseKey) {
  state.tasbih.current = phraseKey;
  touch();
}

export function addOwnPhrase(text, target) {
  const key = `c-${Date.now().toString(36)}`;
  state.tasbih.custom.push({ key, id: `custom:${key}`, ar: text, title: text, target, custom: true });
  state.tasbih.current = key;
  touch();
}

export function removeOwnPhrase(key) {
  state.tasbih.custom = state.tasbih.custom.filter((p) => p.key !== key);
  if (state.tasbih.current === key) state.tasbih.current = 't-istighfar';
  touch();
}

// --- Quran page ----------------------------------------------------------------------------

export function readQuranPage(key) {
  const d = dayForWrite(key);
  const pages = state.settings.quranPages;
  d.q.push(state.quran.page);
  if (state.quran.page >= pages) {
    state.quran.page = 1;
    state.quran.rounds = (state.quran.rounds || 0) + 1;
  } else state.quran.page += 1;
  touch();
}

export function undoQuranPage(key) {
  const d = dayForWrite(key);
  if (!d.q.length) return;
  const page = d.q.pop();
  if (key === dayKey()) {
    if (state.quran.page === 1 && page === state.settings.quranPages && state.quran.rounds) state.quran.rounds -= 1;
    state.quran.page = page;
  }
  touch();
}

/** For an earlier day: read or not read, without moving the bookmark. */
export function toggleQuranDay(key) {
  const d = dayForWrite(key);
  d.q = d.q.length ? [] : [0];
  touch();
}

export function setQuranPage(page) {
  const pages = state.settings.quranPages;
  state.quran.page = Math.min(pages, Math.max(1, Math.round(page) || 1));
  touch();
}

// --- the reader ----------------------------------------------------------------------------

/** Remembers the page the reader is open at. */
export function setReaderPage(page) {
  const p = Math.min(604, Math.max(1, Math.round(page) || 1));
  if (state.quran.at === p) return;
  state.quran.at = p;
  touch();
}

export const isMarked = (s, a) => (state.quran.marks || []).some((m) => m[0] === s && m[1] === a);

export function toggleMark(s, a) {
  const marks = state.quran.marks || [];
  state.quran.marks = isMarked(s, a) ? marks.filter((m) => !(m[0] === s && m[1] === a)) : [[s, a, Date.now()], ...marks].slice(0, 200);
  touch();
}

/** "I read this page" from the reader: the daily page moves to the one after it. */
export function readPageInReader(page, key) {
  state.quran.page = Math.min(state.settings.quranPages, Math.max(1, page));
  readQuranPage(key);
}

// --- settings and place ---------------------------------------------------------------------

/** set('remind.sleepAt', '22:30') */
export function setSetting(path, value) {
  const parts = path.split('.');
  let o = state.settings;
  for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
  o[parts[parts.length - 1]] = value;
  touch();
}

/** A place the person picked from the city list. */
export function setCity(city) {
  const firstChoice = !state.onboarded;
  state.settings.loc = { mode: 'manual', lat: city.lat, lon: city.lon, name: city.name, country: city.country || '', at: Date.now() };
  if (firstChoice) applyCountryDefaults(city.country || '');
  touch();
}

function applyCountryDefaults(country) {
  const school = schoolForCountry(country);
  state.settings.school = school;
  state.settings.asr = school === 'hanafi' ? 'hanafi' : 'standard';
}

/** How far the phone must have moved before the place, the times and the reminders are refreshed. */
export const MOVE_KM = 5;

/**
 * A position from the phone. Coordinates are rounded to about 100 m before they are kept.
 * Returns 'first', 'moved' or 'same'.
 */
export function applyPosition(pos) {
  const lat = Math.round(pos.lat * 1000) / 1000;
  const lon = Math.round(pos.lon * 1000) / 1000;
  const prev = state.settings.loc;
  const wasAuto = prev && prev.mode === 'auto';
  if (wasAuto && distanceKm(prev, { lat, lon }) < MOVE_KM) {
    prev.at = Date.now();
    return 'same';
  }
  const label = placeLabel(lat, lon);
  const firstChoice = !state.onboarded;
  state.settings.loc = { mode: 'auto', lat, lon, name: label.name, country: label.country, at: Date.now() };
  if (firstChoice) applyCountryDefaults(label.country);
  touch();
  return wasAuto ? 'moved' : 'first';
}

export function setHomeHere() {
  const loc = state.settings.loc;
  state.settings.home = { lat: loc.lat, lon: loc.lon, name: loc.name };
  touch();
}

export function setTravel(on, todayKey) {
  const tr = state.settings.travel;
  tr.on = !!on;
  tr.since = on ? tr.since || todayKey : null;
  touch();
}

export function dismissTravelHint() {
  state.settings.travel.dismissedAt = placeStamp(state.settings.loc);
  touch();
}

export function finishOnboarding() {
  state.onboarded = true;
  if (!state.settings.home) {
    const loc = state.settings.loc;
    state.settings.home = { lat: loc.lat, lon: loc.lon, name: loc.name };
  }
  touch();
}

// --- actions taken on a notification while the app was closed --------------------------------

/** `text` holds one JSON object per line, written by the phone when a reminder's button is pressed. */
export function applyPending(text) {
  if (!text) return;
  let changed = false;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let act;
    try {
      act = JSON.parse(line);
    } catch {
      continue;
    }
    if (!act || !/^\d{4}-\d{2}-\d{2}$/.test(act.date || '')) continue;
    const d = dayForWrite(act.date);
    if (act.type === 'prayer' && PRAYERS.includes(act.key) && !d.p[act.key]) {
      d.p[act.key] = 'on';
      changed = true;
    } else if (act.type === 'extra' && typeof act.key === 'string' && !d.x[act.key]) {
      d.x[act.key] = 1;
      changed = true;
    } else if (act.type === 'set' && ['morning', 'evening', 'sleep'].includes(act.key) && !(d.a[act.key] && d.a[act.key].done)) {
      const prog = d.a[act.key] || (d.a[act.key] = { c: {}, done: 0 });
      prog.done = Date.now();
      changed = true;
    } else if (act.type === 'quran' && !d.q.length) {
      if (act.date === dayKey()) {
        // The reminder showed a given page: that is the page that was read.
        if (Number.isInteger(act.page) && act.page >= 1 && act.page <= state.settings.quranPages) state.quran.page = act.page;
        readQuranPage(act.date);
      } else {
        d.q = [0];
        changed = true;
      }
    }
  }
  if (changed) touch();
}

// --- backup ----------------------------------------------------------------------------------

export function exportBackup() {
  return JSON.stringify({ app: 'wirdi', exported: new Date().toISOString(), state }, null, 1);
}

/** Replaces everything with the content of a backup file. Accepts backups made by Wirdi 1.x. */
export function importBackup(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    return false;
  }
  const saved = file && file.app === 'wirdi' && isObj(file.state) && isObj(file.state.settings) && isObj(file.state.days) ? migrate(file.state) : null;
  if (!saved) return false;
  state = merge(defaults(), saved);
  touch();
  saveNow();
  return true;
}

/** Test helper: start again from a given saved text. */
export function _reset(text = '') {
  state = merge(defaults(), parse(text));
  clearTimeout(saveTimer);
  saveTimer = 0;
}
