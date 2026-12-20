// The key derivation is written twice (Node and browser). If the two ever disagree, people are locked
// out of their accounts and backups, so both are checked against each other and against a fixed answer.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeKdf from '../src/kdf.js';
import * as webKdf from '../public/kdf.js';

const hex = (bytes) => Buffer.from(bytes).toString('hex');

// Computed once with Node, with WebCrypto and with Python's hashlib; all three gave these.
const KNOWN = {
  password: 'correct horse battery staple',
  email: 'User@Example.com',
  salt: '000102030405060708090a0b0c0d0e0f',
  authKey: 'babe0d618ed5c49caaf5bdd58b41ea63327044227ecbc07b9c7e69b47b2013d6',
  backupKey: '48b6d1a9959235ed3ade91066ce33bb8e99acb045c14a65ce710399e627edf42',
};

describe('key derivation', () => {
  it('gives the pinned answer in Node', async () => {
    const keys = await nodeKdf.deriveKeys(KNOWN.password, KNOWN.email, KNOWN.salt);
    assert.equal(keys.authKey, KNOWN.authKey);
    assert.equal(hex(keys.backupKey), KNOWN.backupKey);
  });

  it('gives the pinned answer with WebCrypto (the browser file)', async () => {
    const keys = await webKdf.deriveKeys(KNOWN.password, KNOWN.email, KNOWN.salt);
    assert.equal(keys.authKey, KNOWN.authKey);
    assert.equal(hex(keys.backupKey), KNOWN.backupKey);
  });

  it('gives the same keys from both files for other inputs', async () => {
    const cases = [
      ['pässwörd with ünïcode ✓', 'someone@example.org', 'ffeeddccbbaa99887766554433221100'],
      ['كلمة السر الطويلة', 'a.b+c@sub.example.ma', '0123456789abcdef0123456789abcdef'],
    ];
    for (const [password, email, salt] of cases) {
      const a = await nodeKdf.deriveKeys(password, email, salt);
      const b = await webKdf.deriveKeys(password, email, salt);
      assert.equal(a.authKey, b.authKey);
      assert.equal(hex(a.backupKey), hex(b.backupKey));
      assert.match(a.authKey, /^[0-9a-f]{64}$/);
      assert.equal(a.backupKey.length, 32);
      assert.notEqual(a.authKey, hex(a.backupKey));
    }
  });

  it('does not depend on the case of the email, or on how an accent was typed', async () => {
    const lower = await webKdf.deriveKeys('pw-pw-pw-pw', 'mixed@example.com', KNOWN.salt);
    const upper = await webKdf.deriveKeys('pw-pw-pw-pw', 'MiXeD@Example.COM', KNOWN.salt);
    assert.equal(lower.authKey, upper.authKey);
    // "é" as one character and as "e" plus a combining accent are the same password.
    const one = await nodeKdf.deriveKeys('caf\u00e9-caf\u00e9', 'x@example.com', KNOWN.salt);
    const two = await webKdf.deriveKeys('cafe\u0301-cafe\u0301', 'x@example.com', KNOWN.salt);
    assert.equal(one.authKey, two.authKey);
  });

  it('changes both keys when the salt or the password changes', async () => {
    const base = await nodeKdf.deriveKeys('one password', 'x@example.com', KNOWN.salt);
    const otherSalt = await nodeKdf.deriveKeys('one password', 'x@example.com', 'f'.repeat(32));
    const otherPassword = await nodeKdf.deriveKeys('one passwore', 'x@example.com', KNOWN.salt);
    assert.notEqual(base.authKey, otherSalt.authKey);
    assert.notEqual(base.authKey, otherPassword.authKey);
    assert.notEqual(hex(base.backupKey), hex(otherSalt.backupKey));
  });

  it('makes salts of 32 hex characters', () => {
    assert.match(webKdf.newSalt(), /^[0-9a-f]{32}$/);
    assert.notEqual(webKdf.newSalt(), webKdf.newSalt());
  });
});
