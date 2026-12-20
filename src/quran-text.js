// Holds the Quran text once it has been read from its file. The file ships beside the app
// (quran/quran-uthmani.txt), exactly as the Tanzil Project publishes it, and is read on first use.
import { parseTanzil } from './lib/quran.js';

let loaded = null;
let loading = null;
let failure = '';

export const quranText = {
  get ready() {
    return !!loaded;
  },
  /** '' while fine; 'missing' when the file is not in this build; 'bad' when it is incomplete. */
  get failure() {
    return failure;
  },
  get ayahs() {
    return loaded ? loaded.ayahs : null;
  },
  /** The publisher's notice that comes with the file. */
  get notice() {
    return loaded ? loaded.notice : '';
  },
  /** True for the made-up text used only to check the page layout. It is never shipped. */
  get standIn() {
    return !!loaded && /STAND-IN/.test(loaded.notice);
  },
};

export function loadQuran() {
  if (loaded) return Promise.resolve(loaded);
  if (!loading) {
    loading = fetch(new URL('quran/quran-uthmani.txt', document.baseURI))
      .then((r) => {
        if (!r.ok) throw new Error('missing');
        return r.text();
      })
      .then((file) => {
        const read = parseTanzil(file);
        if (!read.ok) throw new Error('bad');
        loaded = read;
        failure = '';
        return read;
      })
      .catch((e) => {
        failure = e && e.message === 'bad' ? 'bad' : 'missing';
        loading = null;
        throw e;
      });
  }
  return loading;
}

/** Test helper: put a parsed text in place, or clear it. */
export function _setQuranText(read) {
  loaded = read || null;
  loading = null;
  failure = '';
}
