// Languages. English is the source; a missing French or Arabic line falls back to English.
import en from './en.js';
import fr from './fr.js';
import ar from './ar.js';

const DICTS = { en, fr, ar };

/** Offered at first start, each under its own name. */
export const LANGS = [
  { id: 'ar', name: 'العربية', dir: 'rtl' },
  { id: 'fr', name: 'Français', dir: 'ltr' },
  { id: 'en', name: 'English', dir: 'ltr' },
];

let current = 'en';
let rules = new Intl.PluralRules('en');
const MAGHREB_ZONES = new Set(['Africa/Casablanca', 'Africa/El_Aaiun', 'Africa/Algiers', 'Africa/Tunis']);

export function setLang(id) {
  current = DICTS[id] ? id : 'en';
  rules = new Intl.PluralRules(current);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = current;
    document.documentElement.dir = dir();
  }
}

export const lang = () => current;
export const dir = () => (current === 'ar' ? 'rtl' : 'ltr');

/** Locale for dates. Arabic uses Moroccan month names in the Maghreb, and Latin digits everywhere. */
export function locale() {
  if (current === 'fr') return 'fr-FR';
  if (current === 'ar') {
    let tz = '';
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {}
    return MAGHREB_ZONES.has(tz) ? 'ar-MA-u-nu-latn' : 'ar-u-nu-latn';
  }
  return 'en-GB';
}

function fill(text, vars) {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
}

/** Text for a key in the current language, with {name} placeholders filled from `vars`. */
export function t(key, vars) {
  const d = DICTS[current];
  const text = d[key] !== undefined ? d[key] : en[key];
  return text === undefined ? key : fill(text, vars);
}

/** Like t(), for a count: looks for "key.one", "key.two", "key.few", "key.many", then "key.other". */
export function tn(key, n, vars) {
  const d = DICTS[current];
  const form = `${key}.${rules.select(n)}`;
  const other = `${key}.other`;
  const text = d[form] !== undefined ? d[form] : d[other] !== undefined ? d[other] : en[form] !== undefined ? en[form] : en[other];
  return text === undefined ? key : fill(text, { n, ...vars });
}

/** The language to pre-select at first start, from the phone's own languages. */
export function guessLang() {
  const list = typeof navigator !== 'undefined' ? navigator.languages || [navigator.language || ''] : [];
  for (const l of list) {
    const base = String(l).slice(0, 2).toLowerCase();
    if (DICTS[base]) return base;
  }
  return 'en';
}

export const hasKey = (key, id = 'en') => DICTS[id] && DICTS[id][key] !== undefined;
export const dictionaries = DICTS;
