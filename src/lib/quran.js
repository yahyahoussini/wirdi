// The mushaf: its structure (surahs, pages, juz) and the reading of the text file.
// The text itself is not written anywhere in this code. It is read from the file of the Tanzil Project,
// kept exactly as published (tanzil.net, "Text (with aya numbers)": one line per ayah, "sura|aya|text").
import index from '../content/quran-index.json';

export const SURAHS = index.surahs.length;
export const PAGES = index.pages.length;
export const AYAHS = index.ayahs;
export const JUZ = index.juz.length;

/** What the app knows about a surah, without its text. */
export function surah(n) {
  const row = index.surahs[n - 1];
  if (!row) return null;
  const [firstId, count, meccan, order, arabic, latin, english, french, page] = row;
  return { n, firstId, count, meccan: !!meccan, order, arabic, latin, english, french, page };
}

/** Position of an ayah in the whole Quran, from 1 to 6236. */
export function ayahId(s, a) {
  const info = surah(s);
  if (!info || a < 1 || a > info.count) return 0;
  return info.firstId + a - 1;
}

/** The surah and ayah at a position. */
export function ayahAt(id) {
  if (id < 1 || id > AYAHS) return null;
  let lo = 0;
  let hi = index.surahs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (index.surahs[mid][0] <= id) lo = mid;
    else hi = mid - 1;
  }
  return { s: lo + 1, a: id - index.surahs[lo][0] + 1 };
}

/** Index of the last entry of a sorted list that is not after `id`, counted from 1. */
function partOf(list, id) {
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid] <= id) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

export const pageOf = (s, a) => partOf(index.pages, ayahId(s, a) || 1);
export const juzOf = (s, a) => partOf(index.juz, ayahId(s, a) || 1);
/** Quarter of a hizb, 1 to 240. Hizb = ceil(q / 4). */
export const quarterOf = (s, a) => partOf(index.quarters, ayahId(s, a) || 1);
export const isSajda = (s, a) => index.sajda.includes(ayahId(s, a));

/** First and last ayah position of a page. */
export function pageRange(page) {
  const p = Math.min(PAGES, Math.max(1, page));
  const from = index.pages[p - 1];
  const to = p < PAGES ? index.pages[p] - 1 : AYAHS;
  return { from, to };
}

/** The first ayah of each juz, as { juz, s, a, page }. */
export function juzList() {
  return index.juz.map((id, i) => {
    const at = ayahAt(id);
    return { juz: i + 1, s: at.s, a: at.a, page: partOf(index.pages, id) };
  });
}

/** The surahs that begin or continue on a page, in order. */
export function surahsOnPage(page) {
  const { from, to } = pageRange(page);
  const first = ayahAt(from).s;
  const last = ayahAt(to).s;
  const list = [];
  for (let n = first; n <= last; n++) list.push(n);
  return list;
}

// --- Reading the text file ---------------------------------------------------------------------

const MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF\u0640]/g;
/** Letters only, for comparing: no vowel signs, no small marks, one form of alef. Never shown. */
export function bare(text) {
  return String(text).replace(MARKS, '').replace(/[\u0671\u0622\u0623\u0625]/g, '\u0627').trim();
}
const BASMALA_BARE = '\u0628\u0633\u0645 \u0627\u0644\u0644\u0647 \u0627\u0644\u0631\u062D\u0645\u0646 \u0627\u0644\u0631\u062D\u064A\u0645';

/**
 * Reads the Tanzil text file. Returns { ok, text: Map-like array by position, notice, problems }.
 * Nothing in the lines is changed. Lines that start with # are the publisher's notice and are kept apart.
 */
export function parseTanzil(file) {
  const ayahs = new Array(AYAHS + 1).fill('');
  const problems = [];
  const notice = [];
  let seen = 0;
  for (const raw of String(file || '').split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) continue;
    if (line.startsWith('#')) {
      notice.push(line);
      continue;
    }
    const first = line.indexOf('|');
    const second = line.indexOf('|', first + 1);
    if (first < 1 || second < 0) {
      if (problems.length < 5) problems.push(`a line is not in the "sura|aya|text" form: ${line.slice(0, 24)}`);
      continue;
    }
    const s = Number(line.slice(0, first));
    const a = Number(line.slice(first + 1, second));
    const id = ayahId(s, a);
    if (!id) {
      if (problems.length < 5) problems.push(`unknown ayah ${line.slice(0, second)}`);
      continue;
    }
    if (ayahs[id]) {
      if (problems.length < 5) problems.push(`ayah ${s}:${a} appears twice`);
      continue;
    }
    ayahs[id] = line.slice(second + 1);
    seen += 1;
  }
  if (seen !== AYAHS) problems.push(`${seen} ayahs found, ${AYAHS} expected`);
  return { ok: problems.length === 0, ayahs, notice: notice.join('\n'), problems };
}

/**
 * In the text file the basmala that opens a surah is written at the start of its first ayah
 * (not for surah 1, where it is the first ayah, nor for surah 9, which has none).
 * For the page it is set on its own line, as in a printed mushaf. Both parts are returned as they
 * are in the file; nothing is dropped or rewritten.
 */
export function splitBasmala(s, a, text) {
  if (a !== 1 || s === 1 || s === 9) return { basmala: '', rest: text };
  const words = text.split(' ');
  if (words.length <= 4 || bare(words.slice(0, 4).join(' ')) !== BASMALA_BARE) return { basmala: '', rest: text };
  return { basmala: words.slice(0, 4).join(' '), rest: words.slice(4).join(' ') };
}

/** Western digits to the Arabic-Indic digits used for ayah numbers in a mushaf. */
export function arabicDigits(n) {
  return String(n).replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)));
}

/**
 * What a page holds, ready to lay out: a list of
 *   { kind: 'surah', s }                      a surah begins here
 *   { kind: 'basmala', text }                 its opening basmala
 *   { kind: 'ayah', s, a, id, text, sajda }   one ayah
 */
export function pageParts(page, ayahs) {
  const { from, to } = pageRange(page);
  const parts = [];
  for (let id = from; id <= to; id++) {
    const { s, a } = ayahAt(id);
    const { basmala, rest } = splitBasmala(s, a, ayahs[id] || '');
    if (a === 1) {
      parts.push({ kind: 'surah', s });
      if (basmala) parts.push({ kind: 'basmala', text: basmala });
    }
    parts.push({ kind: 'ayah', s, a, id, text: rest, sajda: index.sajda.includes(id) });
  }
  return parts;
}
