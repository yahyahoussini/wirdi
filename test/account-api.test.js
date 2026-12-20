// The client of the Wirdi server against a fake fetch: what it sends, and how every failure is named.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi, ApiError } from '../src/account/api.js';
import { BUILD } from '../src/build-info.js';

const TOKEN = 'a'.repeat(43);

/** A fetch that notes each request and answers with `answer` (an object, or a function of the request). */
function recorder(answer = { status: 204 }) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, ...init });
    const out = typeof answer === 'function' ? answer(url, init) : answer;
    return {
      status: out.status,
      headers: { get: (name) => (out.headers || {})[name] || null },
      json: async () => {
        if (out.body === undefined || typeof out.body === 'string') throw new SyntaxError('not JSON');
        return out.body;
      },
    };
  };
  return { calls, fetch };
}

const failsWith = (promise, code) => assert.rejects(promise, (err) => err instanceof ApiError && err.code === code, `expected the code "${code}"`);

test('the build knows where the server is, may use the network, and has accounts', () => {
  assert.equal(BUILD.apiUrl, 'https://wirdi.invalid');
  assert.equal(BUILD.hasNetwork, true);
  assert.equal(BUILD.hasAccounts, true);
  assert.equal(createApi().base, BUILD.apiUrl);
});

test('every call goes to the right address with the right method, headers and body', async () => {
  const { calls, fetch } = recorder({ status: 200, body: { ok: true } });
  const api = createApi({ base: 'https://wirdi.test', fetch });
  await api.salt('a@b.co');
  await api.signUp({ email: 'a@b.co', authKey: 'k' });
  await api.signIn({ email: 'a@b.co', authKey: 'k', platform: 'web' });
  await api.signOut(TOKEN);
  await api.account(TOKEN);
  await api.patchAccount(TOKEN, { shareProgress: false });
  await api.deleteAccount(TOKEN, 'k');
  await api.getBackup(TOKEN);
  await api.putBackup(TOKEN, 'AAAA', 3);
  await api.putProgress(TOKEN, { streak: 1, days: [] });
  const seen = calls.map((c) => [c.method, c.url.replace('https://wirdi.test/api/v1/', ''), c.headers.Authorization || '', c.body === undefined ? null : JSON.parse(c.body)]);
  assert.deepEqual(seen, [
    ['POST', 'accounts/salt', '', { email: 'a@b.co' }],
    ['POST', 'accounts', '', { email: 'a@b.co', authKey: 'k' }],
    ['POST', 'sessions', '', { email: 'a@b.co', authKey: 'k', platform: 'web' }],
    ['DELETE', 'sessions/current', `Bearer ${TOKEN}`, null],
    ['GET', 'account', `Bearer ${TOKEN}`, null],
    ['PATCH', 'account', `Bearer ${TOKEN}`, { shareProgress: false }],
    ['DELETE', 'account', `Bearer ${TOKEN}`, { authKey: 'k' }],
    ['GET', 'backup', `Bearer ${TOKEN}`, null],
    ['PUT', 'backup', `Bearer ${TOKEN}`, { data: 'AAAA', baseVersion: 3 }],
    ['PUT', 'progress', `Bearer ${TOKEN}`, { streak: 1, days: [] }],
  ]);
  for (const c of calls) {
    // A body is always labelled as JSON (the server answers 415 otherwise); no cookie ever travels.
    assert.equal(c.headers['Content-Type'], c.body === undefined ? undefined : 'application/json');
    assert.equal(c.credentials, 'omit');
  }
});

test('what the server holds for every phone is asked for without a token: the list, the facts, and the Quran file as bytes', async () => {
  const bytes = new TextEncoder().encode('1|1|stand-in line, not a real text\r\n# STAND-IN\r\n');
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, ...init });
    const file = String(url).endsWith('/content/quran');
    return {
      status: 200,
      headers: { get: () => null },
      json: async () => ({ ok: true }),
      arrayBuffer: async () => (file ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : new ArrayBuffer(0)),
    };
  };
  const api = createApi({ base: 'https://wirdi.test', fetch });
  assert.deepEqual(await api.content(), { ok: true });
  assert.deepEqual(await api.facts(), { ok: true });
  const got = await api.quranFile();
  assert.ok(got instanceof ArrayBuffer);
  assert.deepEqual(Buffer.from(got), Buffer.from(bytes), 'the bytes as they came, line endings and all');
  assert.equal(calls[2].cache, 'no-cache', 'the browser checks with the server before it hands back a kept copy of the file');
  assert.deepEqual(calls.map((c) => [c.method, c.url, c.headers, c.body, c.credentials]), [
    ['GET', 'https://wirdi.test/api/v1/content', { Accept: 'application/json' }, undefined, 'omit'],
    ['GET', 'https://wirdi.test/api/v1/content/facts', { Accept: 'application/json' }, undefined, 'omit'],
    ['GET', 'https://wirdi.test/api/v1/content/quran', { Accept: 'text/plain' }, undefined, 'omit'],
  ]);

  // No file on the server, a server in trouble, a dead connection, an answer that cannot be read as bytes.
  const answers = (status) => createApi({ base: 'https://wirdi.test', fetch: recorder({ status, body: { error: 'not_found', message: 'x' } }).fetch });
  await failsWith(answers(404).quranFile(), 'not_found');
  await failsWith(answers(500).quranFile(), 'server_error');
  await failsWith(answers(200).quranFile(), 'network');
  await failsWith(createApi({ base: 'https://wirdi.test', fetch: async () => { throw new TypeError('fetch failed'); } }).quranFile(), 'network');
  const cut = async () => ({ status: 200, arrayBuffer: async () => { throw new Error('cut'); } });
  await failsWith(createApi({ base: 'https://wirdi.test', fetch: cut }).quranFile(), 'network');
  const never = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await failsWith(createApi({ base: 'https://wirdi.test', fetch: never, timeoutMs: 20 }).quranFile(), 'network');
});

test('an answer with data comes back as it is, and "204 No Content" as null', async () => {
  const data = createApi({ base: 'https://wirdi.test', fetch: recorder({ status: 200, body: { version: 2, at: '2026-12-20' } }).fetch });
  assert.deepEqual(await data.putBackup(TOKEN, 'AAAA', 1), { version: 2, at: '2026-12-20' });
  const none = createApi({ base: 'https://wirdi.test', fetch: recorder({ status: 204 }).fetch });
  assert.equal(await none.signOut(TOKEN), null);
  assert.deepEqual(await createApi({ base: 'https://wirdi.test', fetch: recorder({ status: 201, body: { token: 't' } }).fetch }).signUp({}), { token: 't' });
});

test('each error code of the server keeps its name', async () => {
  const table = [
    [400, 'bad_request'], [415, 'bad_request'], [401, 'unauthorized'], [403, 'disabled'], [403, 'signup_closed'], [403, 'sharing_closed'], [403, 'wrong_key'],
    [403, 'sharing_off'], [403, 'forbidden'], [404, 'not_found'], [405, 'method_not_allowed'], [409, 'conflict'], [413, 'too_large'],
    [429, 'rate_limited'], [500, 'server_error'], [503, 'busy'],
  ];
  for (const [status, code] of table) {
    const api = createApi({ base: 'https://wirdi.test', fetch: recorder({ status, body: { error: code, message: 'Never shown as it is.' } }).fetch });
    await assert.rejects(api.account(TOKEN), (err) => err instanceof ApiError && err.code === code && err.status === status && err.message === code, `${status} ${code}`);
  }
});

test('an error without a known code is named from its status', async () => {
  const table = [[400, 'bad_request'], [401, 'unauthorized'], [403, 'forbidden'], [404, 'not_found'], [405, 'method_not_allowed'], [409, 'conflict'], [413, 'too_large'], [418, 'bad_request'], [429, 'rate_limited'], [500, 'server_error'], [502, 'server_error'], [503, 'busy']];
  for (const [status, code] of table) {
    // A proxy's own error page, then an error code this version of the app does not know.
    await failsWith(createApi({ base: 'https://wirdi.test', fetch: recorder({ status, body: '<html>' }).fetch }).account(TOKEN), code);
    await failsWith(createApi({ base: 'https://wirdi.test', fetch: recorder({ status, body: { error: 'made_up', message: 'x' } }).fetch }).account(TOKEN), code);
  }
});

test('a backup conflict carries the stored version, and "too many tries" the wait', async () => {
  const conflict = createApi({ base: 'https://wirdi.test', fetch: recorder({ status: 409, body: { error: 'conflict', message: 'x', version: 7 } }).fetch });
  await assert.rejects(conflict.putBackup(TOKEN, 'AAAA', 1), (err) => err.code === 'conflict' && err.version === 7);
  const limited = createApi({ base: 'https://wirdi.test', fetch: recorder({ status: 429, body: { error: 'rate_limited', message: 'x' }, headers: { 'Retry-After': '120' } }).fetch });
  await assert.rejects(limited.signIn({}), (err) => err.code === 'rate_limited' && err.retryAfter === 120);
});

test('no answer, a slow answer or a page that is not ours all read as "cannot reach the server"', async () => {
  const dead = createApi({ base: 'https://wirdi.test', fetch: async () => { throw new TypeError('fetch failed'); } });
  await failsWith(dead.salt('a@b.co'), 'network');
  // A Wi-Fi sign-in page answers 200 with its own HTML.
  await failsWith(createApi({ base: 'https://wirdi.test', fetch: recorder({ status: 200, body: '<html>' }).fetch }).salt('a@b.co'), 'network');
  // An answer that breaks off while it is read.
  const cut = async () => ({ status: 200, headers: { get: () => null }, json: () => { throw new Error('cut'); } });
  await failsWith(createApi({ base: 'https://wirdi.test', fetch: cut }).salt('a@b.co'), 'network');
  // A call that never answers is given up after the time limit.
  const never = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const started = Date.now();
  await failsWith(createApi({ base: 'https://wirdi.test', fetch: never, timeoutMs: 30 }).salt('a@b.co'), 'network');
  assert.ok(Date.now() - started < 2000);
  // A backup gets twice the time of the other calls.
  const waited = async (work) => {
    const from = Date.now();
    await failsWith(work(createApi({ base: 'https://wirdi.test', fetch: never, timeoutMs: 60 })), 'network');
    return Date.now() - from;
  };
  assert.ok(await waited((api) => api.account(TOKEN)) < 110);
  assert.ok(await waited((api) => api.putBackup(TOKEN, 'AAAA', 0)) >= 110);
  // An answer object without headers or a readable body (as some stand-ins give) is still an error with a name.
  await failsWith(createApi({ base: 'https://wirdi.test', fetch: async () => ({ ok: false, status: 404, text: async () => '' }) }).salt('a@b.co'), 'not_found');
});
