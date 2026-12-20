import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SURAHS, PAGES, AYAHS, JUZ, surah, ayahId, ayahAt, pageOf, juzOf, quarterOf, isSajda, pageRange, juzList, surahsOnPage, parseTanzil, splitBasmala, bare, arabicDigits, pageParts } from '../src/lib/quran.js';

// The tests never contain Quran text. A stand-in file is made in the publisher's format,
// with a marker in place of each ayah, to check that the reading and the page building are right.
const BASMALA = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ';
function standIn({ skip = null, twice = null } = {}) {
  const lines = [];
  for (let s = 1; s <= SURAHS; s++) {
    for (let a = 1; a <= surah(s).count; a++) {
      if (skip && skip[0] === s && skip[1] === a) continue;
      const opening = a === 1 && s !== 1 && s !== 9 ? `${BASMALA} ` : '';
      lines.push(`${s}|${a}|${opening}[${s}:${a}] one two three four five`);
      if (twice && twice[0] === s && twice[1] === a) lines.push(`${s}|${a}|again`);
    }
  }
  lines.push('', '# PLEASE DO NOT REMOVE OR CHANGE THIS COPYRIGHT BLOCK', '#  Stand-in notice for the tests');
  return lines.join('\n');
}

test('the structure has the known sizes of the Hafs mushaf', () => {
  assert.equal(SURAHS, 114);
  assert.equal(PAGES, 604);
  assert.equal(AYAHS, 6236);
  assert.equal(JUZ, 30);
  assert.equal(surah(1).count, 7);
  assert.equal(surah(2).count, 286);
  assert.equal(surah(114).count, 6);
  assert.equal(surah(9).page, 187);
  assert.equal(surah(115), null);
});

test('positions convert both ways for every ayah', () => {
  let id = 0;
  for (let s = 1; s <= SURAHS; s++) {
    for (let a = 1; a <= surah(s).count; a++) {
      id += 1;
      assert.equal(ayahId(s, a), id);
      assert.deepEqual(ayahAt(id), { s, a });
    }
  }
  assert.equal(id, AYAHS);
  assert.equal(ayahId(2, 287), 0);
  assert.equal(ayahAt(0), null);
  assert.equal(ayahAt(6237), null);
});

test('well-known places fall on the expected page, juz and quarter', () => {
  assert.equal(pageOf(1, 1), 1);
  assert.equal(pageOf(2, 1), 2);
  assert.equal(pageOf(2, 255), 42);
  assert.equal(pageOf(18, 1), 293);
  assert.equal(pageOf(36, 1), 440);
  assert.equal(pageOf(114, 6), 604);
  assert.equal(juzOf(2, 142), 2);
  assert.equal(juzOf(78, 1), 30);
  assert.equal(quarterOf(1, 1), 1);
  assert.equal(quarterOf(114, 6), 240);
  assert.equal(isSajda(32, 15), true);
  assert.equal(isSajda(2, 255), false);
});

test('pages cover the whole Quran once, in order', () => {
  let next = 1;
  for (let p = 1; p <= PAGES; p++) {
    const { from, to } = pageRange(p);
    assert.equal(from, next);
    assert.ok(to >= from);
    next = to + 1;
  }
  assert.equal(next, AYAHS + 1);
  assert.deepEqual(surahsOnPage(1), [1]);
  assert.deepEqual(surahsOnPage(604), [112, 113, 114]);
  assert.equal(juzList().length, 30);
  assert.deepEqual(juzList()[0], { juz: 1, s: 1, a: 1, page: 1 });
  assert.equal(juzList()[29].s, 78);
});

test('a complete file is read without a problem and nothing in a line is changed', () => {
  const read = parseTanzil(standIn());
  assert.deepEqual(read.problems, []);
  assert.equal(read.ok, true);
  assert.equal(read.ayahs[ayahId(2, 255)], '[2:255] one two three four five');
  assert.equal(read.ayahs[ayahId(2, 1)], `${BASMALA} [2:1] one two three four five`);
  assert.match(read.notice, /COPYRIGHT BLOCK/);
});

test('a file with a missing or repeated ayah is refused', () => {
  const missing = parseTanzil(standIn({ skip: [55, 13] }));
  assert.equal(missing.ok, false);
  assert.match(missing.problems.join(' '), /6235 ayahs found/);
  const repeated = parseTanzil(standIn({ twice: [3, 3] }));
  assert.equal(repeated.ok, false);
  assert.match(repeated.problems.join(' '), /3:3 appears twice/);
  assert.equal(parseTanzil('').ok, false);
  assert.equal(parseTanzil('hello\n1|1').ok, false);
});

test('the opening basmala is set apart for display, and both parts are exactly as in the file', () => {
  const text = `${BASMALA} [2:1] one two`;
  const { basmala, rest } = splitBasmala(2, 1, text);
  assert.equal(basmala, BASMALA);
  assert.equal(rest, '[2:1] one two');
  assert.equal(`${basmala} ${rest}`, text);
  // Surah 1 keeps it as its first ayah; surah 9 has none; other ayahs are untouched.
  assert.deepEqual(splitBasmala(1, 1, BASMALA), { basmala: '', rest: BASMALA });
  assert.deepEqual(splitBasmala(9, 1, 'x y z w v'), { basmala: '', rest: 'x y z w v' });
  assert.deepEqual(splitBasmala(2, 2, text), { basmala: '', rest: text });
  // A first ayah that does not begin with it is left whole.
  assert.deepEqual(splitBasmala(5, 1, 'a b c d e f'), { basmala: '', rest: 'a b c d e f' });
});

test('comparison ignores vowel signs and small marks only', () => {
  assert.equal(bare(BASMALA), 'بسم الله الرحمن الرحيم');
  assert.equal(bare('بِّسْمِ'), 'بسم');
});

test('a page is built from the file: surah titles, basmala lines and ayahs in order', () => {
  const { ayahs } = parseTanzil(standIn());
  const first = pageParts(1, ayahs);
  assert.equal(first[0].kind, 'surah');
  assert.equal(first.filter((p) => p.kind === 'ayah').length, 7);
  assert.equal(first.filter((p) => p.kind === 'basmala').length, 0);
  const last = pageParts(604, ayahs);
  assert.deepEqual(last.filter((p) => p.kind === 'surah').map((p) => p.s), [112, 113, 114]);
  assert.equal(last.filter((p) => p.kind === 'basmala').length, 3);
  assert.equal(last.filter((p) => p.kind === 'ayah').length, 4 + 5 + 6);
  assert.equal(last.find((p) => p.kind === 'ayah').text, '[112:1] one two three four five');
  // Every ayah of the Quran appears on exactly one page.
  let count = 0;
  for (let p = 1; p <= PAGES; p++) count += pageParts(p, ayahs).filter((x) => x.kind === 'ayah').length;
  assert.equal(count, AYAHS);
});

test('ayah numbers are written in Arabic-Indic digits', () => {
  assert.equal(arabicDigits(255), '٢٥٥');
  assert.equal(arabicDigits(7), '٧');
});
