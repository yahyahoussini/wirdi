// Where the app keeps what it took from the Wirdi server: the Quran text and the daily facts.
// They sit in IndexedDB, apart from the person's own data: a backup never carries them, and the
// text (over a megabyte) would not fit beside that data in the browser's small storage.
// Where IndexedDB is missing or refuses (an old browser, some private windows), things are kept
// in memory for this run only. Nothing here ever throws.
const DB_NAME = 'wirdi-content';
const STORE = 'kept';
// Some browsers never answer when storage is blocked. After this long the app goes on without it.
const OPEN_WAIT_MS = 3000;

/** `indexedDB` can be replaced (the tests do); left out, the browser's own is used when there is one. */
export function makeKeep({ indexedDB: given } = {}) {
  const memory = new Map();
  let opening = null;

  function open() {
    if (opening) return opening;
    opening = new Promise((resolve) => {
      let timer = 0;
      let done = false;
      const end = (db) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(db);
      };
      try {
        const factory = given !== undefined ? given : globalThis.indexedDB;
        if (!factory) {
          end(null);
          return;
        }
        timer = setTimeout(() => end(null), OPEN_WAIT_MS);
        const request = factory.open(DB_NAME, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => end(request.result);
        request.onerror = () => end(null);
        request.onblocked = () => end(null);
      } catch {
        end(null);
      }
    });
    return opening;
  }

  /** One transaction. Resolves once the browser says it is written; rejects when the device cannot be used. */
  async function inStore(mode, work) {
    const db = await open();
    if (!db) throw new Error('no device store');
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('not kept'));
      tx.onabort = () => reject(tx.error || new Error('not kept'));
      work(tx.objectStore(STORE));
    });
  }

  return {
    /** What is kept under each of `keys`, as an object. A key that holds nothing is left out. */
    async read(keys) {
      const found = {};
      try {
        await inStore('readonly', (store) => {
          for (const key of keys) {
            const request = store.get(key);
            request.onsuccess = () => {
              if (request.result !== undefined) found[key] = request.result;
            };
          }
        });
      } catch {}
      // What could only be kept in memory was taken later than anything on the device.
      for (const key of keys) if (memory.has(key)) found[key] = memory.get(key);
      return found;
    },

    /**
     * Keeps every pair of `entries`, all or none. Resolves 'device' when they will still be there
     * after a restart, 'memory' when they last for this run only.
     */
    async write(entries) {
      const pairs = Object.entries(entries);
      try {
        await inStore('readwrite', (store) => {
          for (const [key, value] of pairs) store.put(value, key);
        });
        for (const [key] of pairs) memory.delete(key);
        return 'device';
      } catch {
        for (const [key, value] of pairs) memory.set(key, value);
        return 'memory';
      }
    },

    async remove(keys) {
      for (const key of keys) memory.delete(key);
      try {
        await inStore('readwrite', (store) => {
          for (const key of keys) store.delete(key);
        });
      } catch {}
    },
  };
}
