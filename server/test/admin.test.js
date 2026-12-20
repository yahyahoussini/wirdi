// The admin side: who may come in, what the numbers say, what can be changed, and the trail it leaves.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { startApp, freshAddress, randomKey, ADMIN, DAY_MS } from './helpers.js';
import { addAdmin } from '../src/admin.js';

const HOUR = 3600 * 1000;
const ADMIN_EMAIL = 'boss@example.com';
const ADMIN_PASSWORD = 'a very long admin password';
const cookieOf = (res) => String(res.headers['set-cookie'][0]).split(';')[0];

describe('admin', () => {
  let s;
  let cookie;
  const admin = (method, target, options = {}) => s.call(method, target, { host: 'admin', cookie, ...options });
  const login = (email, password, options = {}) => s.call('POST', '/admin/api/login', { host: 'admin', ip: freshAddress(), body: { email, password }, ...options });
  const auditRows = () => s.db.prepare('SELECT admin_email, action, target_id, at FROM audit ORDER BY id').all().map((row) => ({ ...row }));

  before(async () => {
    s = await startApp();
    await addAdmin(s.app.store, ADMIN_EMAIL, ADMIN_PASSWORD, s.clock.t);
  });
  after(() => s.close());

  it('has no admin unless one was made by hand', async () => {
    const empty = await startApp();
    try {
      assert.equal(empty.db.prepare('SELECT COUNT(*) AS n FROM admins').get().n, 0);
      const res = await empty.call('POST', '/admin/api/login', { host: 'admin', body: { email: 'admin@example.com', password: 'admin admin admin' } });
      assert.equal(res.status, 401);
    } finally {
      await empty.close();
    }
  });

  it('lets nobody in without the cookie', async () => {
    for (const [method, target] of [['GET', '/admin/api/me'], ['GET', '/admin/api/overview'], ['GET', '/admin/api/accounts'], ['GET', '/admin/api/audit'],
      ['PATCH', '/admin/api/accounts/aaaaaaaaaaaaaaaaaaaaaaaa'], ['DELETE', '/admin/api/accounts/aaaaaaaaaaaaaaaaaaaaaaaa'], ['POST', '/admin/api/logout']]) {
      const res = await s.call(method, target, { host: 'admin', body: method === 'PATCH' ? { status: 'disabled' } : undefined });
      assert.equal(res.status, 401, `${method} ${target}`);
      assert.equal(res.json.error, 'unauthorized');
    }
    const forged = await s.call('GET', '/admin/api/me', { host: 'admin', cookie: `__Secure-wirdi_admin=${randomBytes(32).toString('base64url')}` });
    assert.equal(forged.status, 401);
    // An app token is not an admin session.
    const person = await s.signUp('not-admin@example.com');
    assert.equal((await s.call('GET', '/admin/api/overview', { host: 'admin', token: person.token })).status, 401);
    assert.equal((await s.call('GET', '/admin/api/overview', { host: 'admin', cookie: `__Secure-wirdi_admin=${person.token}` })).status, 401);
  });

  it('refuses a wrong password and an unknown admin in the same way', async () => {
    const wrong = await login(ADMIN_EMAIL, 'not the right password');
    const unknown = await login('stranger@example.com', 'not the right password');
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(unknown.json, wrong.json);
    assert.equal(wrong.headers['set-cookie'], undefined);
    assert.equal((await login('nope', 'x')).status, 400);
    assert.equal((await login(ADMIN_EMAIL, '')).status, 400);
  });

  it('signs in: 204 and a cookie that is HttpOnly, Secure, SameSite=Strict, for /admin/api only', async () => {
    const res = await login(ADMIN_EMAIL.toUpperCase(), ADMIN_PASSWORD);
    assert.equal(res.status, 204);
    assert.equal(res.headers['set-cookie'].length, 1);
    const line = res.headers['set-cookie'][0];
    assert.match(line, /^__Secure-wirdi_admin=[A-Za-z0-9_-]{43};/);
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/admin/api', 'Max-Age=43200']) assert.ok(line.split('; ').includes(part), `${part} missing in ${line}`);
    cookie = cookieOf(res);

    const me = await admin('GET', '/admin/api/me');
    assert.equal(me.status, 200);
    assert.deepEqual(me.json, { email: ADMIN_EMAIL });

    // Only the hash of the session token is stored, and of the password only a scrypt hash.
    const token = cookie.split('=')[1];
    const row = s.db.prepare('SELECT token_hash FROM admin_sessions').get();
    assert.deepEqual(Buffer.from(row.token_hash), createHash('sha256').update(token).digest());
    const stored = s.db.prepare('SELECT pass_salt, pass_hash FROM admins WHERE email = ?').get(ADMIN_EMAIL);
    assert.equal(stored.pass_salt.length, 16);
    assert.equal(stored.pass_hash.length, 32);
  });

  it('refuses a change that comes from another site', async () => {
    const a = await s.signUp('csrf@example.com');
    const evil = await admin('PATCH', `/admin/api/accounts/${a.id}`, { body: { status: 'disabled' }, headers: { Origin: 'https://evil.example' } });
    assert.equal(evil.status, 403);
    const cross = await admin('PATCH', `/admin/api/accounts/${a.id}`, { body: { status: 'disabled' }, headers: { 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(cross.status, 403);
    assert.equal(s.db.prepare('SELECT status FROM accounts WHERE id = ?').get(a.id).status, 'active');
    const own = await admin('PATCH', `/admin/api/accounts/${a.id}`, { body: { status: 'active' }, headers: { Origin: `https://${ADMIN}`, 'Sec-Fetch-Site': 'same-origin' } });
    assert.equal(own.status, 200);
  });

  it('shows overview numbers that match what was created', async () => {
    const o = await startApp();
    try {
      await addAdmin(o.app.store, ADMIN_EMAIL, ADMIN_PASSWORD, o.clock.t);
      const today = '2026-12-20';
      // Six accounts through the API today, three put straight into the table with older days.
      const people = [];
      for (const [email, lang, platform] of [['a1@example.com', 'ar', 'android'], ['a2@example.com', 'ar', 'android'], ['a3@example.com', 'ar', 'ios'],
        ['f1@example.com', 'fr', 'ios'], ['f2@example.com', 'fr', 'web'], ['e1@example.com', 'en', 'web']]) {
        people.push(await o.signUp(email, { lang, platform }));
      }
      const insert = o.db.prepare(`INSERT INTO accounts (id, email, auth_salt, auth_hash, kdf_salt, created_day, last_seen_day, lang, platform, status)
                                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const old = (email, created, seen, status) => insert.run(randomBytes(12).toString('hex'), email, randomBytes(16), randomBytes(32), 'ab'.repeat(16), created, seen, 'en', 'android', status);
      old('old1@example.com', '2026-12-15', '2026-12-16', 'active'); // seen in the last 7 and 30 days
      old('old2@example.com', '2026-11-25', '2026-12-01', 'disabled'); // seen in the last 30 days only
      old('old3@example.com', '2026-10-01', '2026-10-02', 'active'); // seen in neither, created outside the 30 days

      await o.call('PUT', '/api/v1/backup', { token: people[0].token, body: { data: Buffer.alloc(1000).toString('base64'), baseVersion: 0 } });
      await o.call('PUT', '/api/v1/backup', { token: people[1].token, body: { data: Buffer.alloc(234).toString('base64'), baseVersion: 0 } });

      // Five phones report today, two report yesterday.
      const pulse = (day, lang, platform, prayers, pages, adhkar) => o.call('POST', '/api/v1/pulse', { ip: freshAddress(), body: { day, lang, platform, appVersion: '2.0.0', prayers, pages, adhkar } });
      for (const args of [['ar', 'android', 5, 2, 3], ['ar', 'android', 4, 0, 2], ['ar', 'ios', 5, 20, 12], ['fr', 'ios', 3, 1, 0], ['en', 'web', 2, 0, 1]]) {
        assert.equal((await pulse(today, ...args)).status, 204);
      }
      assert.equal((await pulse('2026-12-19', 'ar', 'android', 5, 4, 2)).status, 204);
      assert.equal((await pulse('2026-12-19', 'fr', 'web', 1, 1, 1)).status, 204);

      const signedIn = await o.call('POST', '/admin/api/login', { host: 'admin', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
      const res = await o.call('GET', '/admin/api/overview', { host: 'admin', cookie: cookieOf(signedIn) });
      assert.equal(res.status, 200);
      const v = res.json;
      assert.equal(v.today, today);
      assert.deepEqual(v.accounts, { total: 9, active: 8, disabled: 1 });
      assert.deepEqual(v.seen, { last7: 7, last30: 8 });
      assert.deepEqual(v.byLang, { en: 4, fr: 2, ar: 3 });
      assert.deepEqual(v.byPlatform, { android: 5, ios: 2, web: 2 });
      assert.deepEqual(v.backups, { count: 2, bytes: 1234 });

      assert.equal(v.newPerDay.length, 30);
      assert.equal(v.newPerDay[0].day, '2026-11-21');
      assert.equal(v.newPerDay[29].day, today);
      const created = Object.fromEntries(v.newPerDay.filter((d) => d.count).map((d) => [d.day, d.count]));
      assert.deepEqual(created, { '2026-11-25': 1, '2026-12-15': 1, '2026-12-20': 6 });

      assert.equal(v.pulse.length, 30);
      assert.deepEqual(v.pulse[29], { day: today, reports: 5, prayers: 19, pages: 23, adhkar: 18 });
      // Two reports are too few to show: the sums would be close to one person's day.
      assert.equal(v.pulseMinReports, 5);
      assert.deepEqual(v.pulse[28], { day: '2026-12-19', reports: 2, prayers: null, pages: null, adhkar: null });
      assert.deepEqual(v.pulse[27], { day: '2026-12-18', reports: 0, prayers: 0, pages: 0, adhkar: 0 });

      // Nothing in the answer is about one person's worship.
      const text = JSON.stringify(v);
      for (const person of people) assert.equal(text.includes(person.email), false);
    } finally {
      await o.close();
    }
  });

  it('lists accounts 50 to a page, with search and a status filter', async () => {
    const insert = s.db.prepare(`INSERT INTO accounts (id, email, auth_salt, auth_hash, kdf_salt, created_day, last_seen_day, lang, platform, status)
                                 VALUES (?, ?, ?, ?, ?, ?, ?, 'fr', 'ios', ?)`);
    for (let i = 0; i < 120; i++) {
      insert.run(randomBytes(12).toString('hex'), `bulk${String(i).padStart(3, '0')}@list.example`, randomBytes(16), randomBytes(32), 'cd'.repeat(16), '2026-12-01', '2026-12-02', i % 10 === 0 ? 'disabled' : 'active');
    }
    insert.run(randomBytes(12).toString('hex'), 'under_score@list.example', randomBytes(16), randomBytes(32), 'cd'.repeat(16), '2026-12-01', '2026-12-02', 'active');
    insert.run(randomBytes(12).toString('hex'), 'underxscore@list.example', randomBytes(16), randomBytes(32), 'cd'.repeat(16), '2026-12-01', '2026-12-02', 'active');
    const total = s.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;

    const first = await admin('GET', '/admin/api/accounts');
    assert.equal(first.status, 200);
    assert.equal(first.json.items.length, 50);
    assert.equal(first.json.page, 1);
    assert.equal(first.json.total, total);
    assert.equal(first.json.pages, Math.ceil(total / 50));
    assert.deepEqual(Object.keys(first.json.items[0]), ['id', 'email', 'createdDay', 'lastSeenDay', 'lang', 'platform', 'status', 'hasBackup', 'sharing']);
    assert.equal(first.json.items[0].sharing, false);

    // Walking the pages gives every account exactly once.
    const seen = new Set();
    for (let page = 1; page <= first.json.pages; page++) {
      const res = await admin('GET', `/admin/api/accounts?page=${page}`);
      for (const item of res.json.items) {
        assert.equal(seen.has(item.id), false);
        seen.add(item.id);
      }
    }
    assert.equal(seen.size, total);
    assert.deepEqual((await admin('GET', `/admin/api/accounts?page=${first.json.pages + 1}`)).json.items, []);

    const bulk = await admin('GET', '/admin/api/accounts?q=bulk');
    assert.equal(bulk.json.total, 120);
    assert.equal(bulk.json.pages, 3);
    assert.equal((await admin('GET', '/admin/api/accounts?q=bulk&page=3')).json.items.length, 20);
    assert.equal((await admin('GET', '/admin/api/accounts?q=BULK01')).json.total, 10);
    assert.equal((await admin('GET', '/admin/api/accounts?q=bulk&status=disabled')).json.total, 12);
    assert.equal((await admin('GET', '/admin/api/accounts?q=bulk&status=active')).json.total, 108);
    assert.equal((await admin('GET', '/admin/api/accounts?q=no-such-person')).json.total, 0);
    // The search text is taken as written: "_" and "%" are not wildcards.
    assert.equal((await admin('GET', '/admin/api/accounts?q=under_score')).json.total, 1);
    assert.equal((await admin('GET', '/admin/api/accounts?q=%25')).json.total, 0);
    assert.equal((await admin('GET', `/admin/api/accounts?q=${encodeURIComponent("' OR 1=1 --")}`)).json.total, 0);
    const one = first.json.items[0];
    assert.deepEqual((await admin('GET', `/admin/api/accounts?q=${one.id}`)).json.items, [one]);

    assert.equal((await admin('GET', '/admin/api/accounts?status=banned')).status, 400);
    assert.equal((await admin('GET', '/admin/api/accounts?page=0')).status, 400);
    assert.equal((await admin('GET', '/admin/api/accounts?page=abc')).status, 400);
  });

  it('disables an account (signed out, cannot sign in), enables it, deletes it, and writes each step to the audit log', async () => {
    const a = await s.signUp('target@example.com');
    await s.call('PUT', '/api/v1/backup', { token: a.token, body: { data: Buffer.from('sealed').toString('base64'), baseVersion: 0 } });
    const signIn = () => s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email: a.email, authKey: a.authKey, platform: 'android' } });
    const startRows = auditRows().length;

    const listed = (await admin('GET', '/admin/api/accounts?q=target@example.com')).json.items[0];
    assert.equal(listed.hasBackup, true);
    assert.equal(listed.status, 'active');

    // Disable
    const off = await admin('PATCH', `/admin/api/accounts/${a.id}`, { body: { status: 'disabled' } });
    assert.equal(off.status, 200);
    assert.deepEqual(off.json, { ...listed, status: 'disabled' });
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE account_id = ?').get(a.id).n, 0);
    assert.equal((await s.call('GET', '/api/v1/account', { token: a.token })).status, 401);
    const refused = await signIn();
    assert.equal(refused.status, 403);
    assert.equal(refused.json.error, 'disabled');
    // Only the right key is told "disabled"; a wrong one learns nothing.
    const guess = await s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email: a.email, authKey: randomKey(), platform: 'android' } });
    assert.equal(guess.status, 401);

    // Enable
    const on = await admin('PATCH', `/admin/api/accounts/${a.id}`, { body: { status: 'active' } });
    assert.equal(on.status, 200);
    assert.equal(on.json.status, 'active');
    const back = await signIn();
    assert.equal(back.status, 200);
    assert.equal(back.json.account.backup.version, 1, 'the backup was kept while disabled');

    assert.equal((await admin('PATCH', `/admin/api/accounts/${a.id}`, { body: { status: 'paused' } })).status, 400);
    assert.equal((await admin('PATCH', '/admin/api/accounts/ffffffffffffffffffffffff', { body: { status: 'disabled' } })).status, 404);
    assert.equal((await admin('PATCH', '/admin/api/accounts/not-an-id', { body: { status: 'disabled' } })).status, 404);

    // Delete
    const gone = await admin('DELETE', `/admin/api/accounts/${a.id}`);
    assert.equal(gone.status, 204);
    for (const [table, column] of [['accounts', 'id'], ['sessions', 'account_id'], ['backups', 'account_id']]) {
      assert.equal(s.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(a.id).n, 0, table);
    }
    assert.equal((await s.call('GET', '/api/v1/account', { token: back.json.token })).status, 401);
    assert.equal((await admin('DELETE', `/admin/api/accounts/${a.id}`)).status, 404);

    const rows = auditRows().slice(startRows);
    assert.deepEqual(rows.map((r) => [r.admin_email, r.action, r.target_id]), [
      [ADMIN_EMAIL, 'account.disable', a.id],
      [ADMIN_EMAIL, 'account.enable', a.id],
      [ADMIN_EMAIL, 'account.delete', a.id],
    ]);
    for (const row of rows) assert.equal(row.at, s.clock.t);
    // The log names the deleted account by id only.
    assert.equal(JSON.stringify(auditRows()).includes('target@example.com'), false);
  });

  it('shows the audit log, newest first, with sign-ins in it', async () => {
    const res = await admin('GET', '/admin/api/audit');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.json.items[0]), ['id', 'at', 'admin', 'action', 'targetId']);
    assert.equal(res.json.items[0].action, 'account.delete');
    assert.equal(res.json.items[0].admin, ADMIN_EMAIL);
    assert.match(res.json.items[0].at, /^\d{4}-\d{2}-\d{2}T/);
    const actions = res.json.items.map((item) => item.action);
    for (const action of ['login', 'login.failed', 'account.disable', 'account.enable', 'admin.create']) assert.ok(actions.includes(action), action);
    assert.equal(res.json.total, s.db.prepare('SELECT COUNT(*) AS n FROM audit').get().n);
    assert.ok(res.json.items.every((item, i, all) => i === 0 || item.id < all[i - 1].id));
    // A failed try for an address that is no admin leaves no row with that address.
    assert.equal(JSON.stringify(res.json).includes('stranger@example.com'), false);
    assert.equal((await admin('GET', '/admin/api/audit?page=2')).json.items.length, 0);
  });

  it('limits admin sign-in tries by email and by address', async () => {
    for (let i = 0; i < 5; i++) await login('locked@example.com', 'wrong password here');
    const byEmail = await login('locked@example.com', 'wrong password here');
    assert.equal(byEmail.status, 429);
    assert.equal(byEmail.json.error, 'rate_limited');
    assert.ok(Number(byEmail.headers['retry-after']) > 0);

    const ip = freshAddress();
    for (let i = 0; i < 10; i++) await login(`try${i}@example.com`, 'wrong password here', { ip });
    assert.equal((await login('try-last@example.com', 'wrong password here', { ip })).status, 429);
  });

  it('keeps an admin session for 12 hours after its last use, and never longer than a week', async () => {
    const t0 = s.clock.t;
    const res = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
    const mine = cookieOf(res);
    const me = () => s.call('GET', '/admin/api/me', { host: 'admin', cookie: mine });

    s.clock.t = t0 + 11 * HOUR;
    const used = await me();
    assert.equal(used.status, 200);
    assert.match(used.headers['set-cookie'][0], /Max-Age=43200/);
    s.clock.t = t0 + 22 * HOUR;
    assert.equal((await me()).status, 200, 'using it should have moved the end');
    s.clock.t = t0 + 35 * HOUR;
    assert.equal((await me()).status, 401, '13 hours without use should end it');

    // Used every 6 hours, it still ends after 7 days.
    const again = cookieOf(await login(ADMIN_EMAIL, ADMIN_PASSWORD));
    const start = s.clock.t;
    let last = 200;
    for (let h = 6; h <= 7 * 24 + 6 && last === 200; h += 6) {
      s.clock.t = start + h * HOUR;
      last = (await s.call('GET', '/admin/api/me', { host: 'admin', cookie: again })).status;
    }
    assert.equal(last, 401);
    assert.ok(s.clock.t - start >= 7 * 24 * HOUR && s.clock.t - start <= 7 * 24 * HOUR + 6 * HOUR);
  });

  it('signs out: the cookie is cleared and stops working', async () => {
    const mine = cookieOf(await login(ADMIN_EMAIL, ADMIN_PASSWORD));
    const out = await s.call('POST', '/admin/api/logout', { host: 'admin', cookie: mine });
    assert.equal(out.status, 204);
    assert.match(out.headers['set-cookie'][0], /^__Secure-wirdi_admin=; Max-Age=0;/);
    assert.equal((await s.call('GET', '/admin/api/me', { host: 'admin', cookie: mine })).status, 401);
  });
});

describe('admin command line', () => {
  const cli = path.join(import.meta.dirname, '..', 'src', 'cli.js');
  const run = (dataDir, args, env = {}) => new Promise((resolve) => {
    const child = execFile(process.execPath, [cli, ...args], { env: { ...process.env, WIRDI_DATA: dataDir, WIRDI_ADMIN_PASSWORD: '', ...env } }, (err, stdout, stderr) => {
      resolve({ code: err ? err.code : 0, stdout, stderr });
    });
    child.stdin.end();
  });

  it('creates, lists and removes admins; the password comes from the environment when there is no terminal', async () => {
    const s = await startApp();
    try {
      const password = 'made on the command line';
      assert.match((await run(s.dataDir, ['admin:list'])).stdout, /No admin yet/);

      const short = await run(s.dataDir, ['admin:create', 'cli@example.com'], { WIRDI_ADMIN_PASSWORD: 'short' });
      assert.equal(short.code, 1);
      assert.match(short.stderr, /at least 12/);
      const none = await run(s.dataDir, ['admin:create', 'cli@example.com']);
      assert.equal(none.code, 1);
      assert.match(none.stderr, /WIRDI_ADMIN_PASSWORD/);
      assert.equal((await run(s.dataDir, ['admin:create', 'not an email'], { WIRDI_ADMIN_PASSWORD: password })).code, 1);
      assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM admins').get().n, 0);

      const made = await run(s.dataDir, ['admin:create', 'CLI@example.com'], { WIRDI_ADMIN_PASSWORD: password });
      assert.equal(made.code, 0, made.stderr);
      assert.match(made.stdout, /cli@example\.com/);
      assert.equal(made.stdout.includes(password), false);
      assert.equal((await run(s.dataDir, ['admin:create', 'cli@example.com'], { WIRDI_ADMIN_PASSWORD: password })).code, 1, 'a second admin with the same email');
      assert.match((await run(s.dataDir, ['admin:list'])).stdout, /cli@example\.com/);

      // The running server sees the new admin at once.
      const res = await s.call('POST', '/admin/api/login', { host: 'admin', body: { email: 'cli@example.com', password } });
      assert.equal(res.status, 204);
      const mine = cookieOf(res);
      assert.equal((await s.call('GET', '/admin/api/me', { host: 'admin', cookie: mine })).status, 200);

      const removed = await run(s.dataDir, ['admin:remove', 'cli@example.com']);
      assert.equal(removed.code, 0, removed.stderr);
      assert.equal((await s.call('GET', '/admin/api/me', { host: 'admin', cookie: mine })).status, 401, 'removing an admin should end their sessions');
      assert.equal((await run(s.dataDir, ['admin:remove', 'cli@example.com'])).code, 1);
      assert.equal((await run(s.dataDir, ['nonsense'])).code, 2);
    } finally {
      await s.close();
    }
  });
});
