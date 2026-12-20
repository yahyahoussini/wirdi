// Holds the Quran text once it has been read. The text is the file of the Tanzil Project, exactly
// as published. A build that ships it (quran/quran-uthmani.txt beside the app) reads its own file;
// a build without it reads the copy the app took from the Wirdi server and keeps on the device.
import { BUILD } from './build-info.js';
import { parseTanzil } from './lib/quran.js';
import { content } from './content/remote.js';

let loaded = null;
let loading = null;
let failure = '';
let stamp = 0;

/**
 * True when the reader can open: the build has the text, or a checked text is kept on the device.
 * The Quran tab, the mushaf link on Today and the Insights row on More all follow this.
 */
export function hasQuran() {
  return BUILD.hasQuran || !!content.quran();
}

export const quranText = {
  get ready() {
    return !!loaded;
  },
  /** '' while fine; 'missing' when there is no text to read; 'bad' when it is incomplete. */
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
  /** Goes up each time the kept text changes, so an open screen knows to read it again. */
  get stamp() {
    return stamp;
  },
};

// A text arrived, or a newer one replaced the kept one: what was read before is no longer the text.
content.watch((what) => {
  if (BUILD.hasQuran || (what !== 'quran' && what !== 'quran-arrived')) return;
  loaded = null;
  loading = null;
  failure = '';
  stamp += 1;
});

function readFile() {
  if (BUILD.hasQuran) {
    return fetch(new URL('quran/quran-uthmani.txt', document.baseURI)).then((r) => {
      if (!r.ok) throw new Error('missing');
      return r.text();
    });
  }
  return content.quranFile().then((file) => {
    if (file === null) throw new Error('missing');
    return file;
  });
}

export function loadQuran() {
  if (loaded) return Promise.resolve(loaded);
  if (!loading) {
    const mine = readFile()
      .then((file) => {
        const read = parseTanzil(file);
        if (!read.ok) throw new Error('bad');
        // A newer text may have arrived while this one was being read: then this result is dropped.
        if (loading === mine) {
          loaded = read;
          failure = '';
        }
        return read;
      })
      .catch((e) => {
        const bad = !!e && e.message === 'bad';
        if (loading === mine) {
          failure = bad ? 'bad' : 'missing';
          loading = null;
          // A kept copy that no longer passes the check is of no use: the app asks the server again.
          if (bad && !BUILD.hasQuran) content.forgetQuran();
        }
        throw e;
      });
    loading = mine;
  }
  return loading;
}

/** Test helper: put a parsed text in place, or clear it. */
export function _setQuranText(read) {
  loaded = read || null;
  loading = null;
  failure = '';
}
