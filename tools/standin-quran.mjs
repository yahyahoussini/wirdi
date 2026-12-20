// A made-up text in the publisher's file format, used only to check how a page of the reader is laid out.
// It is NOT the Quran: every ayah is the same two filler words repeated. The reader shows a warning
// whenever this text is loaded, and no shipped build uses it.
import index from '../src/content/quran-index.json' with { type: 'json' };

const FILLER = ['نص', 'تجريبي'];
const BASMALA_SHAPE = 'بسم الله الرحمن الرحيم';

export function standInText() {
  const lines = [];
  index.surahs.forEach(([, count], i) => {
    const s = i + 1;
    for (let a = 1; a <= count; a++) {
      // Lengths vary a little so that lines break the way real paragraphs do.
      const words = 6 + ((s * 7 + a * 13) % 17);
      const body = Array.from({ length: words }, (_, w) => FILLER[w % 2]).join(' ');
      const opening = a === 1 && s !== 1 && s !== 9 ? `${BASMALA_SHAPE} ` : '';
      lines.push(`${s}|${a}|${opening}${body}`);
    }
  });
  lines.push('', '# STAND-IN TEXT FOR LAYOUT CHECKS. THIS IS NOT THE QURAN.', '');
  return lines.join('\n');
}
