// What the owner of Wirdi puts on the server for every phone: the Quran text and the daily facts.
// About once a day the app asks the server what it has, takes what is new and keeps it on the
// device. The same answer says what the server offers at the moment (new accounts, shared progress).
// These requests carry no sign-in and nothing about the person, with or without an account.
// Every failure is silent: the app goes on with what it has and asks again later.
import { BUILD } from '../build-info.js';
import { createApi } from '../account/api.js';
import { parseTanzil } from '../lib/quran.js';
import { makeKeep } from './device.js';

/** After an answer the server is left alone this long. */
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/** After a try that failed, an opening of the app tries again once this long has passed. */
export const RETRY_AFTER_MS = 60 * 60 * 1000;

// The time of the last answer and what the server offers are small and wanted at once, so they
// sit in the browser's simple storage, under their own key: a backup never carries them.
const META_KEY = 'wirdi-content';
// The server takes a text file of 4 MB at most. Anything far beyond that is not that file.
const MOST_QURAN_BYTES = 8 * 1024 * 1024;
// The server's own limits are 700 characters a text, 300 a source and 2,000 facts.
const MOST_TEXT = 2000;
const MOST_SOURCE = 600;
const MOST_FACTS = 2000;

function browserStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

// The server answers the app's own addresses only, so a page opened from a file would get no
// answer, and the browser would note each try as an error. Such a page does not ask.
function openedFromFile() {
  try {
    return typeof window !== 'undefined' && !!window.location && window.location.protocol === 'file:';
  } catch {
    return false;
  }
}

const words = (value, most) => (typeof value === 'string' && value.trim() !== '' && value.length <= most ? value : '');

/**
 * The facts as the app keeps them: { id, ar, fr, en, source }, plain text only. A fact with no
 * text or no source is left out; the server takes none like that either.
 */
export function cleanFacts(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue;
    const fact = { id: String(raw.id === undefined || raw.id === null ? '' : raw.id), ar: words(raw.ar, MOST_TEXT), fr: words(raw.fr, MOST_TEXT), en: words(raw.en, MOST_TEXT), source: words(raw.source, MOST_SOURCE).trim() };
    if (fact.source && (fact.ar || fact.fr || fact.en)) out.push(fact);
    if (out.length >= MOST_FACTS) break;
  }
  return out;
}

const positive = (n) => (Number.isFinite(n) && n > 0 ? n : 0);

/** SHA-256 of some bytes, as hex. '' where the browser cannot work it out (a page not served over https). */
async function sha256Hex(bytes) {
  try {
    const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}
const yesNo = (value) => (typeof value === 'boolean' ? value : null);

/**
 * `api`, `now`, `keep` (the device store) and `storage` can be replaced (the tests do).
 * `mayCall` says whether this build and this page may call the server at all; `ownQuran` whether
 * the build ships its own text file.
 */
export function makeContent({
  api = createApi(),
  now = () => Date.now(),
  keep: givenKeep = null,
  storage = browserStorage,
  mayCall = () => BUILD.hasNetwork && !openedFromFile(),
  ownQuran = () => BUILD.hasQuran,
} = {}) {
  const listeners = new Set();
  let keep = givenKeep || makeKeep();
  // undefined = not read yet.
  let meta;
  // Details of the checked text on the device, { version, sha256, size }, or null when there is none.
  let quran = null;
  let facts = { version: 0, list: [] };
  let loading = null;
  let running = null;

  function emit(what) {
    for (const fn of [...listeners]) {
      try {
        fn(what);
      } catch {}
    }
  }

  function readMeta() {
    if (meta === undefined) {
      meta = { askedAt: 0, failedAt: 0, signup: null, sharing: null };
      try {
        const store = storage();
        const saved = store ? JSON.parse(store.getItem(META_KEY) || 'null') : null;
        if (saved && typeof saved === 'object') meta = { askedAt: positive(saved.askedAt), failedAt: positive(saved.failedAt), signup: yesNo(saved.signup), sharing: yesNo(saved.sharing) };
      } catch {}
    }
    return meta;
  }

  function patchMeta(fields) {
    meta = { ...readMeta(), ...fields };
    try {
      const store = storage();
      if (store) store.setItem(META_KEY, JSON.stringify(meta));
    } catch {}
  }

  /**
   * What the server offers. Until it has said so, new accounts count as open (the server says no
   * in plain words when they are not) and sharing as not offered: nobody is asked to agree to
   * something the server may not take.
   */
  function offers() {
    const m = readMeta();
    return { signup: m.signup !== false, sharing: m.sharing === true };
  }

  /** Reads what the device keeps from earlier runs. Asked for once; later calls wait for the same reading. */
  function load() {
    // A build or a page that never calls the server has never kept anything: the device is left alone.
    if (!mayCall()) return Promise.resolve();
    if (!loading) {
      loading = keep.read(['quran-info', 'facts']).then((got) => {
        const info = got['quran-info'];
        if (!quran && info && Number.isInteger(info.version)) {
          quran = { version: info.version, sha256: typeof info.sha256 === 'string' ? info.sha256 : '', size: positive(info.size) };
          emit('quran');
        }
        const kept = got.facts;
        if (!facts.version && kept && Number.isInteger(kept.version) && Array.isArray(kept.list)) {
          facts = { version: kept.version, list: cleanFacts(kept.list) };
          emit('facts');
        }
      }).catch(() => {});
    }
    return loading;
  }

  /**
   * Downloads the Quran file and keeps it only when it passes the reader's own check: every ayah
   * there, once. The bytes are kept exactly as the server sent them and are never rewritten.
   */
  async function takeQuran(said) {
    let bytes;
    let file;
    try {
      bytes = await api.quranFile();
      if (!bytes || !bytes.byteLength || bytes.byteLength > MOST_QURAN_BYTES) return false;
      file = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return false;
    }
    if (!parseTanzil(file).ok) return false;
    // The server says which bytes it holds. Other bytes, complete as they may be, are not that file
    // (a copy from before the owner's last upload, say), and would be kept under the wrong number.
    const told = typeof said.sha256 === 'string' && /^[0-9a-f]{64}$/.test(said.sha256) ? said.sha256 : '';
    const seen = told ? await sha256Hex(bytes) : '';
    if (told && seen && seen !== told) return false;
    const info = { version: said.version, sha256: told, size: bytes.byteLength };
    await keep.write({ quran: { ...info, bytes }, 'quran-info': info });
    const first = !quran;
    quran = info;
    emit(first ? 'quran-arrived' : 'quran');
    return true;
  }

  async function takeFacts() {
    let answer;
    try {
      answer = await api.facts();
    } catch {
      return false;
    }
    if (!answer || !Number.isInteger(answer.version) || !Array.isArray(answer.facts)) return false;
    // The version that came with the list is the one this list belongs to.
    const next = { version: answer.version, list: cleanFacts(answer.facts) };
    await keep.write({ facts: next });
    facts = next;
    emit('facts');
    return true;
  }

  /** One round with the server. Resolves true when everything it has is now on the device. */
  async function ask() {
    await load();
    const said = await api.content();
    if (!said || typeof said !== 'object') return false;
    const signup = yesNo(said.signup);
    const sharing = yesNo(said.sharing);
    // An answer with none of the parts the server promises is not the server's.
    if (signup === null && sharing === null && !('quran' in said) && !('facts' in said)) return false;
    const before = offers();
    const known = readMeta();
    patchMeta({ signup: signup === null ? known.signup : signup, sharing: sharing === null ? known.sharing : sharing });
    const after = offers();
    if (before.signup !== after.signup || before.sharing !== after.sharing) emit('offers');

    let ok = true;
    const text = said.quran;
    // A build with its own file shows that one, so it takes none from the server.
    const wanted = !ownQuran() && text && Number.isInteger(text.version) && text.version > 0 && (!quran || text.version > quran.version);
    if (wanted) ok = (await takeQuran(text)) && ok;
    const listed = said.facts;
    if (listed && Number.isInteger(listed.version) && listed.version !== facts.version) ok = (await takeFacts()) && ok;
    return ok;
  }

  return {
    load,
    offers,

    /**
     * Asks the server what it has, when it is time: at most once every 24 hours, and after a try
     * that failed not before an hour has passed. `force` asks now (the Account page does, to show
     * what the server offers). Never rejects. Resolves 'off', 'too-soon', 'ok' or 'failed'.
     */
    check({ force = false } = {}) {
      if (!mayCall()) return Promise.resolve('off');
      // Opening and coming to the front can fall together: both get the answer of the one request.
      if (running) return running;
      const t = now();
      const m = readMeta();
      // A clock set back must not hold the next check off for ever.
      const within = (since, span) => since > 0 && t >= since && t - since < span;
      if (!force && (within(m.askedAt, CHECK_EVERY_MS) || within(m.failedAt, RETRY_AFTER_MS))) return Promise.resolve('too-soon');
      // Noted at once as a try without an answer yet: an app closed half-way waits its hour too.
      patchMeta({ failedAt: t });
      running = ask()
        .then((ok) => {
          if (ok) patchMeta({ askedAt: t, failedAt: 0 });
          return ok ? 'ok' : 'failed';
        }, () => 'failed')
        .then((result) => {
          running = null;
          return result;
        });
      return running;
    },

    /** The published facts on the device, oldest first. Never change what this returns. */
    facts: () => facts.list,

    /** Details of the checked Quran text on the device, or null when there is none. */
    quran: () => quran,

    /** The kept file as text, for the reader, or null when it is not there or cannot be read. */
    async quranFile() {
      const kept = (await keep.read(['quran'])).quran;
      if (!kept || !kept.bytes) return null;
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(kept.bytes);
      } catch {
        return null;
      }
    },

    /** The kept text turned out unusable: it is dropped, and the next opening asks the server again. */
    async forgetQuran() {
      if (!quran) return;
      quran = null;
      patchMeta({ askedAt: 0 });
      emit('quran');
      await keep.remove(['quran', 'quran-info']);
    },

    /**
     * `fn(what)` runs when something changed: 'quran-arrived' (the reader is now there), 'quran',
     * 'facts' or 'offers'. Returns a function that stops it.
     */
    watch(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /** Test helper: as after a restart of the app. Nothing stays in memory; the device is read anew. */
    _restart() {
      meta = undefined;
      quran = null;
      facts = { version: 0, list: [] };
      loading = null;
      running = null;
      keep = givenKeep || makeKeep();
    },

    /** Test helper: puts the server's offers, the facts or a kept text's details in place, without a server. */
    _set({ offers: said, facts: list, quran: info } = {}) {
      if (said) patchMeta({ signup: yesNo(said.signup), sharing: yesNo(said.sharing) });
      if (list) facts = { version: facts.version + 1, list: cleanFacts(list) };
      if (info !== undefined) quran = info;
      emit(said ? 'offers' : list ? 'facts' : 'quran');
    },
  };
}

/** The content as the screens use it. */
export const content = makeContent();
