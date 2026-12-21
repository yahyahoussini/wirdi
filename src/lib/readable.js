// Texts that can be read inside a reminder itself, without opening the app: an adhkar set, and the
// day's Quran page. Each is cut at a whole dhikr or a whole ayah, never in the middle of one.
import { itemsOf, repeats } from '../content/index.js';
import { pageParts, surah, arabicDigits } from './quran.js';

/** Android shows at most 5,120 characters in a reminder that is opened out. This leaves room. */
export const MAX_READABLE = 4800;

/**
 * Joins whole pieces while they fit. When some are left over, the last line says how many,
 * through `more(n)`, so the reader knows the rest is in the app.
 */
export function fit(pieces, more, max = MAX_READABLE, gap = '\n\n') {
  let out = '';
  let used = 0;
  for (const piece of pieces) {
    const next = out ? `${out}${gap}${piece}` : piece;
    const tail = more(pieces.length - used - 1);
    if (next.length + (used + 1 < pieces.length ? tail.length + gap.length : 0) > max) break;
    out = next;
    used += 1;
  }
  if (used < pieces.length) out = `${out}${out ? gap : ''}${more(pieces.length - used)}`;
  return { text: out, shown: used, total: pieces.length };
}

/** The adhkar of a set as one text: each dhikr in Arabic, with how many times it is said. */
export function adhkarText(setId, mode, times, more) {
  const pieces = itemsOf(setId, mode).map((it) => (repeats(it) > 1 ? `${it.ar}\n(${times(repeats(it))})` : it.ar));
  return fit(pieces, more);
}

/**
 * One mushaf page as text: the surah titles, the basmala and the ayahs with their numbers, exactly
 * as the reader shows them. The ayah text itself is never changed (the publisher's terms).
 */
export function pageText(page, ayahs, more) {
  const pieces = [];
  let flow = [];
  const flush = () => {
    if (flow.length) pieces.push(...flow);
    flow = [];
  };
  for (const part of pageParts(page, ayahs)) {
    if (part.kind === 'surah') {
      flush();
      pieces.push(`سورة ${surah(part.s).arabic}`);
    } else if (part.kind === 'basmala') pieces.push(part.text);
    else flow.push(`${part.text} \u06DD${arabicDigits(part.a)}`);
  }
  flush();
  // Ayahs that follow each other run on in one paragraph, as in the mushaf; titles stand alone.
  const joined = [];
  for (const p of pieces) {
    const isAyah = /\u06DD[\u0660-\u0669]+$/.test(p);
    const last = joined[joined.length - 1];
    if (isAyah && last && last.ayah) last.parts.push(p);
    else joined.push({ ayah: isAyah, parts: [p] });
  }
  // Cut at a whole ayah: a paragraph is broken into its ayahs only if it does not fit whole.
  const flat = [];
  for (const block of joined) flat.push(...block.parts.map((p, i) => ({ p, gap: i === 0 ? '\n\n' : ' ' })));
  let out = '';
  let shown = 0;
  for (const { p, gap } of flat) {
    const next = out ? `${out}${gap}${p}` : p;
    if (next.length + 60 > MAX_READABLE) break;
    out = next;
    shown += 1;
  }
  const left = flat.filter(({ p }) => /\u06DD[\u0660-\u0669]+$/.test(p)).length - flat.slice(0, shown).filter(({ p }) => /\u06DD[\u0660-\u0669]+$/.test(p)).length;
  if (left > 0) out = `${out}\n\n${more(left)}`;
  return { text: out, cut: left > 0 };
}

/** The page after `page` in a 604-page mushaf, going round to page 1 after the last. */
export const nextPage = (page, pages = 604) => (page >= pages ? 1 : page + 1);
