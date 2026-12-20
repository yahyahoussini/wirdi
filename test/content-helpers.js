// Shared by the tests of what the app takes from the server: a stand-in for the content part of
// the Wirdi server (server/README.md, "Content the owner manages"), a small stand-in for the
// browser's IndexedDB, and made-up facts. Nothing here is a real religious text.
// (The name does not end in .test.js, so tools/test.mjs bundles it into the tests that import it.)
import { createHash } from 'node:crypto';

/** SHA-256 of some bytes as hex, as the server names a file. */
export const sha256 = (bytes) => createHash('sha256').update(Buffer.from(bytes)).digest('hex');

/** A localStorage made of a Map, for one stand-in phone. */
export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
    keys: () => [...map.keys()],
  };
}

/** Filler facts that say what they are. `only` keeps just some languages, to test the fallback. */
export function fillerFacts(n, only = ['en', 'fr', 'ar']) {
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    en: only.includes('en') ? `Stand-in fact ${i + 1}. This is filler for the tests, not a real text.` : '',
    fr: only.includes('fr') ? `Texte factice ${i + 1}. Du remplissage pour les tests, pas un vrai texte.` : '',
    ar: only.includes('ar') ? `نص تجريبي ${i + 1}. هذا حشو للاختبارات وليس نصاً حقيقياً.` : '',
    source: `Stand-in source ${i + 1}`,
  }));
}

/**
 * The content part of the server. `server.fetch` goes where the app expects fetch; `server.calls`
 * lists every request; `server.offline = true` makes every request fail like a dead connection;
 * `server.next(status, body)` prepares the answer to the next request.
 * `putQuran(text)` is an upload by the owner (the version goes up by one each time).
 */
export function contentServer({ signup = true, sharing = false } = {}) {
  let prepared = null;
  let uploads = 0;
  const server = {
    signup,
    sharing,
    /** { version, bytes } or null */
    quran: null,
    facts: { version: 0, list: [] },
    calls: [],
    offline: false,
    putQuran(text) {
      server.quran = { version: ++uploads, bytes: typeof text === 'string' ? new TextEncoder().encode(text) : text };
    },
    dropQuran() {
      server.quran = null;
    },
    setFacts(list) {
      server.facts = { version: server.facts.version + 1, list };
    },
    next(status, body) {
      prepared = { status, body };
    },
    /** The requests made since the last time this was asked, as "METHOD path". */
    took() {
      return server.calls.splice(0).map((c) => `${c.method} ${c.path}`);
    },
    async fetch(url, init = {}) {
      const path = new URL(url).pathname.replace(/^\/api\/v1\//, '');
      server.calls.push({ method: init.method, path, url: String(url), headers: init.headers || {}, body: init.body, credentials: init.credentials });
      if (server.offline) throw new TypeError('fetch failed');
      let out;
      if (prepared) out = prepared;
      else if (init.method !== 'GET') out = { status: 405, body: { error: 'method_not_allowed', message: 'A plain message.' } };
      else if (path === 'content') {
        out = { status: 200, body: { quran: server.quran ? { version: server.quran.version, sha256: sha256(server.quran.bytes), bytes: server.quran.bytes.byteLength } : null, facts: { version: server.facts.version, count: server.facts.list.length }, signup: server.signup, sharing: server.sharing } };
      } else if (path === 'content/facts') out = { status: 200, body: { version: server.facts.version, facts: server.facts.list } };
      else if (path === 'content/quran') out = server.quran ? { status: 200, bytes: server.quran.bytes } : { status: 404, body: { error: 'not_found', message: 'A plain message.' } };
      else out = { status: 404, body: { error: 'not_found', message: 'A plain message.' } };
      prepared = null;
      return {
        status: out.status,
        ok: out.status >= 200 && out.status < 300,
        headers: { get: () => null },
        async json() {
          if (out.body === undefined || typeof out.body === 'string') throw new SyntaxError('not JSON');
          return JSON.parse(JSON.stringify(out.body));
        },
        async arrayBuffer() {
          const bytes = out.bytes || new TextEncoder().encode(typeof out.body === 'string' ? out.body : JSON.stringify(out.body || ''));
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        },
      };
    },
  };
  return server;
}

/**
 * Just enough of IndexedDB for src/content/device.js: one database, object stores, get, put and
 * delete inside a transaction that is written only when it completes.
 * `failOpen` refuses to open (a private window); `failWrites` aborts every write (a full device).
 */
export function fakeIndexedDB({ failOpen = false, failWrites = false } = {}) {
  const databases = new Map();
  const idb = {
    failOpen,
    failWrites,
    opened: 0,
    /** What a store holds, as a Map, or null when it was never made. */
    peek(name, store) {
      const db = databases.get(name);
      return (db && db.get(store)) || null;
    },
    open(name) {
      const request = {};
      idb.opened += 1;
      queueMicrotask(() => {
        if (idb.failOpen) {
          request.error = new Error('SecurityError');
          if (request.onerror) request.onerror();
          return;
        }
        let db = databases.get(name);
        const fresh = !db;
        if (fresh) {
          db = new Map();
          databases.set(name, db);
        }
        request.result = {
          createObjectStore: (store) => void db.set(store, new Map()),
          transaction(store, mode) {
            const data = db.get(store);
            if (!data) throw new Error('NotFoundError');
            const staged = [];
            const answer = (work) => {
              const req = {};
              queueMicrotask(() => {
                req.result = work();
                if (req.onsuccess) req.onsuccess();
              });
              return req;
            };
            const tx = {
              error: null,
              objectStore: () => ({
                get: (key) => answer(() => data.get(key)),
                put(value, key) {
                  if (mode !== 'readwrite') throw new Error('ReadOnlyError');
                  staged.push(['put', key, value]);
                  return answer(() => key);
                },
                delete(key) {
                  if (mode !== 'readwrite') throw new Error('ReadOnlyError');
                  staged.push(['delete', key]);
                  return answer(() => undefined);
                },
              }),
            };
            setTimeout(() => {
              if (mode === 'readwrite' && idb.failWrites) {
                tx.error = new Error('QuotaExceededError');
                if (tx.onabort) tx.onabort();
                return;
              }
              for (const [what, key, value] of staged) {
                if (what === 'put') data.set(key, value);
                else data.delete(key);
              }
              if (tx.oncomplete) tx.oncomplete();
            }, 0);
            return tx;
          },
        };
        if (fresh && request.onupgradeneeded) request.onupgradeneeded();
        if (request.onsuccess) request.onsuccess();
      });
      return request;
    },
  };
  return idb;
}
