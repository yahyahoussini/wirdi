// Days as YYYY-MM-DD in UTC. The server keeps nothing finer than a day about when a person used the app,
// so every "when" about a person goes through here.
const DAY_MS = 86400000;

export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
export const dayToMs = (day) => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day, n) => dayOf(dayToMs(day) + n * DAY_MS);
export const daysBetween = (from, to) => Math.round((dayToMs(to) - dayToMs(from)) / DAY_MS);

/** True for a real calendar day written as YYYY-MM-DD (so not 2026-02-31). */
export function isDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = dayToMs(value);
  return !Number.isNaN(ms) && dayOf(ms) === value;
}

/** The `n` days that end with `today`, oldest first. */
export function lastDays(today, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(addDays(today, -i));
  return out;
}
