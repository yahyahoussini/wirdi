// The backup: stored as it came, with a version so two phones cannot overwrite each other unseen,
// and encrypted on the phone so the server holds bytes it cannot read.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { startApp, freshAddress } from './helpers.js';
import { deriveKeys, newSalt, sealBackup, openBackup } from '../public/kdf.js';

const b64 = (bytes) => Buffer.from(bytes).toString('base64');

describe('backup', () => {
  let s;
  before(async () => {
    s = await startApp();
  });
  after(() => s.close());

  it('stores a backup and gives it back unchanged', async () => {
    const a = await s.signUp('backup@example.com');
    assert.equal((await s.call('GET', '/api/v1/backup', { token: a.token })).status, 404);
    const data = randomBytes(5000);
    const put = await s.call('PUT', '/api/v1/backup', { token: a.token, body: { data: b64(data), baseVersion: 0 } });
    assert.equal(put.status, 200);
    assert.deepEqual(put.json, { version: 1, at: '2026-12-20' });

    const got = await s.call('GET', '/api/v1/backup', { token: a.token });
    assert.equal(got.status, 200);
    assert.deepEqual(Object.keys(got.json), ['version', 'at', 'data']);
    assert.equal(got.json.version, 1);
    assert.equal(got.json.at, '2026-12-20');
    assert.deepEqual(Buffer.from(got.json.data, 'base64'), data);

    const me = await s.call('GET', '/api/v1/account', { token: a.token });
    assert.deepEqual(me.json.account.backup, { version: 1, bytes: 5000, at: '2026-12-20' });
  });

  it('answers 409 with the stored version when the base version is not the stored one', async () => {
    const a = await s.signUp('conflict@example.com');
    const put = (data, baseVersion) => s.call('PUT', '/api/v1/backup', { token: a.token, body: { data: b64(data), baseVersion } });
    assert.equal((await put('first', 0)).json.version, 1);
    assert.equal((await put('second', 1)).json.version, 2);

    const stale = await put('from an old phone', 1);
    assert.equal(stale.status, 409);
    assert.equal(stale.json.error, 'conflict');
    assert.equal(stale.json.version, 2);
    const fresh = await put('never fetched', 0);
    assert.equal(fresh.status, 409);
    assert.equal(fresh.json.version, 2);
    const ahead = await put('from the future', 7);
    assert.equal(ahead.status, 409);

    const got = await s.call('GET', '/api/v1/backup', { token: a.token });
    assert.equal(got.json.version, 2);
    assert.equal(Buffer.from(got.json.data, 'base64').toString(), 'second');
    assert.equal((await put('third', 2)).json.version, 3);
  });

  it('accepts exactly 1 MB and refuses one byte more (413)', async () => {
    const a = await s.signUp('large@example.com');
    const full = await s.call('PUT', '/api/v1/backup', { token: a.token, body: { data: b64(Buffer.alloc(1024 * 1024, 7)), baseVersion: 0 } });
    assert.equal(full.status, 200);
    const over = await s.call('PUT', '/api/v1/backup', { token: a.token, body: { data: b64(Buffer.alloc(1024 * 1024 + 1, 7)), baseVersion: 1 } });
    assert.equal(over.status, 413);
    assert.equal(over.json.error, 'too_large');
    assert.equal((await s.call('GET', '/api/v1/account', { token: a.token })).json.account.backup.bytes, 1024 * 1024);
  });

  it('refuses a request body over 1.5 MB before reading it as JSON (413)', async () => {
    const a = await s.signUp('huge@example.com');
    const raw = Buffer.from(JSON.stringify({ data: 'A'.repeat(1600000), baseVersion: 0 }));
    const res = await s.call('PUT', '/api/v1/backup', { token: a.token, raw, headers: { 'Content-Type': 'application/json' } });
    assert.equal(res.status, 413);
    assert.equal(res.json.error, 'too_large');
    assert.equal((await s.call('GET', '/api/v1/backup', { token: a.token })).status, 404);
  });

  it('checks the fields of a backup and asks for a token', async () => {
    const a = await s.signUp('fields@example.com');
    const good = { data: b64('x'), baseVersion: 0 };
    for (const change of [{ data: '' }, { data: 'not base64 !!' }, { data: 'abc' }, { data: 12 }, { data: undefined }, { baseVersion: -1 }, { baseVersion: 1.5 }, { baseVersion: '0' }, { baseVersion: undefined }]) {
      const res = await s.call('PUT', '/api/v1/backup', { token: a.token, body: { ...good, ...change } });
      assert.equal(res.status, 400, `accepted ${JSON.stringify(change)}`);
      assert.equal(res.json.error, 'bad_request');
    }
    assert.equal((await s.call('PUT', '/api/v1/backup', { body: good })).status, 401);
    assert.equal((await s.call('GET', '/api/v1/backup')).status, 401);
  });

  it('keeps each account to its own backup', async () => {
    const one = await s.signUp('mine@example.com');
    const two = await s.signUp('yours@example.com');
    await s.call('PUT', '/api/v1/backup', { token: one.token, body: { data: b64('only mine'), baseVersion: 0 } });
    assert.equal((await s.call('GET', '/api/v1/backup', { token: two.token })).status, 404);
  });

  it('round-trips a backup encrypted on the "phone"; the server never holds the plain text', async () => {
    // Phone one: make the account the way the app does, from a password.
    const email = 'e2e@example.com';
    const password = 'a long password, typed once';
    const salt = newSalt();
    const first = await deriveKeys(password, email, salt);
    const up = await s.call('POST', '/api/v1/accounts', {
      ip: freshAddress(),
      body: { email, authKey: first.authKey, salt, lang: 'ar', platform: 'android', consent: true },
    });
    assert.equal(up.status, 201);

    const marker = 'FAJR-DONE-PAGE-312-MARKER';
    const plain = new TextEncoder().encode(JSON.stringify({ days: { '2026-12-20': { p: { fajr: 1 }, note: marker } }, quran: { page: 312 } }));
    const sealed = await sealBackup(first.backupKey, plain);
    const put = await s.call('PUT', '/api/v1/backup', { token: up.json.token, body: { data: b64(sealed), baseVersion: 0 } });
    assert.equal(put.status, 200);

    // What the server holds: not the text, and nothing that opens without the key.
    const row = s.db.prepare('SELECT data FROM backups WHERE account_id = ?').get(up.json.account.id);
    assert.deepEqual(Buffer.from(row.data), Buffer.from(sealed));
    assert.equal(Buffer.from(row.data).includes(marker), false);
    for (const name of ['wirdi.db', 'wirdi.db-wal']) {
      const file = path.join(s.dataDir, name);
      if (!fs.existsSync(file)) continue;
      const bytes = fs.readFileSync(file);
      assert.equal(bytes.includes(marker), false, `${name} holds the plain text`);
      assert.equal(bytes.includes(Buffer.from(first.backupKey)), false, `${name} holds the backup key`);
      assert.equal(bytes.includes(password), false, `${name} holds the password`);
    }

    // Phone two: only the email and the password are known. Salt, keys, sign-in, fetch, open.
    const asked = await s.call('POST', '/api/v1/accounts/salt', { body: { email } });
    const second = await deriveKeys(password, email, asked.json.salt);
    const session = await s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email, authKey: second.authKey, platform: 'ios' } });
    assert.equal(session.status, 200);
    const got = await s.call('GET', '/api/v1/backup', { token: session.json.token });
    const opened = await openBackup(second.backupKey, new Uint8Array(Buffer.from(got.json.data, 'base64')));
    assert.deepEqual(Buffer.from(opened), Buffer.from(plain));
    assert.ok(new TextDecoder().decode(opened).includes(marker));

    // A wrong password gives other keys: no sign-in, and the backup does not open.
    const wrong = await deriveKeys('a long password, typed wrong', email, asked.json.salt);
    assert.equal((await s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email, authKey: wrong.authKey, platform: 'ios' } })).status, 401);
    await assert.rejects(openBackup(wrong.backupKey, sealed));
    const changed = Uint8Array.from(sealed);
    changed[changed.length - 1] ^= 1;
    await assert.rejects(openBackup(first.backupKey, changed));
  });
});
