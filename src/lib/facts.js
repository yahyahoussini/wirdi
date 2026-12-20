// The fact of the day: one of the short texts about the religion that the Wirdi team publishes,
// each with its source. The same day gives the same fact, so the card on Today and the reminder
// agree, and the next day brings another (the same method as the dhikr of the day, in daily.js).

/** The languages a fact can be written in, in the order tried when the person's own is missing. */
export const FACT_LANGS = ['en', 'fr', 'ar'];

/** The fact for a day key such as "2026-12-20", or null when there are none. */
export function factOfDay(key, facts) {
  if (!Array.isArray(facts) || !facts.length) return null;
  const [y, m, d] = key.split('-').map(Number);
  const n = Math.round(Date.UTC(y, m - 1, d) / 86400000);
  return facts[((n % facts.length) + facts.length) % facts.length];
}

/**
 * The words to show for a fact: in the person's language when the fact has it, else the first of
 * English, French, Arabic that it has. `lang` and `dir` go on the element that holds the text,
 * so an Arabic fact on an English screen still reads right to left.
 */
export function factText(fact, wanted) {
  const has = (id) => !!fact && typeof fact[id] === 'string' && fact[id].trim() !== '';
  const id = [wanted, ...FACT_LANGS].find((l) => FACT_LANGS.includes(l) && has(l));
  return id ? { text: fact[id], lang: id, dir: id === 'ar' ? 'rtl' : 'ltr' } : null;
}
