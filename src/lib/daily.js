// The dhikr of the day: one supplication a day from the themes the person chose
// (provision, hardship, health). The same day gives the same dhikr, so the reminder
// and the card on Today always agree, and the next day brings another.
import { itemsOf, section } from '../content/index.js';

export const THEMES = ['rizq', 'life', 'health'];

/** The themes switched on in the reminder settings. With none chosen, all are used. */
export function themesOf(remind = {}) {
  const on = THEMES.filter((id) => remind[`daily_${id}`] !== false);
  return on.length ? on : THEMES;
}

/** Every dhikr of the chosen themes, themes taking turns so two days in a row rarely share one. */
export function dailyPool(themes = THEMES) {
  const lists = THEMES.filter((id) => themes.includes(id)).map((id) => itemsOf(id).map((item) => ({ theme: id, item })));
  const pool = [];
  for (let i = 0; lists.some((l) => i < l.length); i += 1) {
    for (const l of lists) if (i < l.length) pool.push(l[i]);
  }
  return pool;
}

/** `{ theme, item, title }` for a day key such as "2026-12-20", or null when there is nothing to show. */
export function dhikrOfDay(key, themes = THEMES) {
  const pool = dailyPool(themes);
  if (!pool.length) return null;
  const [y, m, d] = key.split('-').map(Number);
  const n = Math.round(Date.UTC(y, m - 1, d) / 86400000);
  const pick = pool[((n % pool.length) + pool.length) % pool.length];
  return { ...pick, title: section(pick.theme).title };
}
