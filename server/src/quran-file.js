// The check of an uploaded Quran text file. It only reads: the bytes are never changed here, because
// the Tanzil Project's terms allow exact copies only. A file that passes is stored as it came.
// The messages name a line number and the numbers that were expected, never the text of a line.
import { isUtf8 } from 'node:buffer';
import { AYAH_COUNTS, TOTAL_AYAHS } from './quran-counts.js';

// The Tanzil file is under 2 MB; this leaves room and still keeps junk out.
export const QURAN_FILE_LIMIT = 4 * 1024 * 1024;

const total = TOTAL_AYAHS.toLocaleString('en');
const UNCHANGED = 'Upload the file from the Tanzil Project unchanged.';

/**
 * The lines of the file, for reading only. A byte-order mark at the very start and a carriage return
 * before a line break are stepped over here (some downloads have them); in the stored bytes they stay.
 */
function linesOf(data) {
  let text = Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}

/** The file's own notice: its lines that start with "#", as they are written. */
export function noticeLines(data) {
  return linesOf(data).filter((line) => line.startsWith('#'));
}

/**
 * Null when the file is a complete "sura|aya|text" Quran file with its notice, or one plain sentence
 * that says what is wrong. Every line must be an ayah line in its place, a "#" notice line or blank.
 */
export function checkQuranFile(data) {
  if (!data.length) return 'The file is empty.';
  if (!isUtf8(data)) return `The file is not valid UTF-8 text. ${UNCHANGED}`;
  const lines = linesOf(data);
  let sura = 1;
  let aya = 1;
  let found = 0;
  let named = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const where = `Line ${(i + 1).toLocaleString('en')}`;
    if (line.startsWith('#')) {
      if (/tanzil/i.test(line)) named = true;
      continue;
    }
    if (line.trim() === '') continue;
    const match = /^(\d{1,3})\|(\d{1,3})\|(.*)$/s.exec(line);
    if (!match) return `${where} is neither a "sura|aya|text" line nor a # notice line. ${UNCHANGED}`;
    if (found === TOTAL_AYAHS) {
      return `${where} is one ayah line too many: the text ends with sura 114, aya ${AYAH_COUNTS[113]}, and has exactly ${total} ayah lines.`;
    }
    if (match[1] !== String(sura) || match[2] !== String(aya)) {
      return `${where} should be sura ${sura}, aya ${aya}, but it starts with "${match[1]}|${match[2]}|". An ayah is missing, doubled or out of order.`;
    }
    if (match[3].trim() === '') return `${where} (sura ${sura}, aya ${aya}) has no text.`;
    found++;
    if (aya === AYAH_COUNTS[sura - 1]) {
      sura++;
      aya = 1;
    } else {
      aya++;
    }
  }
  if (!found) return `The file has no "sura|aya|text" line. ${UNCHANGED}`;
  if (found < TOTAL_AYAHS) {
    return `The file ends before sura ${sura}, aya ${aya}: it has ${found.toLocaleString('en')} of the ${total} ayah lines.`;
  }
  if (!named) return `The file has no # notice line that names Tanzil. ${UNCHANGED}`;
  return null;
}
