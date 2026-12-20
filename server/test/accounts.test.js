// Accounts, sign-in and what is (and is not) written to the database for them.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scryptSync, createHash } from 'node:crypto';
import { startApp, randomKey, randomSalt, freshAddress, DAY_MS } from './helpers.js';

const TEN_MINUTES = 10 * 60 * 1000;
const dbBytes = (s) => Buffer.concat(['wirdi.db', 'wirdi.db-wal'].map((name) => {
  const file = path.join(s.dataDir, name);
  return fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
}));

describe('accounts', () => {
  let s;
  before(async () => {
    s = await startApp();
  });
  after(() => s.close());

  const signIn = (email, authKey, extra = {}) => s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email, authKey, platform: 'android' }, ...extra });

  it('answers the health check', async () => {
    const res = await s.call('GET', '/api/v1/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { ok: true, version: '1.0.0' });
  });

  it('signs up: 201 with a token and the account', async () => {
    const authKey = randomKey();
    const res = await s.call('POST', '/api/v1/accounts', {
      ip: freshAddress(),
      body: { email: 'First@Example.com', authKey, salt: randomSalt(), lang: 'fr', platform: 'ios', consent: true, extra: 'ignored' },
    });
    assert.equal(res.status, 201);
    assert.match(res.json.token, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(Object.keys(res.json.account), ['id', 'email', 'createdDay', 'lang', 'platform', 'shareProgress', 'backup']);
    assert.equal(res.json.account.shareProgress, false);
    assert.equal(res.json.account.email, 'first@example.com');
    assert.equal(res.json.account.createdDay, '2026-12-20');
    assert.equal(res.json.account.lang, 'fr');
    assert.equal(res.json.account.platform, 'ios');
    assert.equal(res.json.account.backup, null);

    const me = await s.call('GET', '/api/v1/account', { token: res.json.token });
    assert.equal(me.status, 200);
    assert.deepEqual(me.json.account, res.json.account);
  });

  it('keeps only a salted scrypt hash of the auth key (N=2^15, r=8, p=1, 32 bytes)', async () => {
    const a = await s.signUp('hash@example.com');
    const row = s.db.prepare('SELECT * FROM accounts WHERE email = ?').get('hash@example.com');
    assert.equal(row.auth_salt.length, 16);
    assert.equal(row.auth_hash.length, 32);
    const expected = scryptSync(Buffer.from(a.authKey, 'hex'), row.auth_salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    assert.deepEqual(Buffer.from(row.auth_hash), expected);
    const stored = dbBytes(s);
    assert.equal(stored.includes(a.authKey), false, 'the auth key is in the database file as text');
    assert.equal(stored.includes(Buffer.from(a.authKey, 'hex')), false, 'the auth key is in the database file as bytes');
  });

  it('keeps only the SHA-256 of a session token', async () => {
    const a = await s.signUp('token@example.com');
    const rows = s.db.prepare('SELECT token_hash, expires_day FROM sessions WHERE account_id = ?').all(a.id);
    assert.equal(rows.length, 1);
    assert.deepEqual(Buffer.from(rows[0].token_hash), createHash('sha256').update(a.token).digest());
    assert.equal(rows[0].expires_day, '2027-03-20');
    assert.equal(dbBytes(s).includes(a.token), false, 'the token is in the database file');
  });

  it('signs in with the right key and notes the platform of the phone', async () => {
    const a = await s.signUp('signin@example.com');
    const res = await s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email: 'SIGNIN@example.com', authKey: a.authKey, platform: 'web' } });
    assert.equal(res.status, 200);
    assert.notEqual(res.json.token, a.token);
    assert.equal(res.json.account.id, a.id);
    assert.equal(res.json.account.platform, 'web');
    assert.equal((await s.call('GET', '/api/v1/account', { token: res.json.token })).status, 200);
    assert.equal((await s.call('GET', '/api/v1/account', { token: a.token })).status, 200, 'the first phone stays signed in');
  });

  it('answers a wrong key with 401, and an unknown email in exactly the same way', async () => {
    const a = await s.signUp('known@example.com');
    const wrong = await signIn(a.email, randomKey());
    const unknown = await signIn('nobody@example.com', randomKey());
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(wrong.json, { error: 'unauthorized', message: wrong.json.message });
    assert.deepEqual(unknown.json, wrong.json);
    assert.deepEqual(Object.keys(unknown.headers).sort(), Object.keys(wrong.headers).sort());
    assert.equal(unknown.headers['content-length'], wrong.headers['content-length']);
  });

  it('refuses a second account with the same email (409), whatever the case', async () => {
    await s.signUp('dup@example.com');
    const res = await s.call('POST', '/api/v1/accounts', {
      ip: freshAddress(),
      body: { email: 'DUP@example.com', authKey: randomKey(), salt: randomSalt(), lang: 'en', platform: 'web', consent: true },
    });
    assert.equal(res.status, 409);
    assert.equal(res.json.error, 'conflict');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE email = ?').get('dup@example.com').n, 1);
  });

  it('checks every field of a sign-up', async () => {
    const good = { email: 'check@example.com', authKey: randomKey(), salt: randomSalt(), lang: 'ar', platform: 'android', consent: true };
    const bads = [
      { email: 'not-an-email' },
      { email: 'two@@example.com' },
      { email: 'spaces in@example.com' },
      { email: 'ünï@example.com' },
      { email: `${'a'.repeat(64)}@${'b'.repeat(190)}.com` },
      { email: 42 },
      { authKey: 'abc' },
      { authKey: randomKey().toUpperCase() },
      { authKey: `${randomKey().slice(0, 63)}g` },
      { salt: 'abcd' },
      { salt: randomSalt() + randomSalt() },
      { lang: 'de' },
      { platform: 'windows' },
      { consent: false },
      { consent: 'true' },
      { consent: undefined },
    ];
    for (const change of bads) {
      const res = await s.call('POST', '/api/v1/accounts', { ip: freshAddress(), body: { ...good, ...change } });
      assert.equal(res.status, 400, `accepted ${JSON.stringify(change)}`);
      assert.equal(res.json.error, 'bad_request');
      assert.equal(typeof res.json.message, 'string');
    }
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE email = ?').get('check@example.com').n, 0);
  });

  it('gives the real salt of an account and a steady made-up one for an unknown email', async () => {
    const a = await s.signUp('salty@example.com');
    const ask = (email) => s.call('POST', '/api/v1/accounts/salt', { body: { email } });
    assert.deepEqual((await ask('Salty@example.com')).json, { salt: a.salt });
    const one = await ask('ghost@example.com');
    const again = await ask('ghost@example.com');
    const other = await ask('ghost2@example.com');
    assert.equal(one.status, 200);
    assert.match(one.json.salt, /^[0-9a-f]{32}$/);
    assert.deepEqual(again.json, one.json);
    assert.notEqual(other.json.salt, one.json.salt);
    assert.equal((await ask('nope')).status, 400);
  });

  it('changes the language', async () => {
    const a = await s.signUp('lang@example.com');
    const res = await s.call('PATCH', '/api/v1/account', { token: a.token, body: { lang: 'ar' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.account.lang, 'ar');
    assert.equal((await s.call('PATCH', '/api/v1/account', { token: a.token, body: { lang: 'xx' } })).status, 400);
    assert.equal((await s.call('PATCH', '/api/v1/account', { token: a.token, body: {} })).status, 400);
    assert.equal((await s.call('PATCH', '/api/v1/account', { body: { lang: 'fr' } })).status, 401);
  });

  it('changes the password: other sessions end, the new key works, the old one does not', async () => {
    const a = await s.signUp('change@example.com');
    const second = (await signIn(a.email, a.authKey)).json.token;
    const newAuthKey = randomKey();
    const newSalt = randomSalt();

    const wrong = await s.call('PATCH', '/api/v1/account', { token: a.token, ip: freshAddress(), body: { authKey: randomKey(), newAuthKey, newSalt } });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.json.error, 'wrong_key');
    const half = await s.call('PATCH', '/api/v1/account', { token: a.token, ip: freshAddress(), body: { authKey: a.authKey, newAuthKey } });
    assert.equal(half.status, 400);

    const res = await s.call('PATCH', '/api/v1/account', { token: a.token, ip: freshAddress(), body: { authKey: a.authKey, newAuthKey, newSalt } });
    assert.equal(res.status, 200);
    assert.equal(res.json.account.email, a.email);
    assert.equal((await s.call('GET', '/api/v1/account', { token: second })).status, 401, 'the other phone is still signed in');
    assert.equal((await s.call('GET', '/api/v1/account', { token: a.token })).status, 200, 'the phone that changed it was signed out');
    s.clock.t += TEN_MINUTES + 1000;
    assert.equal((await signIn(a.email, a.authKey)).status, 401);
    assert.equal((await signIn(a.email, newAuthKey)).status, 200);
    assert.deepEqual((await s.call('POST', '/api/v1/accounts/salt', { body: { email: a.email } })).json, { salt: newSalt });
  });

  it('signs out: the token stops working', async () => {
    const a = await s.signUp('out@example.com');
    assert.equal((await s.call('DELETE', '/api/v1/sessions/current', { token: a.token })).status, 204);
    assert.equal((await s.call('GET', '/api/v1/account', { token: a.token })).status, 401);
    assert.equal((await s.call('DELETE', '/api/v1/sessions/current', { token: a.token })).status, 401);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE account_id = ?').get(a.id).n, 0);
  });

  it('refuses a missing, malformed or unknown token', async () => {
    for (const headers of [{}, { Authorization: 'Bearer short' }, { Authorization: `Basic ${'a'.repeat(43)}` }, { Authorization: `Bearer ${'a'.repeat(43)}` }]) {
      const res = await s.call('GET', '/api/v1/account', { headers });
      assert.equal(res.status, 401);
      assert.equal(res.json.error, 'unauthorized');
    }
  });

  it('deletes the account: the row, the backup and the sessions go, and the token dies', async () => {
    const a = await s.signUp('gone@example.com');
    const second = (await signIn(a.email, a.authKey)).json.token;
    await s.call('PUT', '/api/v1/backup', { token: a.token, body: { data: Buffer.from('sealed-bytes-of-gone').toString('base64'), baseVersion: 0 } });

    const wrong = await s.call('DELETE', '/api/v1/account', { token: a.token, ip: freshAddress(), body: { authKey: randomKey() } });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.json.error, 'wrong_key');
    assert.equal((await s.call('DELETE', '/api/v1/account', { token: a.token, ip: freshAddress(), body: {} })).status, 400);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE id = ?').get(a.id).n, 1);

    const res = await s.call('DELETE', '/api/v1/account', { token: a.token, ip: freshAddress(), body: { authKey: a.authKey } });
    assert.equal(res.status, 204);
    assert.equal(res.text, '');
    for (const table of ['accounts', 'sessions', 'backups']) {
      const column = table === 'accounts' ? 'id' : 'account_id';
      assert.equal(s.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(a.id).n, 0, `${table} still has rows`);
    }
    assert.equal((await s.call('GET', '/api/v1/account', { token: a.token })).status, 401);
    assert.equal((await s.call('GET', '/api/v1/backup', { token: second })).status, 401);
    s.clock.t += TEN_MINUTES + 1000;
    assert.equal((await signIn(a.email, a.authKey)).status, 401);
    const stored = dbBytes(s);
    assert.equal(stored.includes('gone@example.com'), false, 'the email is still in the database file');
    assert.equal(stored.includes('sealed-bytes-of-gone'), false, 'the backup is still in the database file');
    // The address is free again.
    assert.equal((await s.signUp('gone@example.com')).email, 'gone@example.com');
  });

  it('ends a session after 90 days', async () => {
    const a = await s.signUp('ninety@example.com');
    s.clock.t += 90 * DAY_MS;
    assert.equal((await s.call('GET', '/api/v1/account', { token: a.token })).status, 200);
    s.clock.t += DAY_MS;
    assert.equal((await s.call('GET', '/api/v1/account', { token: a.token })).status, 401);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE account_id = ?').get(a.id).n, 0);
  });

  it('notes the last-seen day once a day, as a day and nothing finer', async () => {
    const a = await s.signUp('seen@example.com');
    const seen = () => s.db.prepare('SELECT last_seen_day FROM accounts WHERE id = ?').get(a.id).last_seen_day;
    const writes = () => s.db.prepare('SELECT total_changes() AS n').get().n;
    const first = seen();
    assert.match(first, /^\d{4}-\d{2}-\d{2}$/);

    s.clock.t += 3600 * 1000;
    let before = writes();
    await s.call('GET', '/api/v1/account', { token: a.token });
    assert.equal(seen(), first);
    assert.equal(writes(), before, 'a second call on the same day wrote to the database');

    s.clock.t += DAY_MS;
    await s.call('GET', '/api/v1/account', { token: a.token });
    const next = seen();
    assert.equal(next, new Date(s.clock.t).toISOString().slice(0, 10));
    assert.notEqual(next, first);
    before = writes();
    await s.call('GET', '/api/v1/account', { token: a.token });
    await s.call('GET', '/api/v1/backup', { token: a.token });
    assert.equal(writes(), before);

    // No column of the tables about a person holds a clock time.
    for (const table of ['accounts', 'sessions', 'backups']) {
      const names = s.db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
      assert.equal(names.some((name) => /(_at|time|stamp)$/.test(name)), false, `${table}: ${names}`);
    }
  });

  it('keeps at most ten sessions for one account', async () => {
    const a = await s.signUp('many@example.com');
    for (let i = 0; i < 11; i++) {
      if (i % 4 === 0) s.clock.t += TEN_MINUTES + 1000;
      assert.equal((await signIn(a.email, a.authKey)).status, 200);
    }
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE account_id = ?').get(a.id).n, 10);
    assert.equal((await s.call('GET', '/api/v1/account', { token: a.token })).status, 401, 'the oldest sign-in should have ended');
  });

  it('limits sign-in tries to 10 per address in 10 minutes', async () => {
    const ip = freshAddress();
    for (let i = 0; i < 10; i++) {
      const res = await s.call('POST', '/api/v1/sessions', { ip, body: { email: `addr${i}@example.com`, authKey: randomKey(), platform: 'web' } });
      assert.equal(res.status, 401);
    }
    const blocked = await s.call('POST', '/api/v1/sessions', { ip, body: { email: 'addr-last@example.com', authKey: randomKey(), platform: 'web' } });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.error, 'rate_limited');
    assert.ok(Number(blocked.headers['retry-after']) > 0 && Number(blocked.headers['retry-after']) <= 600);
    // Sign-up counts on the same limit; another address is not held back.
    const signup = await s.call('POST', '/api/v1/accounts', { ip, body: { email: 'addr-new@example.com', authKey: randomKey(), salt: randomSalt(), lang: 'en', platform: 'web', consent: true } });
    assert.equal(signup.status, 429);
    assert.equal((await s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email: 'addr-other@example.com', authKey: randomKey(), platform: 'web' } })).status, 401);
    s.clock.t += TEN_MINUTES + 1000;
    assert.equal((await s.call('POST', '/api/v1/sessions', { ip, body: { email: 'addr-later@example.com', authKey: randomKey(), platform: 'web' } })).status, 401);
  });

  it('limits sign-in tries to 5 per email in 10 minutes, even with the right key', async () => {
    const a = await s.signUp('limited@example.com');
    s.clock.t += TEN_MINUTES + 1000;
    for (let i = 0; i < 5; i++) assert.equal((await signIn('Limited@example.com', randomKey())).status, 401);
    const blocked = await signIn(a.email, a.authKey);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.error, 'rate_limited');
    assert.ok(Number(blocked.headers['retry-after']) > 0);
    s.clock.t += TEN_MINUTES + 1000;
    assert.equal((await signIn(a.email, a.authKey)).status, 200);
  });

  it('counts an IPv6 line as one caller', async () => {
    for (let i = 0; i < 10; i++) {
      await s.call('POST', '/api/v1/sessions', { ip: `2001:db8:77:1::${i + 1}`, body: { email: `v6-${i}@example.com`, authKey: randomKey(), platform: 'web' } });
    }
    assert.equal((await s.call('POST', '/api/v1/sessions', { ip: '2001:db8:77:1:abcd::9', body: { email: 'v6-x@example.com', authKey: randomKey(), platform: 'web' } })).status, 429);
    assert.equal((await s.call('POST', '/api/v1/sessions', { ip: '2001:db8:77:2::1', body: { email: 'v6-y@example.com', authKey: randomKey(), platform: 'web' } })).status, 401);
  });

  it('takes the address the proxy wrote, not one the caller put in front of it', async () => {
    const real = freshAddress();
    for (let i = 0; i < 10; i++) {
      await s.call('POST', '/api/v1/sessions', { ip: `10.9.9.${i + 1}, ${real}`, body: { email: `xff-${i}@example.com`, authKey: randomKey(), platform: 'web' } });
    }
    assert.equal((await s.call('POST', '/api/v1/sessions', { ip: `10.9.9.200, ${real}`, body: { email: 'xff-x@example.com', authKey: randomKey(), platform: 'web' } })).status, 429);
  });

  it('never writes a caller address, a token, a key or an email to the log or the database', async () => {
    const ip = '198.51.100.77';
    const email = 'private-person@example.com';
    const authKey = randomKey();
    const up = await s.call('POST', '/api/v1/accounts', { ip, body: { email, authKey, salt: randomSalt(), lang: 'en', platform: 'web', consent: true } });
    await s.call('GET', '/api/v1/account', { ip, token: up.json.token });
    await s.call('POST', '/api/v1/pulse', { ip, body: { day: new Date(s.clock.t).toISOString().slice(0, 10), lang: 'en', platform: 'web', appVersion: '2.0.0', prayers: 5, pages: 1, adhkar: 2 } });
    await s.call('GET', `/api/v1/account/${up.json.token}`, { ip });
    await s.call('GET', `/${email}`, { ip });
    await s.call('GET', `/admin/api/accounts?q=${email}`, { host: 'admin', ip });

    const log = s.logs.join('\n');
    assert.ok(s.logs.length > 5);
    for (const secret of [ip, email, 'private-person', authKey, up.json.token]) assert.equal(log.includes(secret), false, `the log holds ${secret}`);
    for (const line of s.logs) assert.match(line, /^\S+ (app|admin|other|error) /);
    const stored = dbBytes(s);
    assert.equal(stored.includes(ip), false, 'the address is in the database file');
    assert.equal(stored.includes(up.json.token), false);
  });
});

describe('sign-up closed', () => {
  it('refuses new accounts with ALLOW_SIGNUP=0 and still lets people sign in', async () => {
    const open = await startApp();
    const a = await open.signUp('early@example.com');
    const dataDir = open.dataDir;
    await open.app.close();

    const closed = await startApp({ dataDir, allowSignup: false });
    try {
      const res = await closed.call('POST', '/api/v1/accounts', {
        ip: freshAddress(),
        body: { email: 'late@example.com', authKey: randomKey(), salt: randomSalt(), lang: 'en', platform: 'web', consent: true },
      });
      assert.equal(res.status, 403);
      assert.equal(res.json.error, 'signup_closed');
      assert.equal(closed.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 1);
      const back = await closed.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email: a.email, authKey: a.authKey, platform: 'android' } });
      assert.equal(back.status, 200);
    } finally {
      await closed.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
