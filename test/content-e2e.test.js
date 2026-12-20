// What the app takes from the real server (server/src/main.js, started here as its own process):
// the owner uploads a text and publishes a fact on his side, and the app's own check takes both,
// keeps the text byte for byte and opens the reader. Also: an account made while sharing is closed.
// The text is the stand-in of tools/standin-quran.mjs, never the Quran. The server needs Node 24.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { installStorage } from './account-helpers.js';
import { fakeIndexedDB } from './content-helpers.js';
import { realServer, CAN_RUN } from './real-server.js';
import * as S from '../src/state.js';
import { setLang } from '../src/i18n/index.js';
import { createApi, ApiError } from '../src/account/api.js';
import { makeAccount } from '../src/account/index.js';
import { getSession, isSignedIn, _reloadSession } from '../src/account/session.js';
import { content } from '../src/content/remote.js';
import { BUILD } from '../src/build-info.js';
import { hasQuran, loadQuran, quranText, _setQuranText } from '../src/quran-text.js';
import { parseTanzil } from '../src/lib/quran.js';
import { standInText } from '../tools/standin-quran.mjs';

const storage = installStorage();
const realFetch = globalThis.fetch;
const EMAIL = `e2e-${Date.now().toString(36)}@example.com`;
const PASSWORD = 'e2e pass phrase 1';
// The server stores only a file whose notice names the Tanzil Project, so the stand-in says whose form it has.
const FILE = `${standInText()}# In the form of the Tanzil Project's text file, made up for tests only.\n`;
// A second upload, as a Windows editor would save it: a byte-order mark first, and \r\n line endings.
const FILE_2 = `\uFEFF${FILE.replace(/^1\|1\|.*$/m, '1|1|نص تجريبي آخر للاختبار فقط').replace(/\n/g, '\r\n')}`;
const sha256 = (bytes) => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const failsWith = (promise, code) => assert.rejects(promise, (err) => err instanceof ApiError && err.code === code, `expected the code "${code}"`);

test('what the app takes from the real server', { skip: CAN_RUN ? false : 'the server needs Node 24, and none was found' }, async (t) => {
  // As the owner gets it: new accounts open, sharing closed.
  const server = realServer();
  // Registered first: the server is stopped also when it starts but never answers.
  t.after(server.stop);
  t.after(() => {
    globalThis.fetch = realFetch;
    delete globalThis.indexedDB;
    BUILD.hasQuran = true;
  });
  await server.start();
  const api = createApi({ base: server.base });
  try {
    await api.content();
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== 'not_found') throw err;
    t.skip('GET /api/v1/content answered 404: the server has no content part yet');
    return;
  }

  // The app's own content object, in a build without the text, with the real server at its address.
  const idb = fakeIndexedDB();
  const kept = () => idb.peek('wirdi-content', 'kept') || new Map();
  storage.clear();
  _reloadSession();
  globalThis.indexedDB = idb;
  globalThis.fetch = (url, init) => realFetch(String(url).replace(BUILD.apiUrl, server.base), init);
  BUILD.hasQuran = false;
  content._restart();
  _setQuranText(null);
  let owner = null;

  await t.test('a new server: no text, no facts, new accounts open, sharing closed', async () => {
    assert.deepEqual(await api.content(), { quran: null, facts: { version: 0, count: 0 }, signup: true, sharing: false });
    await failsWith(api.quranFile(), 'not_found');
    assert.deepEqual(await api.facts(), { version: 0, facts: [] });
    assert.equal(await content.check(), 'ok');
    assert.deepEqual(content.offers(), { signup: true, sharing: false });
    assert.equal(hasQuran(), false);
    assert.deepEqual(content.facts(), []);
    assert.equal(await content.check(), 'too-soon');
  });

  await t.test('the owner uploads the text and publishes a fact: the app takes both, and the reader opens', async (st) => {
    owner = await server.signInOwner();
    if (!owner) {
      st.skip('no admin could sign in: the owner\'s side of the server is not there yet');
      return;
    }
    const put = await owner('/admin/api/content/quran', { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: FILE });
    assert.equal(put.status, 200, await put.clone().text());
    const stored = await put.json();
    assert.deepEqual([stored.version, stored.sha256, stored.bytes], [1, sha256(Buffer.from(FILE, 'utf8')), Buffer.byteLength(FILE)]);
    const json = { 'Content-Type': 'application/json' };
    const published = await owner('/admin/api/content/facts', { method: 'POST', headers: json, body: JSON.stringify({ en: 'Stand-in fact. Filler for a test, not a real text.', ar: 'نص تجريبي للاختبار فقط.', source: 'Stand-in source', status: 'published' }) });
    assert.equal(published.status, 201);
    const draft = await owner('/admin/api/content/facts', { method: 'POST', headers: json, body: JSON.stringify({ en: 'Stand-in draft. It must not reach the app.', source: 'Stand-in source', status: 'draft' }) });
    assert.equal(draft.status, 201);

    const seen = [];
    const stop = content.watch((what) => seen.push(what));
    assert.equal(await content.check({ force: true }), 'ok');
    stop();
    assert.deepEqual(seen, ['quran-arrived', 'facts']);
    assert.equal(hasQuran(), true);
    // On the phone: the very bytes that were uploaded.
    assert.equal(sha256(kept().get('quran').bytes), stored.sha256);
    assert.deepEqual(kept().get('quran-info'), { version: 1, sha256: stored.sha256, size: stored.bytes });
    const read = await loadQuran();
    assert.deepEqual(read.ayahs, parseTanzil(FILE).ayahs);
    assert.equal(quranText.notice, '# STAND-IN TEXT FOR LAYOUT CHECKS. THIS IS NOT THE QURAN.\n# In the form of the Tanzil Project\'s text file, made up for tests only.');
    assert.deepEqual(content.facts(), [{ id: String((await published.json()).id), en: 'Stand-in fact. Filler for a test, not a real text.', fr: '', ar: 'نص تجريبي للاختبار فقط.', source: 'Stand-in source' }]);
  });

  await t.test('a new upload replaces the kept text; a fact taken back leaves the phone', async (st) => {
    if (!owner) {
      st.skip('the owner\'s side of the server is not there yet');
      return;
    }
    const put = await owner('/admin/api/content/quran', { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: FILE_2 });
    assert.equal(put.status, 200);
    const id = content.facts()[0].id;
    const back = await owner(`/admin/api/content/facts/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'draft' }) });
    assert.equal(back.status, 200);
    assert.equal(await content.check({ force: true }), 'ok');
    assert.equal(content.quran().version, 2);
    assert.equal(sha256(kept().get('quran').bytes), sha256(Buffer.from(FILE_2, 'utf8')), 'kept with its mark and its line endings');
    assert.equal((await loadQuran()).ayahs[1], 'نص تجريبي آخر للاختبار فقط', 'and read without them');
    assert.deepEqual(content.facts(), []);
    // The owner removes the text from the server: the phone keeps the copy it has.
    assert.equal((await owner('/admin/api/content/quran', { method: 'DELETE' })).status, 204);
    assert.equal(await content.check({ force: true }), 'ok');
    assert.equal(hasQuran(), true);
  });

  await t.test('while sharing is closed an account is made without it, and the server refuses progress by name', async () => {
    S._reset('');
    setLang('en');
    S.setSetting('lang', 'en');
    S.finishOnboarding();
    // The app's own rule: the account follows what the server last said it offers.
    const acc = makeAccount({ api, offers: () => content.offers() });
    await acc.create({ email: EMAIL, password: PASSWORD, again: PASSWORD, agree: false });
    assert.equal(isSignedIn(), true);
    assert.deepEqual([getSession().share, getSession().backupVersion, getSession().lastResult], [false, 1, 'ok']);
    assert.equal((await api.account(getSession().token)).account.shareProgress, false);
    // A phone that has not heard yet: each way of sharing gets the same plain refusal.
    const stale = makeAccount({ api, offers: () => ({ signup: true, sharing: true }) });
    await failsWith(stale.setSharing(true, true), 'sharing_closed');
    await failsWith(api.putProgress(getSession().token, { streak: 0, days: [] }), 'sharing_closed');
    await failsWith(stale.create({ email: `second-${EMAIL}`, password: PASSWORD, again: PASSWORD, agree: true }), 'sharing_closed');
    await acc.signOut();
  });

  await t.test('the server log has one plain line for each of these requests, and nothing about who asked', () => {
    const lines = server.output.split('\n').filter((line) => line.includes(' /api/v1/content'));
    assert.ok(lines.length >= 6, `${lines.length} lines`);
    // Time, side, method, route, status, duration: no address, no account.
    for (const line of lines) assert.match(line, /^\d{4}-\d\d-\d\dT[\d:.]+Z app GET \/api\/v1\/content(?:\/quran|\/facts)? \d{3} \d+ms$/);
    assert.ok(!server.output.includes(EMAIL) && !server.output.includes(PASSWORD));
  });
});
