// What the app takes from the server (the Quran text, the daily facts, what the server offers):
// when it asks, what it sends, what it keeps on the device, and that a failure never shows.
// The server here is a stand-in that follows server/README.md. No test holds Quran text: the texts
// are the stand-in of tools/standin-quran.mjs and filler facts that say what they are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installStorage } from './account-helpers.js';
import { contentServer, fakeIndexedDB, memoryStorage, fillerFacts, sha256 } from './content-helpers.js';
import { makeContent, content, cleanFacts, CHECK_EVERY_MS, RETRY_AFTER_MS } from '../src/content/remote.js';
import { makeKeep } from '../src/content/device.js';
import { createApi } from '../src/account/api.js';
import { BUILD } from '../src/build-info.js';
import { hasQuran, loadQuran, quranText, _setQuranText } from '../src/quran-text.js';
import { parseTanzil, ayahId } from '../src/lib/quran.js';
import { standInText } from '../tools/standin-quran.mjs';
import { startSession, forgetSession, _reloadSession } from '../src/account/session.js';
import * as S from '../src/state.js';

const storage = installStorage();
const realFetch = globalThis.fetch;
const STAND_IN = standInText();
// The same made-up text with one line worded differently, to tell two uploads apart.
const STAND_IN_2 = STAND_IN.replace(/^1\|1\|.*$/m, '1|1|نص تجريبي آخر للاختبار فقط');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const onDevice = (idb) => idb.peek('wirdi-content', 'kept') || new Map();

/**
 * A stand-in phone: a server, a clock, the small storage and the device store. `start()` is the
 * app after a start: nothing in memory, the same device under it.
 */
function phone({ server = contentServer(), idb = fakeIndexedDB(), ownQuran = false, mayCall = true } = {}) {
  const clock = { t: new Date(2026, 11, 20, 10, 0).getTime() };
  const small = memoryStorage();
  const start = () => makeContent({
    api: createApi({ base: 'https://wirdi.test', fetch: server.fetch }),
    now: () => clock.t,
    keep: makeKeep({ indexedDB: idb }),
    storage: () => small,
    mayCall: () => mayCall,
    ownQuran: () => ownQuran,
  });
  return { server, clock, small, idb, start };
}

/** The app's own content object (the one the screens use) on a stand-in device, in a build without the text. */
function ownApp({ server = contentServer(), idb = fakeIndexedDB() } = {}) {
  storage.clear();
  _reloadSession();
  globalThis.indexedDB = idb;
  globalThis.fetch = server.fetch;
  BUILD.hasQuran = false;
  content._restart();
  _setQuranText(null);
  return { server, idb };
}

test.afterEach(() => {
  BUILD.hasQuran = true;
  BUILD.hasNetwork = true;
  globalThis.fetch = realFetch;
  delete globalThis.indexedDB;
  delete globalThis.window;
});

// --- when the server is asked ------------------------------------------------------------------

test('the server is asked when the app opens, then at most once every 24 hours', async () => {
  const { server, clock, start } = phone();
  assert.equal(CHECK_EVERY_MS, 24 * 60 * 60 * 1000);
  let app = start();
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(server.took(), ['GET content']);

  // Again at once, after a restart, and just under a day later: nothing is asked.
  assert.equal(await app.check(), 'too-soon');
  app = start();
  assert.equal(await app.check(), 'too-soon');
  clock.t += CHECK_EVERY_MS - 1000;
  assert.equal(await app.check(), 'too-soon');
  assert.deepEqual(server.took(), []);

  clock.t += 1000;
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(server.took(), ['GET content']);

  // Opening and coming to the front in the same moment make one request.
  clock.t += CHECK_EVERY_MS;
  assert.deepEqual(await Promise.all([app.check(), app.check(), app.check()]), ['ok', 'ok', 'ok']);
  assert.deepEqual(server.took(), ['GET content']);
});

test('a failure is silent, and is tried again at an opening an hour later', async () => {
  const { server, clock, start } = phone();
  assert.equal(RETRY_AFTER_MS, 60 * 60 * 1000);
  let app = start();
  server.offline = true;
  assert.equal(await app.check(), 'failed', 'no error comes out of a dead connection');
  assert.deepEqual(server.took(), ['GET content']);

  // Within the hour nothing is tried, also not after a restart.
  clock.t += RETRY_AFTER_MS - 1000;
  assert.equal(await app.check(), 'too-soon');
  app = start();
  assert.equal(await app.check(), 'too-soon');
  assert.deepEqual(server.took(), []);

  // Each kind of bad answer counts as a failure and waits an hour again.
  server.offline = false;
  const badAnswers = [[500, { error: 'server_error', message: 'x' }], [404, { error: 'not_found', message: 'x' }], [200, '<html>Sign in to this Wi-Fi</html>'], [200, { hello: 'another service' }]];
  for (const [status, body] of badAnswers) {
    clock.t += status === 500 ? 1000 : RETRY_AFTER_MS;
    server.next(status, body);
    assert.equal(await app.check(), 'failed', `${status} ${JSON.stringify(body)}`);
    assert.deepEqual(server.took(), ['GET content']);
    assert.equal(await app.check(), 'too-soon');
  }

  // Then the server answers, and from there the 24 hours count.
  clock.t += RETRY_AFTER_MS;
  assert.equal(await app.check(), 'ok');
  clock.t += RETRY_AFTER_MS;
  assert.equal(await app.check(), 'too-soon');
  clock.t += CHECK_EVERY_MS;
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(server.took(), ['GET content', 'GET content']);
});

test('the Account page asks at once, whatever the hour, and a clock set back does not stop the daily check', async () => {
  const { server, clock, start } = phone();
  const app = start();
  assert.equal(await app.check(), 'ok');
  assert.equal(await app.check({ force: true }), 'ok');
  server.offline = true;
  assert.equal(await app.check({ force: true }), 'failed');
  server.offline = false;
  assert.equal(await app.check({ force: true }), 'ok');
  assert.equal(server.took().length, 4);
  clock.t -= 5 * CHECK_EVERY_MS;
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(server.took(), ['GET content']);
});

test('a build that may not use the network, and a page opened from a file, ask nothing', async () => {
  const quiet = phone({ mayCall: false });
  const app = quiet.start();
  assert.equal(await app.check(), 'off');
  assert.equal(await app.check({ force: true }), 'off');
  assert.equal(quiet.server.calls.length, 0);
  // Such a build has never kept anything, so it does not open the device store either.
  await app.load();
  assert.equal(quiet.idb.opened, 0);

  // The rule the screens' own object uses: the build's value, and the kind of page.
  const { server } = ownApp();
  BUILD.hasNetwork = false;
  assert.equal(await content.check({ force: true }), 'off');
  BUILD.hasNetwork = true;
  globalThis.window = { location: { protocol: 'file:' } };
  assert.equal(await content.check({ force: true }), 'off');
  assert.equal(server.calls.length, 0);
  globalThis.window = { location: { protocol: 'https:' } };
  assert.equal(await content.check({ force: true }), 'ok');
  assert.deepEqual(server.took(), ['GET content']);
});

test('the requests carry nothing about the person, also when someone is signed in', async () => {
  const { server } = ownApp();
  S._reset('');
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
  S.finishOnboarding();
  S.setPrayer('2026-12-20', 'fajr', 'on');
  startSession({ email: 'amina@example.com', token: 'secret-token-'.repeat(3), backupKey: 'ab'.repeat(32), share: true });
  server.putQuran(STAND_IN);
  server.setFacts(fillerFacts(2));
  assert.equal(await content.check(), 'ok');
  assert.deepEqual(server.calls.map((c) => `${c.method} ${c.url}`), [
    'GET https://wirdi.invalid/api/v1/content',
    'GET https://wirdi.invalid/api/v1/content/quran',
    'GET https://wirdi.invalid/api/v1/content/facts',
  ]);
  for (const call of server.calls) {
    assert.deepEqual(Object.keys(call.headers), ['Accept'], 'no token, no cookie, nothing but the kind of answer wanted');
    assert.equal(call.body, undefined);
    assert.equal(call.credentials, 'omit');
    const sent = `${call.url} ${JSON.stringify(call.headers)}`;
    for (const personal of ['secret-token', 'amina', 'Casablanca', '33.57', 'fajr']) assert.ok(!sent.includes(personal), personal);
  }
  forgetSession();
  S.saveNow();
});

// --- what the server offers --------------------------------------------------------------------

test('what the server offers is kept across restarts; before it has said so, accounts count as open and sharing as not offered', async () => {
  const { server, clock, start } = phone({ server: contentServer({ signup: false, sharing: true }) });
  let app = start();
  assert.deepEqual(app.offers(), { signup: true, sharing: false });
  const seen = [];
  app.watch((what) => seen.push(what));
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(app.offers(), { signup: false, sharing: true });
  assert.deepEqual(seen, ['offers']);

  app = start();
  assert.deepEqual(app.offers(), { signup: false, sharing: true }, 'known at once after a restart');
  app.watch((what) => seen.push(what));
  assert.equal(await app.check({ force: true }), 'ok');
  assert.deepEqual(seen, ['offers'], 'nothing changed, so nothing is redrawn');

  server.signup = true;
  server.sharing = false;
  clock.t += CHECK_EVERY_MS;
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(app.offers(), { signup: true, sharing: false });
  assert.deepEqual(seen, ['offers', 'offers']);

  // A failed check changes nothing of what is known.
  server.offline = true;
  assert.equal(await app.check({ force: true }), 'failed');
  assert.deepEqual(app.offers(), { signup: true, sharing: false });
});

// --- the Quran text ----------------------------------------------------------------------------

test('a good text is stored unchanged, the reader becomes available, and it is still there after a restart', async () => {
  const { server, idb } = ownApp();
  // Line endings and the notice are the file's own: they must come through untouched.
  const file = `${STAND_IN}\r\n# One more line of the stand-in notice, with its own line ending.\r\n`;
  server.putQuran(file);
  const seen = [];
  const stop = content.watch((what) => seen.push(what));
  assert.equal(hasQuran(), false);
  assert.equal(quranText.ready, false);

  assert.equal(await content.check(), 'ok');
  assert.deepEqual(server.took(), ['GET content', 'GET content/quran']);
  assert.deepEqual(seen, ['quran-arrived']);
  assert.equal(hasQuran(), true);

  // On the device: the very bytes the server sent, and what they are.
  const kept = onDevice(idb);
  assert.deepEqual(Buffer.from(kept.get('quran').bytes), Buffer.from(server.quran.bytes));
  assert.deepEqual(kept.get('quran-info'), { version: 1, sha256: sha256(server.quran.bytes), size: server.quran.bytes.byteLength });
  assert.equal(sha256(kept.get('quran').bytes), sha256(new TextEncoder().encode(file)), 'the same bytes as the owner uploaded');
  // The small storage holds only when the server was asked and what it offers, never the text.
  assert.deepEqual(storage.keys(), ['wirdi-content']);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem('wirdi-content'))).sort(), ['askedAt', 'failedAt', 'sharing', 'signup']);

  // The reader reads that copy, with the same check as for a file of the build.
  const read = await loadQuran();
  assert.equal(quranText.ready, true);
  assert.deepEqual(read.ayahs, parseTanzil(file).ayahs);
  assert.match(quranText.notice, /STAND-IN TEXT FOR LAYOUT CHECKS/);
  assert.match(quranText.notice, /One more line of the stand-in notice/);
  assert.equal(quranText.standIn, true);

  // After a restart the reader is there before any call, and nothing is asked again that day.
  content._restart();
  _setQuranText(null);
  assert.equal(hasQuran(), false, 'not known before the device has been read');
  await content.load();
  assert.equal(hasQuran(), true);
  assert.equal(await content.check(), 'too-soon');
  assert.deepEqual(server.took(), []);
  assert.equal((await loadQuran()).ayahs[ayahId(114, 6)], parseTanzil(file).ayahs[ayahId(114, 6)]);
  assert.deepEqual(seen, ['quran-arrived', 'quran'], 'reading the device is not an arrival: no toast');
  stop();
});

test('a bad or incomplete text is refused and nothing is stored', async () => {
  const { server, clock, idb, start } = phone();
  const app = start();
  const seen = [];
  app.watch((what) => seen.push(what));
  const refused = {
    'an ayah is missing': STAND_IN.replace(/^55\|13\|.*\n/m, ''),
    'an ayah comes twice': STAND_IN.replace(/^3\|3\|(.*)$/m, '3|3|$1\n3|3|$1'),
    'a page that is not the file': '<!doctype html><title>Sign in to this Wi-Fi</title>',
    'an empty file': '',
    'bytes that are not text': new Uint8Array([0xff, 0xfe, 0xfd, 0x31, 0x7c, 0x31, 0x7c]),
  };
  for (const [name, file] of Object.entries(refused)) {
    server.putQuran(file);
    assert.equal(await app.check({ force: true }), 'failed', name);
    assert.deepEqual(server.took(), ['GET content', 'GET content/quran'], name);
    assert.equal(app.quran(), null, name);
    assert.equal(await app.quranFile(), null, name);
    assert.deepEqual([...onDevice(idb).keys()], [], name);
  }
  assert.deepEqual(seen, []);

  // A complete text that is not the file the server named (a copy some cache kept from before
  // the last upload) is refused too: it would be kept under the wrong number.
  server.putQuran(STAND_IN_2);
  const stale = new TextEncoder().encode(STAND_IN);
  const fresh = server.fetch;
  server.fetch = async (url, init) => {
    const res = await fresh(url, init);
    return String(url).endsWith('/content/quran') ? { ...res, arrayBuffer: async () => stale.buffer.slice(stale.byteOffset, stale.byteOffset + stale.byteLength) } : res;
  };
  const third = memoryStorage();
  const cached = makeContent({ api: createApi({ base: 'https://wirdi.test', fetch: (...a) => server.fetch(...a) }), now: () => clock.t, keep: makeKeep({ indexedDB: idb }), storage: () => third, mayCall: () => true, ownQuran: () => false });
  assert.equal(await cached.check(), 'failed');
  assert.equal(cached.quran(), null);
  assert.deepEqual([...onDevice(idb).keys()], []);
  server.fetch = fresh;
  server.took();

  // The download itself can fail too: same silence.
  server.putQuran(STAND_IN);
  server.next(200, { quran: { version: 9, sha256: 'ab'.repeat(32), bytes: 10 }, facts: { version: 0, count: 0 }, signup: true, sharing: false });
  const realFetch2 = server.fetch;
  let n = 0;
  server.fetch = async (url, init) => {
    n += 1;
    if (n === 2) throw new TypeError('fetch failed');
    return realFetch2(url, init);
  };
  const other = memoryStorage();
  const flaky = makeContent({ api: createApi({ base: 'https://wirdi.test', fetch: (...a) => server.fetch(...a) }), now: () => clock.t, keep: makeKeep({ indexedDB: idb }), storage: () => other, mayCall: () => true, ownQuran: () => false });
  assert.equal(await flaky.check(), 'failed');
  assert.equal(flaky.quran(), null);
  assert.deepEqual([...onDevice(idb).keys()], []);

  // A refusal counts as a failed try: nothing for an hour, then the text is asked for again.
  server.fetch = realFetch2;
  server.putQuran(STAND_IN.replace(/^114\|6\|.*\n/m, ''));
  const later = start();
  assert.equal(await later.check({ force: true }), 'failed');
  clock.t += RETRY_AFTER_MS - 1000;
  assert.equal(await later.check(), 'too-soon');
  server.putQuran(STAND_IN);
  clock.t += 1000;
  assert.equal(await later.check(), 'ok');
  assert.equal(later.quran().version, server.quran.version);
  assert.deepEqual([...onDevice(idb).keys()].sort(), ['quran', 'quran-info']);
});

test('a newer version replaces the stored one; the same or an older one is left alone', async () => {
  const { server, idb } = ownApp();
  server.putQuran(STAND_IN);
  assert.equal(await content.check(), 'ok');
  const first = (await loadQuran()).ayahs[1];
  const seen = [];
  const stop = content.watch((what) => seen.push(what));
  server.took();

  // The same version: the answer is read, the file is not fetched again.
  assert.equal(await content.check({ force: true }), 'ok');
  assert.deepEqual(server.took(), ['GET content']);

  // A new upload: version 2.
  server.putQuran(STAND_IN_2);
  assert.equal(await content.check({ force: true }), 'ok');
  assert.deepEqual(server.took(), ['GET content', 'GET content/quran']);
  assert.deepEqual(seen, ['quran'], 'a replaced text is not announced as a new arrival');
  assert.equal(onDevice(idb).get('quran-info').version, 2);
  assert.deepEqual(Buffer.from(onDevice(idb).get('quran').bytes), Buffer.from(server.quran.bytes));
  // The reader lets go of what it had read and reads the new copy.
  assert.equal(quranText.ready, false);
  const second = (await loadQuran()).ayahs[1];
  assert.notEqual(second, first);
  assert.equal(second, parseTanzil(STAND_IN_2).ayahs[1]);

  // An older number (a server set up anew), or no text at all on the server: the phone keeps what it has.
  server.quran = { version: 1, bytes: new TextEncoder().encode(STAND_IN) };
  assert.equal(await content.check({ force: true }), 'ok');
  server.dropQuran();
  assert.equal(await content.check({ force: true }), 'ok');
  assert.deepEqual(server.took(), ['GET content', 'GET content']);
  assert.equal(content.quran().version, 2);
  assert.equal(hasQuran(), true);
  assert.equal((await loadQuran()).ayahs[1], second);
  stop();
});

test('a file with a byte-order mark and Windows line endings is kept with them, and read as the same text', async () => {
  // The server sends the upload byte for byte, with whatever marks the owner's file had.
  const { server, idb } = ownApp();
  const file = `\uFEFF${STAND_IN.replace(/\n/g, '\r\n')}`;
  server.putQuran(file);
  assert.equal(await content.check(), 'ok');
  const bytes = new Uint8Array(onDevice(idb).get('quran').bytes);
  assert.deepEqual([bytes[0], bytes[1], bytes[2]], [0xef, 0xbb, 0xbf], 'the mark is still at the start of the kept file');
  assert.equal(sha256(bytes), sha256(new TextEncoder().encode(file)));
  assert.ok(Buffer.from(bytes).includes(Buffer.from('\r\n')));
  // The reader sees the same ayahs and the same notice as without them.
  const read = await loadQuran();
  assert.deepEqual(read.ayahs, parseTanzil(STAND_IN).ayahs);
  assert.equal(read.notice, parseTanzil(STAND_IN).notice);
  assert.ok(!read.ayahs.some((ayah) => /[\r\uFEFF]/.test(ayah)));
});

test('a build with its own text file takes none from the server', async () => {
  const { server, idb, start } = phone({ ownQuran: true });
  server.putQuran(STAND_IN);
  const app = start();
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(server.took(), ['GET content']);
  assert.equal(app.quran(), null);
  assert.deepEqual([...onDevice(idb).keys()], []);
});

test('a kept text that no longer passes the check is dropped, and asked for again', async () => {
  const { server, idb } = ownApp();
  server.putQuran(STAND_IN);
  assert.equal(await content.check(), 'ok');
  assert.equal(hasQuran(), true);
  // The copy on the device gets damaged.
  onDevice(idb).get('quran').bytes = new TextEncoder().encode('1|1|only one line is left');
  await assert.rejects(loadQuran(), /bad/);
  await sleep(10);
  assert.equal(hasQuran(), false);
  assert.deepEqual([...onDevice(idb).keys()], []);
  server.took();
  assert.equal(await content.check(), 'ok', 'asked again at the next opening, without waiting a day');
  assert.deepEqual(server.took(), ['GET content', 'GET content/quran']);
  assert.equal((await loadQuran()).ayahs.length, parseTanzil(STAND_IN).ayahs.length);
});

const DEVICES = {
  'no IndexedDB at all': () => null,
  'an IndexedDB that refuses to open': () => fakeIndexedDB({ failOpen: true }),
  'an IndexedDB that throws': () => ({
    open() {
      throw new Error('SecurityError');
    },
  }),
  'a device that is full': () => fakeIndexedDB({ failWrites: true }),
};
for (const [name, make] of Object.entries(DEVICES)) {
  test(`${name}: nothing throws, and what was taken is kept for this run only`, async () => {
    const { server, clock, start } = phone({ idb: make() });
    server.putQuran(STAND_IN);
    server.setFacts(fillerFacts(3));
    const app = start();
    await app.load();
    assert.equal(app.quran(), null);
    assert.equal(await app.check(), 'ok');
    assert.equal(app.quran().version, 1);
    assert.equal(parseTanzil(await app.quranFile()).ok, true);
    assert.equal(app.facts().length, 3);

    // After a restart the memory is gone. The next daily check takes both again.
    const next = start();
    await next.load();
    assert.equal(next.quran(), null);
    assert.deepEqual(next.facts(), []);
    assert.equal(await next.quranFile(), null);
    await next.forgetQuran();
    server.took();
    assert.equal(await next.check(), 'too-soon');
    clock.t += CHECK_EVERY_MS;
    assert.equal(await next.check(), 'ok');
    assert.deepEqual(server.took(), ['GET content', 'GET content/quran', 'GET content/facts']);
    assert.equal(next.quran().version, 1);
  });
}

test('the small storage can be missing or full too', async () => {
  const server = contentServer();
  const refuses = {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('full');
    },
  };
  const blocked = () => {
    throw new Error('SecurityError');
  };
  for (const small of [() => null, () => refuses, blocked]) {
    const app = makeContent({ api: createApi({ base: 'https://wirdi.test', fetch: server.fetch }), keep: makeKeep({ indexedDB: null }), storage: small, mayCall: () => true, ownQuran: () => false });
    assert.deepEqual(app.offers(), { signup: true, sharing: false });
    assert.equal(await app.check(), 'ok');
    assert.equal(await app.check(), 'too-soon', 'the time of the answer is still remembered for this run');
  }
});

// --- the daily facts ---------------------------------------------------------------------------

test('the published facts are kept on the device and follow the server', async () => {
  const { server, clock, idb, start } = phone();
  let app = start();
  const seen = [];
  app.watch((what) => seen.push(what));
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(server.took(), ['GET content'], 'no facts on the server: nothing to fetch');
  assert.deepEqual(app.facts(), []);

  server.setFacts(fillerFacts(3));
  clock.t += CHECK_EVERY_MS;
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(server.took(), ['GET content', 'GET content/facts']);
  assert.deepEqual(seen, ['facts']);
  assert.deepEqual(app.facts(), fillerFacts(3).map((f) => ({ ...f, id: String(f.id) })));
  assert.equal(onDevice(idb).get('facts').version, 1);

  // Unchanged the next day: only the small question.
  clock.t += CHECK_EVERY_MS;
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(server.took(), ['GET content']);

  // After a restart they are read from the device, without a call.
  app = start();
  await app.load();
  assert.equal(app.facts().length, 3);
  assert.deepEqual(server.took(), []);

  // A change on the server (one taken back), then all taken back.
  server.setFacts(fillerFacts(2));
  clock.t += CHECK_EVERY_MS;
  assert.equal(await app.check(), 'ok');
  assert.equal(app.facts().length, 2);
  server.setFacts([]);
  clock.t += CHECK_EVERY_MS;
  assert.equal(await app.check(), 'ok');
  assert.deepEqual(app.facts(), []);
  assert.deepEqual(onDevice(idb).get('facts'), { version: 3, list: [] });

  // A facts answer that is not a list is a failure, and the facts on the device stay.
  server.setFacts(fillerFacts(1));
  clock.t += CHECK_EVERY_MS;
  assert.equal(await app.check(), 'ok');
  server.facts.version += 1;
  const realFetch2 = server.fetch;
  server.fetch = async (url, init) => {
    const res = await realFetch2(url, init);
    return String(url).endsWith('/facts') ? { ...res, json: async () => ({ version: 9, facts: 'none' }) } : res;
  };
  const other = memoryStorage();
  const stubborn = makeContent({ api: createApi({ base: 'https://wirdi.test', fetch: (...a) => server.fetch(...a) }), now: () => clock.t, keep: makeKeep({ indexedDB: idb }), storage: () => other, mayCall: () => true, ownQuran: () => false });
  assert.equal(await stubborn.check(), 'failed');
  assert.equal(stubborn.facts().length, 1);
});

test('only whole facts are kept: plain text, at least one language, and a source', () => {
  const good = { id: 7, en: 'Stand-in fact. Filler for the tests.', fr: '', ar: '', source: 'Stand-in source' };
  const kept = cleanFacts([
    good,
    { id: 8, en: 'Stand-in fact without a source.', source: '' },
    { id: 9, en: '', fr: '  ', ar: '', source: 'Stand-in source' },
    { id: 10, en: 'x'.repeat(2001), source: 'Stand-in source' },
    { id: 11, en: 'Stand-in fact.', source: 'y'.repeat(601) },
    { id: 12, en: 42, fr: ['Stand-in'], ar: { text: 'Stand-in' }, source: 'Stand-in source' },
    null, 'Stand-in', 13,
    { ar: 'نص تجريبي للاختبار فقط.', source: '  Stand-in source with spaces  ', extra: 'ignored' },
    { id: 15, en: 'Stand-in <b>fact</b> <script>alert(1)</script>', source: 'Stand-in <i>source</i>' },
  ]);
  assert.deepEqual(kept, [
    { ...good, id: '7' },
    { id: '', ar: 'نص تجريبي للاختبار فقط.', fr: '', en: '', source: 'Stand-in source with spaces' },
    { id: '15', ar: '', fr: '', en: 'Stand-in <b>fact</b> <script>alert(1)</script>', source: 'Stand-in <i>source</i>' },
  ]);
  assert.deepEqual(cleanFacts('not a list'), []);
  assert.deepEqual(cleanFacts(undefined), []);
  assert.equal(cleanFacts(fillerFacts(2500)).length, 2000);
});
