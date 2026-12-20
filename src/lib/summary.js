// What a day contains, and the figures the Today and Insights screens show.
import { getState, day } from '../state.js';
import { PRAYERS } from './prayer.js';
import { addDays, dayKey } from './dates.js';
import { t } from '../i18n/index.js';

/** Extra prayers a person can choose to count in their day. */
export const EXTRAS = ['duha', 'rawatib', 'witr', 'tahajjud'];

export const prayed = (status) => status === 'on' || status === 'late';

/** The tiles of the star for one day, in the order of the day. */
export function tiles(key) {
  const s = getState().settings;
  const d = day(key);
  const prayer = (id) => ({ id, kind: 'prayer', name: t(`prayer.${id}`), done: prayed(d.p[id]), missed: d.p[id] === 'missed' });
  const set = (id) => ({ id, kind: 'wird', name: t(`set.${id}`), done: !!(d.a[id] && d.a[id].done) });
  const extra = (id) => ({ id, kind: 'extra', name: t(`extra.${id}`), done: !!d.x[id] });
  const out = [prayer('fajr'), set('morning')];
  if (s.track.duha) out.push(extra('duha'));
  if (s.track.rawatib) out.push(extra('rawatib'));
  out.push(prayer('dhuhr'), prayer('asr'), set('evening'), prayer('maghrib'));
  out.push({ id: 'quran', kind: 'wird', name: t('item.quranPage'), done: d.q.length > 0 });
  out.push(prayer('isha'));
  if (s.track.witr) out.push(extra('witr'));
  out.push({ id: 'istighfar', kind: 'wird', name: t('item.istighfar'), done: (d.t['t-istighfar'] || 0) >= s.istighfarTarget });
  out.push(set('sleep'));
  if (s.track.tahajjud) out.push(extra('tahajjud'));
  return out;
}

export function dayScore(key) {
  const list = tiles(key);
  return { done: list.filter((x) => x.done).length, total: list.length };
}

/** Days in a row, ending today or yesterday, for which `test(dayKey)` holds. */
export function streak(test, today = dayKey()) {
  let key = test(today) ? today : addDays(today, -1);
  let n = 0;
  while (n < 3660 && test(key)) {
    n += 1;
    key = addDays(key, -1);
  }
  return n;
}

export const allFivePrayed = (key) => PRAYERS.every((p) => prayed(day(key).p[p]));
export const quranRead = (key) => day(key).q.length > 0;
export const bothAdhkar = (key) => {
  const a = day(key).a;
  return !!(a.morning && a.morning.done && a.evening && a.evening.done);
};

export function prayerTally(keys) {
  const out = { on: 0, late: 0, missed: 0, blank: 0, total: keys.length * PRAYERS.length };
  for (const key of keys) {
    const p = day(key).p;
    for (const id of PRAYERS) {
      if (p[id] === 'on') out.on += 1;
      else if (p[id] === 'late') out.late += 1;
      else if (p[id] === 'missed') out.missed += 1;
      else out.blank += 1;
    }
  }
  return out;
}

export function counterTotals(keys) {
  const out = {};
  for (const key of keys) {
    const totals = day(key).t;
    for (const id of Object.keys(totals)) out[id] = (out[id] || 0) + totals[id];
  }
  return out;
}

export const countDays = (keys, test) => keys.filter(test).length;
export const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);
