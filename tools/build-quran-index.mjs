// Writes src/content/quran-index.json: the structure of the mushaf (Hafs, Madani layout of 604 pages).
// It holds no Quran text: only where surahs, pages, juz and quarters begin, and the surah names.
// Source: the quran-meta package (MIT), which cross-checks the King Fahd Complex and Tanzil data.
//   node tools/build-quran-index.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { meta, SurahList, PageList, JuzList, HizbQuarterList, SajdaList, findPage } from 'quran-meta/hafs';
import { getSurahName, surahNamesEn, surahNamesFr } from 'quran-meta/i18n';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const surahs = [];
for (let n = 1; n <= meta.numSurahs; n++) {
  const [firstId, count, order, , arabic, meccan] = SurahList[n];
  const [latin, english] = getSurahName(n, surahNamesEn);
  const [, french] = getSurahName(n, surahNamesFr);
  // [first ayah id, ayah count, 1 = revealed in Mecca, order of revelation, Arabic name, name in Latin letters, English meaning, French meaning, first page]
  surahs.push([firstId, count, meccan ? 1 : 0, order, arabic, latin, english, french, findPage(n, 1)]);
}
const index = {
  source: 'quran-meta 7 (Hafs), MIT',
  ayahs: meta.numAyahs,
  surahs,
  // First ayah id of each page, juz and quarter of a hizb; position 0 is page 1.
  pages: PageList.slice(1, meta.numPages + 1),
  juz: JuzList.slice(1, meta.numJuzs + 1),
  quarters: HizbQuarterList.slice(1, meta.numRubAlHizbs + 1),
  sajda: [...SajdaList],
};
if (index.pages.length !== 604 || index.juz.length !== 30 || index.quarters.length !== 240 || surahs.length !== 114) throw new Error('unexpected structure');
const out = path.join(root, 'src/content/quran-index.json');
fs.writeFileSync(out, JSON.stringify(index));
console.log(`quran-index.json: ${surahs.length} surahs, ${index.pages.length} pages, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
