// Content the owner manages: the Quran text file and the daily facts. What the app is given without
// a sign-in, what the owner can change with one, what is refused, and the trail each change leaves.
// The Quran file used here is a stand-in made of filler words (see helpers.js): no test holds Quran text.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { startApp, freshAddress, fillerQuranLines, fillerQuranFile, APP, ADMIN, DAY_MS } from './helpers.js';
import { addAdmin } from '../src/admin.js';
import { fromEnv } from '../src/config.js';
import { checkQuranFile, noticeLines, QURAN_FILE_LIMIT } from '../src/quran-file.js';
import { AYAH_COUNTS, TOTAL_AYAHS } from '../src/quran-counts.js';

const ADMIN_EMAIL = 'boss@example.com';
const ADMIN_PASSWORD = 'a very long admin password';
const cookieOf = (res) => String(res.headers['set-cookie'][0]).split(';')[0];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const TEXT = { 'Content-Type': 'text/plain' };

/** A server with one admin signed in, and the calls every group here makes. */
function tools(get) {
  let cookie;
  const admin = (method, target, options = {}) => get().call(method, target, { host: 'admin', cookie, ...options });
  return {
    admin,
    /** Makes the admin the first time, then signs in. Called again when a test moved the clock past the session. */
    async signIn() {
      if (!get().db.prepare('SELECT 1 AS yes FROM admins WHERE email = ?').get(ADMIN_EMAIL)) await addAdmin(get().app.store, ADMIN_EMAIL, ADMIN_PASSWORD, get().clock.t);
      cookie = cookieOf(await get().call('POST', '/admin/api/login', { host: 'admin', ip: freshAddress(), body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } }));
      return cookie;
    },
    upload: (bytes, headers = TEXT) => admin('PUT', '/admin/api/content/quran', { raw: bytes, headers }),
    today: () => new Date(get().clock.t).toISOString().slice(0, 10),
    audit: () => get().db.prepare("SELECT admin_email, action, target_id, at FROM audit WHERE action LIKE 'content.%' ORDER BY id").all().map((row) => ({ ...row })),
    storedQuran: () => get().db.prepare('SELECT version, sha256, uploaded_day, data FROM quran_text').all().map((row) => ({ ...row, data: Buffer.from(row.data) })),
  };
}

describe('content: the Quran text', () => {
  let s;
  const { admin, signIn, upload, today, audit, storedQuran } = tools(() => s);
  const good = fillerQuranFile();
  // How many uploads were taken so far; the stored version must follow it.
  let version = 0;

  before(async () => {
    s = await startApp();
    await signIn();
  });
  after(() => s.close());

  it('has the right shape as a stand-in: 6,236 lines, 114 surahs, and no word of the real text', () => {
    const { ayahs, notice } = fillerQuranLines();
    assert.equal(ayahs.length, TOTAL_AYAHS);
    assert.equal(AYAH_COUNTS.length, 114);
    assert.equal(AYAH_COUNTS.reduce((a, b) => a + b, 0), TOTAL_AYAHS);
    assert.equal(ayahs[0].startsWith('1|1|filler '), true);
    assert.equal(ayahs.at(-1).startsWith('114|6|filler '), true);
    // Only Latin filler and a symbol: not one Arabic letter anywhere in the stand-in.
    assert.equal(/[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]/.test(good.toString('utf8')), false);
    assert.ok(notice.some((line) => /Tanzil/.test(line)) && notice.some((line) => /NOT THE QURAN TEXT/.test(line)));
    assert.equal(checkQuranFile(good), null);
    assert.deepEqual(noticeLines(good), notice);
  });

  it('starts empty: the app is told there is nothing, and the file is a 404', async () => {
    const info = await s.call('GET', '/api/v1/content');
    assert.equal(info.status, 200);
    assert.deepEqual(info.json, { quran: null, facts: { version: 0, count: 0 }, signup: true, sharing: false });
    assert.equal(info.headers['cache-control'], 'no-store');

    const file = await s.call('GET', '/api/v1/content/quran');
    assert.equal(file.status, 404);
    assert.equal(file.json.error, 'not_found');
    assert.equal(file.headers.etag, undefined);

    const facts = await s.call('GET', '/api/v1/content/facts');
    assert.equal(facts.status, 200);
    assert.deepEqual(facts.json, { version: 0, facts: [] });
    assert.match(facts.headers.etag, /^"[0-9a-f]{32}"$/);

    const mine = await admin('GET', '/admin/api/content');
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.json, { quran: null, facts: { total: 0, published: 0, drafts: 0, version: 0 } });
    assert.equal((await admin('DELETE', '/admin/api/content/quran')).status, 404, 'nothing to delete yet');
    assert.deepEqual(audit(), []);
  });

  it('takes the file when it is complete, and says what it stored', async () => {
    const res = await upload(good);
    version++;
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(Object.keys(res.json), ['version', 'sha256', 'bytes', 'uploadedDay', 'ayahs', 'notice']);
    assert.equal(res.json.version, 1);
    assert.equal(res.json.sha256, sha(good));
    assert.equal(res.json.bytes, good.length);
    assert.equal(res.json.uploadedDay, today());
    assert.equal(res.json.ayahs, 6236);
    // The file's own "#" lines, as they are written in it.
    assert.deepEqual(res.json.notice, fillerQuranLines().notice);

    const mine = await admin('GET', '/admin/api/content');
    assert.deepEqual(mine.json.quran, res.json);
    assert.deepEqual((await s.call('GET', '/api/v1/content')).json.quran, { version: 1, sha256: sha(good), bytes: good.length });
    assert.deepEqual(audit(), [{ admin_email: ADMIN_EMAIL, action: 'content.quran.upload', target_id: null, at: s.clock.t }]);
  });

  it('serves exactly the bytes that were uploaded, with the hash as ETag and a day of caching', async () => {
    const res = await s.call('GET', '/api/v1/content/quran');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'text/plain; charset=utf-8');
    assert.equal(res.headers['content-length'], String(good.length));
    assert.equal(res.headers.etag, `"${sha(good)}"`);
    assert.equal(res.headers['cache-control'], 'public, max-age=86400');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.match(res.headers['content-security-policy'], /default-src 'none'/);
    assert.equal(res.bytes.equals(good), true, 'the bytes that came back are not the bytes that went in');
    assert.equal(sha(res.bytes), sha(good));
    // And in the database: the same bytes, as a blob, with their hash.
    const rows = storedQuran();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].data.equals(good), true);
    assert.equal(rows[0].sha256, sha(good));
    assert.equal(s.db.prepare('SELECT typeof(data) AS t FROM quran_text').get().t, 'blob');
  });

  it('answers 304 to a phone that already holds the file', async () => {
    const etag = `"${sha(good)}"`;
    for (const header of [etag, `W/${etag}`, `"something-else", ${etag}`, '*']) {
      const res = await s.call('GET', '/api/v1/content/quran', { headers: { 'If-None-Match': header } });
      assert.equal(res.status, 304, header);
      assert.equal(res.bytes.length, 0);
      assert.equal(res.headers.etag, etag);
      assert.equal(res.headers['cache-control'], 'public, max-age=86400');
    }
    for (const header of ['"something-else"', sha(good), `"${sha(good).toUpperCase()}"`, '']) {
      const res = await s.call('GET', '/api/v1/content/quran', { headers: { 'If-None-Match': header } });
      assert.equal(res.status, 200, header);
      assert.equal(res.bytes.length, good.length);
    }
  });

  it('refuses every kind of wrong file with a plain sentence, and keeps the one it has', async () => {
    const lines = () => fillerQuranLines();
    const file = (change, eol) => {
      const parts = lines();
      change(parts);
      return fillerQuranFile(parts, eol);
    };
    // 0xC3 opens a two-byte letter; "(" cannot close it.
    const brokenLetter = Buffer.from(good);
    brokenLetter[5] = 0xc3;
    const wrong = [
      ['not UTF-8 (a stray byte)', Buffer.concat([good, Buffer.from([0xff, 0xfe, 0x0a])]), /^The file is not valid UTF-8 text\./],
      ['not UTF-8 (a letter cut in half)', brokenLetter, /not valid UTF-8/],
      ['not UTF-8 (another encoding)', Buffer.from(good.toString('utf8'), 'utf16le'), /not valid UTF-8|neither a "sura\|aya\|text" line/],
      ['a missing ayah', file((p) => p.ayahs.splice(100, 1)), /^Line 101 should be sura 2, aya 94, but it starts with "2\|95\|"\. An ayah is missing/],
      ['a missing first ayah', file((p) => p.ayahs.shift()), /^Line 1 should be sura 1, aya 1, but it starts with "1\|2\|"/],
      ['a missing last ayah', file((p) => p.ayahs.pop()), /^The file ends before sura 114, aya 6: it has 6,235 of the 6,236 ayah lines\./],
      ['a whole surah missing', file((p) => p.ayahs.splice(0, 7)), /^Line 1 should be sura 1, aya 1, but it starts with "2\|1\|"/],
      ['a wrong order', file((p) => { [p.ayahs[10], p.ayahs[11]] = [p.ayahs[11], p.ayahs[10]]; }), /^Line 11 should be sura 2, aya 4, but it starts with "2\|5\|"/],
      ['surahs in a wrong order', file((p) => p.ayahs.push(...p.ayahs.splice(0, 7))), /^Line 1 should be sura 1, aya 1/],
      ['a line twice', file((p) => p.ayahs.splice(50, 0, p.ayahs[50])), /^Line 52 should be sura 2, aya 45, but it starts with "2\|44\|".*doubled/],
      ['an extra ayah line at the end', file((p) => p.ayahs.push('114|7|filler one too many')), /^Line 6,237 is one ayah line too many: the text ends with sura 114, aya 6, and has exactly 6,236 ayah lines\./],
      ['an extra surah', file((p) => p.ayahs.push('115|1|filler one too many')), /^Line 6,237 is one ayah line too many/],
      ['an extra line that is no ayah line', file((p) => p.ayahs.splice(300, 0, 'a line someone added')), /^Line 301 is neither a "sura\|aya\|text" line nor a # notice line\./],
      ['an extra line after the notice', file((p) => p.notice.push('thanks for reading')), /^Line 6,247 is neither/],
      ['numbers written another way', file((p) => { p.ayahs[0] = p.ayahs[0].replace(/^1\|1\|/, '01|01|'); }), /^Line 1 should be sura 1, aya 1, but it starts with "01\|01\|"/],
      ['an empty text', file((p) => { p.ayahs[11] = '2|5|'; }), /^Line 12 \(sura 2, aya 5\) has no text\./],
      ['a text of spaces only', file((p) => { p.ayahs[6235] = '114|6|  \t '; }), /^Line 6,236 \(sura 114, aya 6\) has no text\./],
      ['no notice at all', file((p) => { p.notice = []; }), /^The file has no # notice line that names Tanzil\./],
      ['a notice that does not name Tanzil', file((p) => { p.notice = ['# A text file.', '#', '# No source is named here.']; }), /^The file has no # notice line that names Tanzil\./],
      ['Tanzil named outside the notice only', file((p) => { p.notice = ['# A text file.']; p.ayahs[0] = '1|1|filler Tanzil filler'; }), /no # notice line that names Tanzil/],
      ['the notice alone', file((p) => { p.ayahs = []; }), /^The file has no "sura\|aya\|text" line\./],
      ['an empty file', Buffer.alloc(0), /^The file is empty\.$/],
      ['some other text', Buffer.from('hello\nworld\n'), /^Line 1 is neither/],
      ['old line endings (CR alone), so the whole file is one line', fillerQuranFile(lines(), '\r'), /^The file ends before sura 1, aya 2: it has 1 of the 6,236 ayah lines\./],
    ];
    const rowsBefore = audit().length;
    for (const [name, bytes, message] of wrong) {
      const res = await upload(bytes);
      assert.equal(res.status, 400, `${name} was taken: ${res.text.slice(0, 200)}`);
      assert.equal(res.json.error, 'bad_quran_file', name);
      assert.match(res.json.message, message, name);
      assert.deepEqual(Object.keys(res.json), ['error', 'message']);
      // The sentence names a line and numbers; it never repeats what a line says.
      assert.equal(/filler|someone added|hello|thanks/.test(res.json.message), false, `${name}: the message repeats the file`);
      assert.ok(res.json.message.length < 200);
    }
    // Nothing of them was stored: the file from before is still the one, and no version was used up.
    const rows = storedQuran();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].version, version);
    assert.equal(rows[0].data.equals(good), true);
    assert.equal((await s.call('GET', '/api/v1/content')).json.quran.version, version);
    assert.equal(audit().length, rowsBefore, 'a refused file leaves no audit row');
  });

  it('refuses a file over 4 MB (413), takes one of exactly 4 MB, and wants the body labelled text/plain', async () => {
    assert.equal(QURAN_FILE_LIMIT, 4 * 1024 * 1024);
    // The stand-in with a longer notice, padded to a chosen size. It stays a complete file.
    const padded = (size) => Buffer.concat([good, Buffer.from(`#${'-'.repeat(size - good.length - 2)}\n`)]);
    assert.equal(checkQuranFile(padded(QURAN_FILE_LIMIT + 1)), null, 'only its size is wrong');

    for (const size of [QURAN_FILE_LIMIT + 1, 6 * 1024 * 1024]) {
      const res = await upload(padded(size));
      assert.equal(res.status, 413, `${size} bytes`);
      assert.equal(res.json.error, 'too_large');
      assert.equal(res.json.message, 'The file is larger than 4 MB.');
    }
    assert.equal(storedQuran()[0].version, version);

    for (const type of ['application/json', 'application/octet-stream', 'multipart/form-data; boundary=x', '']) {
      const res = await upload(good, type ? { 'Content-Type': type } : {});
      assert.equal(res.status, 415, type);
      assert.equal(res.json.error, 'bad_request');
    }
    assert.equal(storedQuran()[0].version, version);

    const atLimit = padded(QURAN_FILE_LIMIT);
    assert.equal(atLimit.length, QURAN_FILE_LIMIT);
    const res = await upload(atLimit, { 'Content-Type': 'text/plain; charset=utf-8' });
    version++;
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.bytes, QURAN_FILE_LIMIT);
    assert.equal(res.json.version, version);
    assert.equal((await s.call('GET', '/api/v1/content/quran')).bytes.equals(atLimit), true);
  });

  it('keeps a byte-order mark and Windows line endings exactly as they came', async () => {
    const windows = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), fillerQuranFile(fillerQuranLines(), '\r\n')]);
    const res = await upload(windows);
    version++;
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.sha256, sha(windows));
    assert.equal(res.json.bytes, windows.length);
    // The notice is shown without the line endings; in the stored bytes they stay.
    assert.deepEqual(res.json.notice, fillerQuranLines().notice);
    const back = await s.call('GET', '/api/v1/content/quran');
    assert.equal(back.bytes.equals(windows), true);
    assert.deepEqual([...back.bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.equal(back.bytes.includes(Buffer.from('\r\n')), true);
    assert.equal(back.headers.etag, `"${sha(windows)}"`);
    // The copy a phone held before is no longer current.
    assert.equal((await s.call('GET', '/api/v1/content/quran', { headers: { 'If-None-Match': `"${sha(good)}"` } })).status, 200);
  });

  it('counts the version up by one with each upload, also for the same file and after a delete', async () => {
    assert.equal(version, 3);
    const again = await upload(good);
    version++;
    assert.equal(again.json.version, 4);
    const same = await upload(good);
    version++;
    assert.equal(same.json.version, 5, 'the same file again is still an upload');
    assert.equal(same.json.sha256, again.json.sha256);
    assert.equal(storedQuran().length, 1, 'one file is kept, the newest');

    // A day later the stored day is the day of that upload.
    s.clock.t += DAY_MS;
    await signIn();
    const rowsBefore = audit().length;
    const gone = await admin('DELETE', '/admin/api/content/quran');
    assert.equal(gone.status, 204);
    assert.equal(gone.text, '');
    assert.deepEqual(storedQuran(), []);
    assert.equal((await s.call('GET', '/api/v1/content')).json.quran, null);
    assert.equal((await s.call('GET', '/api/v1/content/quran')).status, 404);
    assert.equal((await s.call('GET', '/api/v1/content/quran', { headers: { 'If-None-Match': `"${sha(good)}"` } })).status, 404, 'a deleted file is not "unchanged"');
    assert.equal((await admin('GET', '/admin/api/content')).json.quran, null);
    assert.equal((await admin('DELETE', '/admin/api/content/quran')).status, 404);

    const back = await upload(good);
    version++;
    assert.equal(back.status, 200);
    assert.equal(back.json.version, 6, 'the count does not start again after a delete');
    assert.equal(back.json.uploadedDay, today());
    assert.deepEqual(audit().slice(rowsBefore).map((row) => [row.admin_email, row.action, row.target_id]), [
      [ADMIN_EMAIL, 'content.quran.delete', null],
      [ADMIN_EMAIL, 'content.quran.upload', null],
    ]);
    assert.equal(audit().filter((row) => row.action === 'content.quran.upload').length, version);
  });

  it('gives the three app routes to the app origins only (CORS), like the rest of the API', async () => {
    const routes = ['/api/v1/content', '/api/v1/content/quran', '/api/v1/content/facts'];
    for (const target of routes) {
      for (const origin of [`https://${APP}`, 'https://localhost', 'capacitor://localhost']) {
        const res = await s.call('GET', target, { headers: { Origin: origin } });
        assert.equal(res.status, 200, target);
        assert.equal(res.headers['access-control-allow-origin'], origin);
        assert.match(res.headers.vary, /Origin/);
        assert.equal(res.headers['access-control-allow-credentials'], undefined);
        const pre = await s.call('OPTIONS', target, { headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } });
        assert.equal(pre.status, 204);
        assert.equal(pre.headers['access-control-allow-origin'], origin);
      }
      for (const origin of ['https://evil.example', `http://${APP}`, `https://${ADMIN}`, 'null', '*']) {
        const res = await s.call('GET', target, { headers: { Origin: origin } });
        assert.equal(res.headers['access-control-allow-origin'], undefined, `${target} ${origin}`);
        assert.equal((await s.call('OPTIONS', target, { headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } })).status, 403);
      }
      assert.equal((await s.call('GET', target)).headers['access-control-allow-origin'], undefined);
    }
  });

  it('reads no token and stores nothing about the caller on the app routes', async () => {
    const person = await s.signUp('reader@example.com');
    const seenBefore = s.db.prepare('SELECT last_seen_day FROM accounts WHERE id = ?').get(person.id).last_seen_day;
    s.clock.t += DAY_MS;
    const ip = '198.51.100.77';
    const rows = () => s.db.prepare('SELECT (SELECT COUNT(*) FROM audit) AS audit, (SELECT COUNT(*) FROM sessions) AS sessions').get();
    const before = { ...rows() };
    for (const target of ['/api/v1/content', '/api/v1/content/quran', '/api/v1/content/facts']) {
      // With a good token, a bad one and none: the same answer, because the token is not looked at.
      const plain = await s.call('GET', target, { ip });
      const signed = await s.call('GET', target, { ip, token: person.token });
      const forged = await s.call('GET', target, { ip, token: randomBytes(32).toString('base64url') });
      assert.equal(plain.status, 200);
      assert.equal(signed.status, 200);
      assert.equal(forged.status, 200);
      assert.equal(signed.bytes.equals(plain.bytes), true);
      assert.equal(forged.bytes.equals(plain.bytes), true);
    }
    assert.deepEqual({ ...rows() }, before);
    // Not even "this account was seen today".
    assert.equal(s.db.prepare('SELECT last_seen_day FROM accounts WHERE id = ?').get(person.id).last_seen_day, seenBefore);
    assert.equal(s.logs.join('\n').includes(ip), false);
    // The app side can only read: there is no way to put a file from there.
    for (const [method, target] of [['PUT', '/api/v1/content/quran'], ['DELETE', '/api/v1/content/quran'], ['POST', '/api/v1/content/facts'], ['POST', '/api/v1/content']]) {
      const res = await s.call(method, target, { raw: '1|1|filler', headers: TEXT });
      assert.equal(res.status, 405, `${method} ${target}`);
      assert.equal(res.headers.allow, 'GET');
    }
  });
});

// A made-up sentence in each language, as an owner might type one. None of it is a religious text.
const SAMPLE = {
  ar: 'نص تجريبي للاختبار',
  fr: 'Une phrase d’essai, écrite pour les tests.',
  en: 'A sentence written for the tests.',
};

describe('content: daily facts', () => {
  let s;
  const { admin, signIn, today, audit } = tools(() => s);
  const add = (body) => admin('POST', '/admin/api/content/facts', { body });
  const patch = (id, body) => admin('PATCH', `/admin/api/content/facts/${id}`, { body });
  const drop = (id) => admin('DELETE', `/admin/api/content/facts/${id}`);
  const shown = async () => (await s.call('GET', '/api/v1/content/facts')).json;
  const versions = async () => [(await s.call('GET', '/api/v1/content')).json.facts.version, (await shown()).version, (await admin('GET', '/admin/api/content')).json.facts.version];
  const stored = () => s.db.prepare('SELECT id, status FROM facts ORDER BY id').all().map((row) => `${row.id}:${row.status}`);
  let draft;
  let live;

  before(async () => {
    s = await startApp();
    await signIn();
  });
  after(() => s.close());

  it('adds a fact as a draft: 201, kept as typed, and the app does not see it', async () => {
    const res = await add({ ar: `  ${SAMPLE.ar}\r\n`, en: SAMPLE.en, source: '  A book, page 12  ', status: 'draft', extra: 'ignored' });
    assert.equal(res.status, 201, res.text);
    assert.deepEqual(Object.keys(res.json), ['id', 'status', 'ar', 'fr', 'en', 'source', 'createdDay', 'updatedDay']);
    // Spaces around a text are dropped; a language that was not sent is an empty text.
    assert.deepEqual(res.json, { id: 1, status: 'draft', ar: SAMPLE.ar, fr: '', en: SAMPLE.en, source: 'A book, page 12', createdDay: today(), updatedDay: today() });
    draft = res.json;

    assert.deepEqual(await shown(), { version: 0, facts: [] });
    assert.deepEqual((await s.call('GET', '/api/v1/content')).json.facts, { version: 0, count: 0 });
    assert.deepEqual((await admin('GET', '/admin/api/content')).json.facts, { total: 1, published: 0, drafts: 1, version: 0 });
    assert.deepEqual(audit(), [{ admin_email: ADMIN_EMAIL, action: 'content.fact.create', target_id: '1', at: s.clock.t }]);
  });

  it('checks the source, the texts and the status, and stores nothing from a body with one bad part', async () => {
    const good = { ar: SAMPLE.ar, fr: SAMPLE.fr, en: SAMPLE.en, source: 'A book, page 12', status: 'draft' };
    const without = (key) => Object.fromEntries(Object.entries(good).filter(([name]) => name !== key));
    const bads = [
      // The source is needed: 3 to 300 characters, one line.
      without('source'), { ...good, source: '' }, { ...good, source: '   ' }, { ...good, source: 'ab' }, { ...good, source: ' ab ' }, { ...good, source: 'x'.repeat(301) },
      { ...good, source: 42 }, { ...good, source: null }, { ...good, source: ['A book'] }, { ...good, source: 'A book\npage 12' }, { ...good, source: 'A book\u0000' },
      // At least one language, and each at most 700 characters of plain text.
      { source: good.source, status: 'draft' }, { ar: '', fr: '   ', en: '\n', source: good.source, status: 'draft' },
      { ...good, ar: 'ا'.repeat(701) }, { ...good, fr: 'é'.repeat(701) }, { ...good, en: 'x'.repeat(701) }, { ...good, en: 'x'.repeat(5000) },
      { ...good, ar: 7 }, { ...good, fr: null }, { ...good, en: { text: 'x' } }, { ...good, en: ['x'] }, { ...good, en: true },
      { ...good, en: 'a bell\u0007' }, { ...good, fr: 'escape\u001b[31m' }, { ...good, ar: 'nul\u0000' }, { ...good, en: 'half a letter \ud83d' },
      // draft or published, nothing else, and it must be said.
      without('status'), { ...good, status: 'live' }, { ...good, status: '' }, { ...good, status: true }, { ...good, status: 'Published' },
    ];
    for (const body of bads) {
      const res = await add(body);
      assert.equal(res.status, 400, `accepted ${JSON.stringify(body).slice(0, 120)}`);
      assert.equal(res.json.error, 'bad_request');
      assert.equal(typeof res.json.message, 'string');
    }
    assert.equal((await admin('POST', '/admin/api/content/facts', { raw: 'source=a+book', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 415);
    assert.equal((await admin('POST', '/admin/api/content/facts', { raw: '{', headers: { 'Content-Type': 'application/json' } })).status, 400);
    assert.deepEqual(stored(), ['1:draft']);
    assert.equal(audit().length, 1);

    // The edges themselves are fine: 700 characters (also of two-unit symbols), 3 and 300 for the source, line breaks in a text.
    const edge = await add({ ar: 'ا'.repeat(700), fr: '😀'.repeat(700), en: 'first line\nsecond line\ttabbed', source: 'abc', status: 'draft' });
    assert.equal(edge.status, 201, edge.text);
    assert.equal(edge.json.en, 'first line\nsecond line\ttabbed');
    assert.equal(Array.from(edge.json.fr).length, 700);
    assert.equal((await patch(edge.json.id, { source: 'x'.repeat(300) })).status, 200);
    assert.equal((await drop(edge.json.id)).status, 204);
  });

  it('publishes a fact: now the app gets it, with its source, and the version goes up', async () => {
    assert.deepEqual(await versions(), [0, 0, 0]);
    const before = await s.call('GET', '/api/v1/content/facts');
    const res = await patch(draft.id, { status: 'published' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { ...draft, status: 'published' });
    assert.deepEqual(await versions(), [1, 1, 1]);

    const facts = await s.call('GET', '/api/v1/content/facts');
    assert.equal(facts.status, 200);
    assert.match(facts.headers['content-type'], /^application\/json/);
    assert.deepEqual(facts.json, { version: 1, facts: [{ id: 1, ar: SAMPLE.ar, fr: '', en: SAMPLE.en, source: 'A book, page 12' }] });
    assert.deepEqual(Object.keys(facts.json.facts[0]), ['id', 'ar', 'fr', 'en', 'source'], 'no status, no days');
    assert.deepEqual((await s.call('GET', '/api/v1/content')).json.facts, { version: 1, count: 1 });

    // The ETag follows what is published, and a phone that holds this list is told "not changed".
    assert.match(facts.headers.etag, /^"[0-9a-f]{32}"$/);
    assert.notEqual(facts.headers.etag, before.headers.etag);
    assert.equal(facts.headers['cache-control'], 'no-cache');
    const again = await s.call('GET', '/api/v1/content/facts', { headers: { 'If-None-Match': facts.headers.etag } });
    assert.equal(again.status, 304);
    assert.equal(again.text, '');
    assert.equal(again.headers.etag, facts.headers.etag);
    assert.equal((await s.call('GET', '/api/v1/content/facts', { headers: { 'If-None-Match': before.headers.etag } })).status, 200);

    // A new fact can be published in the same step in which it is added.
    const made = await add({ fr: SAMPLE.fr, source: 'Un livre, page 3', status: 'published' });
    assert.equal(made.status, 201);
    live = made.json;
    assert.deepEqual(await versions(), [2, 2, 2]);
    assert.deepEqual((await shown()).facts.map((f) => f.id), [1, live.id], 'oldest first');
  });

  it('counts the version up on every change to a published fact, and on no change to a draft', async () => {
    // A draft: add, edit, delete. The app's list is the same, so is the version.
    const quiet = (await add({ en: 'Draft only.', source: 'Notes', status: 'draft' })).json;
    assert.equal((await patch(quiet.id, { en: 'Draft only, edited.', fr: 'Brouillon.', source: 'Other notes' })).status, 200);
    assert.deepEqual(await versions(), [2, 2, 2]);
    const etag = (await s.call('GET', '/api/v1/content/facts')).headers.etag;

    // A published fact: edit (3), saving it unchanged (still 3), unpublish (4), publish again (5), delete (6).
    const edited = await patch(live.id, { fr: `${SAMPLE.fr} Modifiée.`, en: SAMPLE.en });
    assert.equal(edited.status, 200);
    assert.equal(edited.json.fr, `${SAMPLE.fr} Modifiée.`);
    assert.equal(edited.json.en, SAMPLE.en);
    assert.equal(edited.json.source, live.source, 'a field that was not sent stays');
    assert.deepEqual(await versions(), [3, 3, 3]);
    assert.notEqual((await s.call('GET', '/api/v1/content/facts')).headers.etag, etag);

    const rowsBefore = audit().length;
    const same = await patch(live.id, { fr: `${SAMPLE.fr} Modifiée.`, status: 'published' });
    assert.equal(same.status, 200);
    assert.deepEqual(same.json, edited.json);
    assert.deepEqual(await versions(), [3, 3, 3]);
    assert.equal(audit().length, rowsBefore, 'saving a fact as it is leaves no trace');

    assert.equal((await patch(live.id, { status: 'draft' })).json.status, 'draft');
    assert.deepEqual(await versions(), [4, 4, 4]);
    assert.deepEqual((await shown()).facts.map((f) => f.id), [1]);
    assert.equal((await patch(live.id, { status: 'published' })).json.status, 'published');
    assert.deepEqual(await versions(), [5, 5, 5]);

    assert.equal((await drop(live.id)).status, 204);
    assert.deepEqual(await versions(), [6, 6, 6]);
    assert.deepEqual((await shown()).facts.map((f) => f.id), [1]);
    assert.equal((await drop(live.id)).status, 404);

    assert.equal((await drop(quiet.id)).status, 204);
    assert.deepEqual(await versions(), [6, 6, 6]);

    // The day of the last change is kept, to the day.
    s.clock.t += DAY_MS;
    await signIn();
    const later = await patch(draft.id, { source: 'A book, page 13' });
    assert.equal(later.json.updatedDay, today());
    assert.notEqual(later.json.createdDay, today());
    assert.deepEqual(await versions(), [7, 7, 7]);
    assert.equal((await shown()).facts[0].source, 'A book, page 13');
  });

  it('never gives a draft to the app', async () => {
    const secret = (await add({ ar: 'مسودة فقط', fr: 'Brouillon caché', en: 'Hidden draft text', source: 'Unchecked source', status: 'draft' })).json;
    const wasLive = (await add({ en: 'Shown, then taken back', source: 'Taken back source', status: 'published' })).json;
    assert.equal((await shown()).facts.some((f) => f.id === wasLive.id), true);
    assert.equal((await patch(wasLive.id, { status: 'draft' })).status, 200);

    for (const target of ['/api/v1/content', '/api/v1/content/facts']) {
      const res = await s.call('GET', target);
      for (const word of ['مسودة', 'Brouillon caché', 'Hidden draft', 'Unchecked source', 'taken back', 'Taken back source', 'draft']) {
        assert.equal(res.text.includes(word), false, `${target} holds "${word}"`);
      }
    }
    assert.deepEqual((await shown()).facts.map((f) => f.id), [1]);
    assert.equal((await s.call('GET', '/api/v1/content')).json.facts.count, 1);
    // An edit of the draft still does not show, and a fact's own address does not exist for the app.
    await patch(secret.id, { en: 'Hidden draft text, edited' });
    assert.equal((await s.call('GET', '/api/v1/content/facts')).text.includes('Hidden'), false);
    assert.equal((await s.call('GET', `/api/v1/content/facts/${secret.id}`)).status, 404);
    assert.equal((await drop(secret.id)).status, 204);
    assert.equal((await drop(wasLive.id)).status, 204);
  });

  it('changes any field of a fact, refuses a change that leaves no text, and answers 404 for a fact that is not there', async () => {
    const f = (await add({ en: 'One language.', source: 'Notes', status: 'draft' })).json;
    assert.equal((await patch(f.id, {})).status, 400, 'nothing to change');
    assert.equal((await patch(f.id, { unknown: 1 })).status, 400);
    assert.equal((await patch(f.id, { en: '' })).status, 400, 'the last text cannot be emptied');
    assert.equal((await patch(f.id, { en: '  ', source: 'New notes' })).status, 400);
    assert.equal((await patch(f.id, { status: 'gone' })).status, 400);
    assert.equal((await patch(f.id, { source: 'ab' })).status, 400);
    assert.equal((await patch(f.id, { fr: 'x'.repeat(701) })).status, 400);
    assert.deepEqual((await admin('GET', '/admin/api/content/facts')).json.items.find((item) => item.id === f.id), f, 'none of it was stored');

    // The text can move to another language in one step.
    const moved = await patch(f.id, { en: '', fr: 'Une seule langue.' });
    assert.equal(moved.status, 200);
    assert.deepEqual([moved.json.ar, moved.json.fr, moved.json.en], ['', 'Une seule langue.', '']);

    for (const id of ['999999', '0', '-1', 'abc', '1.5', '1e3', '01', '99999999999999999999']) {
      assert.equal((await patch(id, { status: 'published' })).status, 404, id);
      assert.equal((await drop(id)).status, 404, id);
    }
    assert.equal((await drop(f.id)).status, 204);
  });

  it('keeps a text with HTML in it as plain text', async () => {
    const html = '<b>bold</b> <script>alert(1)</script> <img src=x onerror=alert(2)> &amp;';
    const res = await add({ en: html, source: '<i>source</i>', status: 'published' });
    assert.equal(res.status, 201);
    assert.equal(res.json.en, html);
    const facts = await s.call('GET', '/api/v1/content/facts');
    assert.equal(facts.json.facts.at(-1).en, html);
    assert.equal(facts.json.facts.at(-1).source, '<i>source</i>');
    // It travels as JSON, never as a page, and may not be sniffed as one.
    assert.match(facts.headers['content-type'], /^application\/json/);
    assert.equal(facts.headers['x-content-type-options'], 'nosniff');
    assert.match(facts.headers['content-security-policy'], /default-src 'none'/);
    assert.equal((await drop(res.json.id)).status, 204);
  });

  it('writes each change to the audit log with the id of the fact and never its text', async () => {
    const made = (await add({ ar: 'نص سري للسجل', en: 'Log test sentence', source: 'Log test source', status: 'draft' })).json;
    await patch(made.id, { en: 'Log test sentence, edited' });
    await patch(made.id, { status: 'published' });
    await drop(made.id);
    const rows = audit().slice(-4);
    assert.deepEqual(rows.map((row) => [row.admin_email, row.action, row.target_id]), [
      [ADMIN_EMAIL, 'content.fact.create', String(made.id)],
      [ADMIN_EMAIL, 'content.fact.update', String(made.id)],
      [ADMIN_EMAIL, 'content.fact.update', String(made.id)],
      [ADMIN_EMAIL, 'content.fact.delete', String(made.id)],
    ]);
    // The whole log, as the database holds it and as the dashboard is given it.
    const table = JSON.stringify(s.db.prepare('SELECT * FROM audit').all());
    const api = (await admin('GET', '/admin/api/audit')).text;
    for (const text of [table, api]) {
      for (const word of ['نص', 'Log test', 'sentence', SAMPLE.ar, SAMPLE.en, 'A book', 'Notes', 'page 1']) {
        assert.equal(text.includes(word), false, `the audit log holds "${word}"`);
      }
    }
    assert.deepEqual(Object.keys((await admin('GET', '/admin/api/audit')).json.items[0]), ['id', 'at', 'admin', 'action', 'targetId']);
    assert.deepEqual(s.db.prepare('PRAGMA table_info(audit)').all().map((c) => c.name), ['id', 'at', 'admin_email', 'action', 'target_id']);
    // A fact that was refused, or not found, left no row.
    const count = audit().length;
    await add({ en: 'No source', status: 'draft' });
    await patch(999999, { status: 'published' });
    await drop(999999);
    assert.equal(audit().length, count);
  });
});

describe('content: the list of facts and its limit', () => {
  let s;
  const { admin, signIn } = tools(() => s);
  before(async () => {
    s = await startApp();
    await signIn();
  });
  after(() => s.close());

  it('lists facts 50 to a page, newest first, with a status filter', async () => {
    const insert = s.db.prepare("INSERT INTO facts (status, ar, fr, en, source, created_day, updated_day) VALUES (?, '', '', ?, 'Made for the list test', '2026-12-01', '2026-12-02')");
    s.db.exec('BEGIN');
    for (let i = 1; i <= 120; i++) insert.run(i % 4 === 0 ? 'published' : 'draft', `List fact ${i}`);
    s.db.exec('COMMIT');

    const first = await admin('GET', '/admin/api/content/facts');
    assert.equal(first.status, 200);
    assert.deepEqual(Object.keys(first.json), ['items', 'page', 'pages', 'total', 'pageSize']);
    assert.equal(first.json.items.length, 50);
    assert.deepEqual([first.json.page, first.json.pages, first.json.total, first.json.pageSize], [1, 3, 120, 50]);
    assert.deepEqual(Object.keys(first.json.items[0]), ['id', 'status', 'ar', 'fr', 'en', 'source', 'createdDay', 'updatedDay']);
    assert.deepEqual(first.json.items[0], { id: 120, status: 'published', ar: '', fr: '', en: 'List fact 120', source: 'Made for the list test', createdDay: '2026-12-01', updatedDay: '2026-12-02' });
    assert.equal(first.headers['cache-control'], 'no-store');

    // Walking the pages gives every fact exactly once, newest first.
    const seen = [];
    for (let page = 1; page <= 3; page++) seen.push(...(await admin('GET', `/admin/api/content/facts?page=${page}`)).json.items.map((item) => item.id));
    assert.deepEqual(seen, Array.from({ length: 120 }, (_, i) => 120 - i));
    assert.deepEqual((await admin('GET', '/admin/api/content/facts?page=4')).json.items, []);

    const published = await admin('GET', '/admin/api/content/facts?status=published');
    assert.equal(published.json.total, 30);
    assert.ok(published.json.items.every((item) => item.status === 'published'));
    const drafts = await admin('GET', '/admin/api/content/facts?status=draft&page=2');
    assert.equal(drafts.json.total, 90);
    assert.equal(drafts.json.items.length, 40);
    assert.ok(drafts.json.items.every((item) => item.status === 'draft'));
    assert.deepEqual((await admin('GET', '/admin/api/content')).json.facts, { total: 120, published: 30, drafts: 90, version: 0 });

    for (const query of ['status=all', 'status=Draft', 'page=0', 'page=abc', 'page=-1', `status=${encodeURIComponent("' OR 1=1 --")}`]) {
      assert.equal((await admin('GET', `/admin/api/content/facts?${query}`)).status, 400, query);
    }
    // The app gets the published ones only, oldest first.
    const shown = (await s.call('GET', '/api/v1/content/facts')).json.facts;
    assert.deepEqual(shown.map((f) => f.id), Array.from({ length: 30 }, (_, i) => (i + 1) * 4));
  });

  it('holds at most 2,000 facts', async () => {
    const insert = s.db.prepare("INSERT INTO facts (status, ar, fr, en, source, created_day, updated_day) VALUES ('draft', '', '', 'Filler fact', 'Made for the limit test', '2026-12-01', '2026-12-01')");
    s.db.exec('BEGIN');
    for (let i = 120; i < 1999; i++) insert.run();
    s.db.exec('COMMIT');
    const body = { en: 'One more.', source: 'The limit test', status: 'draft' };

    const last = await admin('POST', '/admin/api/content/facts', { body });
    assert.equal(last.status, 201, 'the 2,000th fact is fine');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM facts').get().n, 2000);

    const over = await admin('POST', '/admin/api/content/facts', { body: { ...body, status: 'published' } });
    assert.equal(over.status, 409);
    assert.equal(over.json.error, 'conflict');
    assert.match(over.json.message, /2,000 facts already/);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM facts').get().n, 2000);
    assert.equal((await s.call('GET', '/api/v1/content')).json.facts.version, 0, 'a refused fact changes no version');

    // Editing still works at the limit, and deleting one makes room for one.
    assert.equal((await admin('PATCH', `/admin/api/content/facts/${last.json.id}`, { body: { en: 'Edited at the limit.' } })).status, 200);
    assert.equal((await admin('DELETE', `/admin/api/content/facts/${last.json.id}`)).status, 204);
    assert.equal((await admin('POST', '/admin/api/content/facts', { body })).status, 201);
    assert.equal((await admin('POST', '/admin/api/content/facts', { body })).status, 409);
  });
});

describe('content: who may come in', () => {
  let s;
  let cookie;
  let factId;
  const { admin, signIn, upload, audit, storedQuran } = tools(() => s);
  const good = fillerQuranFile();
  const fact = { en: 'A fact for the door tests.', source: 'Notes', status: 'published' };
  // Every route of the owner's side, with a body that would be taken from an admin.
  const routes = () => [
    ['GET', '/admin/api/content'],
    ['PUT', '/admin/api/content/quran', { raw: good, headers: TEXT }],
    ['DELETE', '/admin/api/content/quran'],
    ['GET', '/admin/api/content/facts'],
    ['POST', '/admin/api/content/facts', { body: fact }],
    ['PATCH', `/admin/api/content/facts/${factId}`, { body: { status: 'draft' } }],
    ['DELETE', `/admin/api/content/facts/${factId}`],
  ];
  const state = () => JSON.stringify([storedQuran().map((row) => [row.version, row.sha256]), s.db.prepare('SELECT * FROM facts').all(), s.db.prepare('SELECT * FROM content_versions').all(), audit().length]);

  before(async () => {
    s = await startApp();
    cookie = await signIn();
    assert.equal((await upload(good)).status, 200);
    factId = (await admin('POST', '/admin/api/content/facts', { body: fact })).json.id;
  });
  after(() => s.close());

  it('lets nobody read or change the content without an admin session', async () => {
    const before = state();
    const person = await s.signUp('not-admin@example.com');
    const doors = [
      {},
      { cookie: `__Secure-wirdi_admin=${randomBytes(32).toString('base64url')}` },
      { cookie: '__Secure-wirdi_admin=' },
      // An app token is not an admin session, as a bearer token or dressed up as the cookie.
      { token: person.token },
      { cookie: `__Secure-wirdi_admin=${person.token}` },
    ];
    for (const door of doors) {
      for (const [method, target, options = {}] of routes()) {
        const res = await s.call(method, target, { host: 'admin', ...options, ...door });
        assert.equal(res.status, 401, `${method} ${target} ${JSON.stringify(door).slice(0, 40)}`);
        assert.equal(res.json.error, 'unauthorized');
        assert.equal(/Tanzil|door tests|sha256/.test(res.text), false);
      }
    }
    assert.equal(state(), before, 'something was changed without a session');

    // A session that was signed out is no session either.
    const other = cookieOf(await s.call('POST', '/admin/api/login', { host: 'admin', ip: freshAddress(), body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } }));
    assert.equal((await s.call('POST', '/admin/api/logout', { host: 'admin', cookie: other })).status, 204);
    assert.equal((await s.call('PUT', '/admin/api/content/quran', { host: 'admin', cookie: other, raw: good, headers: TEXT })).status, 401);
    assert.equal(storedQuran()[0].version, 1);
  });

  it('refuses a change that comes from another site, also with the cookie', async () => {
    const before = state();
    for (const headers of [{ Origin: 'https://evil.example' }, { Origin: `https://${APP}` }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }]) {
      for (const [method, target, options = {}] of routes().filter(([m]) => m !== 'GET')) {
        const res = await admin(method, target, { ...options, headers: { ...options.headers, ...headers } });
        assert.equal(res.status, 403, `${method} ${target} ${JSON.stringify(headers)}`);
        assert.equal(res.json.error, 'forbidden');
      }
    }
    assert.equal(state(), before);
    // From the dashboard's own pages it goes through.
    const own = await admin('PUT', '/admin/api/content/quran', { raw: good, headers: { ...TEXT, Origin: `https://${ADMIN}`, 'Sec-Fetch-Site': 'same-origin' } });
    assert.equal(own.status, 200);
    assert.equal(own.json.version, 2);
  });

  it('keeps each side on its own host: the app routes on the app host, the owner routes on the admin host', async () => {
    // The app's three routes do not exist on the admin host, with or without the cookie.
    for (const target of ['/api/v1/content', '/api/v1/content/quran', '/api/v1/content/facts']) {
      assert.equal((await s.call('GET', target, { host: 'app' })).status, 200, target);
      for (const options of [{ host: 'admin' }, { host: 'admin', cookie }]) {
        const res = await s.call('GET', target, options);
        assert.equal(res.status, 404, target);
        assert.equal(res.text, 'Not found');
      }
    }
    // The owner's routes do not exist on the app host, even with a good cookie.
    const before = state();
    for (const [method, target, options = {}] of routes()) {
      const res = await s.call(method, target, { ...options, host: 'app', cookie });
      assert.equal(res.status, 404, `${method} ${target}`);
      assert.equal(res.text, 'Not found');
    }
    assert.equal(state(), before);
    // Any other host name has neither.
    for (const host of ['evil.example', `x.${APP}`, `${ADMIN}.evil.example`, 'localhost', '']) {
      for (const target of ['/api/v1/content', '/api/v1/content/quran', '/api/v1/content/facts', '/admin/api/content', '/admin/api/content/facts']) {
        const res = await s.call('GET', target, { host, cookie });
        assert.equal(res.status, 404, `${host || '(empty)'} ${target}`);
        assert.equal(res.text, 'Not found');
      }
    }
    // The owner's side answers no other web origin at all.
    for (const target of ['/admin/api/content', '/admin/api/content/facts']) {
      const res = await admin('GET', target, { headers: { Origin: `https://${APP}` } });
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    }
    for (const [method, target] of [['POST', '/admin/api/content'], ['GET', '/admin/api/content/quran'], ['PUT', '/admin/api/content/facts'], ['GET', `/admin/api/content/facts/${factId}`]]) {
      assert.equal((await admin(method, target)).status, 405, `${method} ${target}`);
    }
  });
});

describe('content: what the app is told about the switches', () => {
  it('mirrors ALLOW_SIGNUP and ALLOW_SHARING in GET /api/v1/content', async () => {
    for (const [options, signup, sharing] of [[{}, true, false], [{ allowSharing: true }, true, true], [{ allowSignup: false }, false, false], [{ allowSignup: false, allowSharing: true }, false, true]]) {
      const s = await startApp(options);
      try {
        const res = await s.call('GET', '/api/v1/content');
        assert.deepEqual(res.json, { quran: null, facts: { version: 0, count: 0 }, signup, sharing }, JSON.stringify(options));
      } finally {
        await s.close();
      }
    }
  });

  it('reads ALLOW_SHARING from the environment, off unless it is switched on', () => {
    assert.equal(fromEnv({}).allowSharing, false);
    assert.equal(fromEnv({ ALLOW_SHARING: '' }).allowSharing, false);
    assert.equal(fromEnv({ ALLOW_SHARING: '0' }).allowSharing, false);
    assert.equal(fromEnv({ ALLOW_SHARING: 'off' }).allowSharing, false);
    assert.equal(fromEnv({ ALLOW_SHARING: '1' }).allowSharing, true);
    assert.equal(fromEnv({}).allowSignup, true);
  });
});

describe('content: a database made before the content tables', () => {
  const TABLES = ['quran_text', 'facts', 'content_versions'];
  const shape = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => `${c.name} ${c.type} notnull=${c.notnull} default=${c.dflt_value} pk=${c.pk}`);
  const tablesOf = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('quran_text', 'facts', 'content_versions') ORDER BY name").all().map((row) => row.name);

  it('gets the tables for the Quran text and the facts on start, empty, and keeps what it held', async () => {
    // The last release: accounts, backups, shared progress, an admin, but none of the content tables.
    const first = await startApp({ allowSharing: true });
    const { dataDir } = first;
    const person = await first.signUp('early@example.com', { shareProgress: true, shareConsent: true });
    await first.call('PUT', '/api/v1/backup', { token: person.token, body: { data: Buffer.from('sealed by the phone').toString('base64'), baseVersion: 0 } });
    await first.call('PUT', '/api/v1/progress', { token: person.token, body: { streak: 4, days: [{ day: '2026-12-20', prayers: 5, onTime: 5, pages: 2, adhkar: 1, tasbih: 33 }] } });
    await addAdmin(first.app.store, ADMIN_EMAIL, ADMIN_PASSWORD, first.clock.t);
    await first.app.close();
    const old = new DatabaseSync(path.join(dataDir, 'wirdi.db'));
    for (const table of TABLES) old.exec(`DROP TABLE ${table}`);
    assert.deepEqual(tablesOf(old), []);
    old.close();

    let s = await startApp({ dataDir, allowSharing: true });
    try {
      assert.deepEqual(tablesOf(s.db), ['content_versions', 'facts', 'quran_text']);
      for (const table of TABLES) assert.equal(s.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
      assert.deepEqual((await s.call('GET', '/api/v1/content')).json, { quran: null, facts: { version: 0, count: 0 }, signup: true, sharing: true });

      // What was there is as it was.
      const me = await s.call('GET', '/api/v1/account', { token: person.token });
      assert.equal(me.status, 200);
      assert.equal(me.json.account.shareProgress, true);
      assert.deepEqual(me.json.account.backup, { version: 1, bytes: 19, at: '2026-12-20' });
      assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM progress WHERE account_id = ?').get(person.id).n, 1);

      // The new part works on it. (The admin was made before the upgrade; only the sign-in is new.)
      const signedIn = await s.call('POST', '/admin/api/login', { host: 'admin', ip: freshAddress(), body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
      assert.equal(signedIn.status, 204);
      const cookie = cookieOf(signedIn);
      const good = fillerQuranFile();
      const up = await s.call('PUT', '/admin/api/content/quran', { host: 'admin', cookie, raw: good, headers: TEXT });
      assert.equal(up.status, 200, up.text);
      assert.equal(up.json.version, 1);
      const made = await s.call('POST', '/admin/api/content/facts', { host: 'admin', cookie, body: { en: SAMPLE.en, source: 'Notes', status: 'published' } });
      assert.equal(made.status, 201);
      assert.throws(() => s.db.prepare("INSERT INTO facts (status, source, created_day, updated_day) VALUES ('live', 'x', '2026-12-20', '2026-12-20')").run(), /CHECK|constraint/i);
      assert.throws(() => s.db.prepare("INSERT INTO quran_text (id, version, sha256, uploaded_day, data) VALUES (2, 1, 'x', '2026-12-20', x'00')").run(), /CHECK|constraint/i);

      // The same tables as a database that was made new today.
      const fresh = await startApp();
      try {
        for (const table of TABLES) assert.deepEqual(shape(s.db, table), shape(fresh.db, table), table);
      } finally {
        await fresh.close();
      }

      // A second start changes nothing and loses nothing.
      await s.app.close();
      s = await startApp({ dataDir, allowSharing: true });
      assert.equal((await s.call('GET', '/api/v1/content/quran')).bytes.equals(good), true);
      assert.deepEqual((await s.call('GET', '/api/v1/content')).json, { quran: { version: 1, sha256: sha(good), bytes: good.length }, facts: { version: 1, count: 1 }, signup: true, sharing: true });
    } finally {
      await s.close();
    }
  });
});
