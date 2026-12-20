// The adhkar carried over from Wirdi 1.0: Arabic text from Hisn al-Muslim with its references,
// plain-language meanings in English, and overlays for French and Arabic.
import base from './adhkar.json';
import fr from './adhkar.fr.json';
import ar from './adhkar.ar.json';
import { lang } from '../i18n/index.js';

const OVERLAYS = { fr, ar };
const TEXT_FIELDS = ['title', 'meaning', 'virtue', 'note', 'grade', 'ref'];
const built = new Map();

function localise(entry, over, id) {
  const out = { ...entry };
  if (over) for (const f of TEXT_FIELDS) if (over[f]) out[f] = over[f];
  // In Arabic the dhikr is its own text: an English meaning under it would only be noise.
  if (id === 'ar') out.meaning = '';
  return out;
}

function build(id) {
  const over = OVERLAYS[id] || { sections: {}, items: {}, tasbih: {} };
  const sections = base.sections.map((s) => {
    const so = over.sections[s.id] || {};
    return {
      ...s,
      title: id === 'ar' ? s.titleAr : so.title || s.title,
      when: so.when || s.when,
      items: s.items.map((it) => localise(it, over.items[it.id], id)),
    };
  });
  const tasbih = base.tasbih.map((p) => localise(p, over.tasbih[p.key], id));
  return { sections, tasbih, byId: Object.fromEntries(sections.map((s) => [s.id, s])) };
}

function content() {
  const id = lang();
  let c = built.get(id);
  if (!c) {
    c = build(id);
    built.set(id, c);
  }
  return c;
}

const SHORT_SET = new Set(base.shortSet);
export const DAILY_SETS = ['wake', 'morning', 'evening', 'afterPrayer', 'sleep'];
export const NEED_SETS = ['daily', 'rizq', 'health', 'life'];
const isMorningEvening = (setId) => setId === 'morning' || setId === 'evening';

export const section = (setId) => content().byId[setId];
export const tasbihList = () => content().tasbih;

/** The adhkar of a set, honouring the short/full choice and "only after these prayers" items. */
export function itemsOf(setId, mode = 'full', prayer = null) {
  const s = content().byId[setId];
  if (!s) return [];
  let items = s.items;
  if (isMorningEvening(setId) && mode === 'short') items = items.filter((it) => SHORT_SET.has(it.key));
  if (setId === 'afterPrayer' && prayer) items = items.filter((it) => !it.only || it.only.includes(prayer));
  return items;
}

export const repeats = (item) => Math.max(1, item.count || 1);

/** Storage key of a set's progress: the after-prayer set is kept once per prayer. */
export const progressKey = (setId, prayer) => (setId === 'afterPrayer' && prayer ? `afterPrayer:${prayer}` : setId);

export function findPhrase(key, custom = []) {
  const list = content().tasbih;
  return list.find((p) => p.key === key) || custom.find((p) => p.key === key) || list[0];
}
