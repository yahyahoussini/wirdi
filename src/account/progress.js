// The numbers an account shares with the Wirdi team when the person agreed: one line per day and
// the streak. They are read from what the app already keeps; nothing new is tracked for this.
import { day } from '../state.js';
import { PRAYERS } from '../lib/prayer.js';
import { dayKey, lastDays } from '../lib/dates.js';
import { prayed, streak, allFivePrayed } from '../lib/summary.js';

/** How many days are sent each time. A day changed later (an earlier day filled in) is corrected by the next send. */
export const SHARED_DAYS = 14;
// The server refuses larger numbers, so a very busy day is sent as its ceiling.
const MOST = { pages: 60, adhkar: 12, tasbih: 100000, streak: 100000 };
const upTo = (n, most) => Math.min(most, Math.max(0, Math.round(n) || 0));

/** One day as the server takes it. */
export function daySummary(key) {
  const d = day(key);
  return {
    day: key,
    // Of the five prayers: how many were logged as prayed, and how many of those on time.
    prayers: PRAYERS.filter((p) => prayed(d.p[p])).length,
    onTime: PRAYERS.filter((p) => d.p[p] === 'on').length,
    pages: upTo(d.q.length, MOST.pages),
    adhkar: upTo(Object.values(d.a).filter((set) => set && set.done).length, MOST.adhkar),
    tasbih: upTo(Object.values(d.t).reduce((sum, n) => sum + (Number(n) || 0), 0), MOST.tasbih),
  };
}

/** The body of PUT /api/v1/progress: the last 14 days, oldest first, and the days in a row with all five prayers. */
export function progressSummary(today = dayKey()) {
  return {
    streak: upTo(streak(allFivePrayed, today), MOST.streak),
    days: lastDays(today, SHARED_DAYS).map(daySummary),
  };
}
