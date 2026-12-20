// Shared progress: off unless the person said yes in so many words, checked number by number,
// erased the moment sharing stops, and shown to an admin only for accounts that share, with a trace.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, scryptSync, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { startApp, freshAddress, randomKey, randomSalt, DAY_MS } from './helpers.js';
import { addAdmin } from '../src/admin.js';

const ADMIN_EMAIL = 'boss@example.com';
const ADMIN_PASSWORD = 'a very long admin password';
const SHARE = { shareProgress: true, shareConsent: true };
const cookieOf = (res) => String(res.headers['set-cookie'][0]).split(';')[0];

/** The helpers every group here needs, tied to one running server. */
function tools(get) {
  const dayAt = (n = 0) => new Date(get().clock.t + n * DAY_MS).toISOString().slice(0, 10);
  const line = (n, prayers = 5, onTime = 4, pages = 2, adhkar = 3, tasbih = 100) => ({ day: dayAt(n), prayers, onTime, pages, adhkar, tasbih });
  const put = (person, body, options = {}) => get().call('PUT', '/api/v1/progress', { token: person.token, body, ...options });
  const patch = (person, body) => get().call('PATCH', '/api/v1/account', { token: person.token, body });
  const rowsOf = (id) => get().db.prepare('SELECT day, prayers, on_time, pages, adhkar, tasbih, updated_day FROM progress WHERE account_id = ? ORDER BY day').all(id).map((row) => ({ ...row }));
  const stored = (id) => ({ ...get().db.prepare('SELECT share_progress, share_consent_day, streak FROM accounts WHERE id = ?').get(id) });
  const rowCount = () => get().db.prepare('SELECT COUNT(*) AS n FROM progress').get().n;
  return { dayAt, line, put, patch, rowsOf, stored, rowCount };
}

describe('shared progress: consent', () => {
  let s;
  const { dayAt, patch, stored } = tools(() => s);
  before(async () => {
    s = await startApp({ allowSharing: true });
  });
  after(() => s.close());

  it('is off for a new account unless the sign-up says so with its own consent', async () => {
    const plain = await s.signUp('plain@example.com');
    assert.deepEqual(stored(plain.id), { share_progress: 0, share_consent_day: null, streak: 0 });
    assert.equal((await s.call('GET', '/api/v1/account', { token: plain.token })).json.account.shareProgress, false);

    // The consent to have an account is not the consent to share; shareConsent alone switches nothing on.
    const consentOnly = await s.signUp('consent-only@example.com', { shareConsent: true });
    assert.equal(stored(consentOnly.id).share_progress, 0);
    const saidNo = await s.signUp('said-no@example.com', { shareProgress: false, shareConsent: true });
    assert.equal(stored(saidNo.id).share_progress, 0);

    const good = { email: 'wants@example.com', authKey: randomKey(), salt: randomSalt(), lang: 'ar', platform: 'android', consent: true };
    for (const change of [{ shareProgress: true }, { shareProgress: true, shareConsent: false }, { shareProgress: true, shareConsent: 'true' }, { shareProgress: true, shareConsent: 1 },
      { shareProgress: 'true', shareConsent: true }, { shareProgress: 1, shareConsent: true }, { shareProgress: null }, { shareProgress: 'no' }]) {
      const res = await s.call('POST', '/api/v1/accounts', { ip: freshAddress(), body: { ...good, ...change } });
      assert.equal(res.status, 400, `accepted ${JSON.stringify(change)}`);
      assert.equal(res.json.error, 'bad_request');
    }
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE email = ?').get(good.email).n, 0);

    const res = await s.call('POST', '/api/v1/accounts', { ip: freshAddress(), body: { ...good, ...SHARE } });
    assert.equal(res.status, 201);
    assert.equal(res.json.account.shareProgress, true);
    assert.deepEqual(stored(res.json.account.id), { share_progress: 1, share_consent_day: dayAt(), streak: 0 });
  });

  it('switches on only with shareConsent: true, and keeps the day of that consent', async () => {
    const a = await s.signUp('later@example.com');
    for (const body of [{ shareProgress: true }, { shareProgress: true, shareConsent: false }, { shareProgress: true, shareConsent: 'yes' }, { shareProgress: 'true', shareConsent: true }, { shareProgress: 1 }, { shareProgress: null }]) {
      const res = await patch(a, body);
      assert.equal(res.status, 400, `accepted ${JSON.stringify(body)}`);
      assert.equal(res.json.error, 'bad_request');
    }
    assert.equal(stored(a.id).share_progress, 0);
    assert.equal((await patch(a, { shareConsent: true })).status, 400, 'consent without the switch is not a change');
    assert.equal((await s.call('PATCH', '/api/v1/account', { body: SHARE })).status, 401);

    const first = dayAt();
    const on = await patch(a, SHARE);
    assert.equal(on.status, 200);
    assert.equal(on.json.account.shareProgress, true);
    assert.deepEqual(stored(a.id), { share_progress: 1, share_consent_day: first, streak: 0 });
    assert.equal((await s.call('GET', '/api/v1/account', { token: a.token })).json.account.shareProgress, true);

    // Saying yes again on a later day does not move the day the person first agreed.
    s.clock.t += 2 * DAY_MS;
    assert.equal((await patch(a, SHARE)).status, 200);
    assert.equal(stored(a.id).share_consent_day, first);

    // Off, then on again: that is a new consent with its own day.
    const off = await patch(a, { shareProgress: false });
    assert.equal(off.status, 200);
    assert.equal(off.json.account.shareProgress, false);
    assert.deepEqual(stored(a.id), { share_progress: 0, share_consent_day: null, streak: 0 });
    assert.equal((await patch(a, { shareProgress: false })).status, 200, 'switching off twice is fine');
    s.clock.t += DAY_MS;
    assert.equal((await patch(a, SHARE)).status, 200);
    assert.equal(stored(a.id).share_consent_day, dayAt());
    assert.notEqual(dayAt(), first);
  });

  it('takes the switch together with a language change', async () => {
    const a = await s.signUp('both@example.com');
    const res = await patch(a, { lang: 'fr', ...SHARE });
    assert.equal(res.status, 200);
    assert.equal(res.json.account.lang, 'fr');
    assert.equal(res.json.account.shareProgress, true);
    // One bad part stops all of it.
    const bad = await patch(a, { lang: 'xx', shareProgress: false });
    assert.equal(bad.status, 400);
    assert.equal(stored(a.id).share_progress, 1);
  });
});

describe('shared progress: what a phone sends', () => {
  let s;
  const { dayAt, line, put, patch, rowsOf, stored, rowCount } = tools(() => s);
  before(async () => {
    s = await startApp({ allowSharing: true });
  });
  after(() => s.close());

  it('refuses progress from an account that does not share (403 sharing_off) and asks for a token', async () => {
    const a = await s.signUp('quiet@example.com');
    const res = await put(a, { streak: 4, days: [line(0)] });
    assert.equal(res.status, 403);
    assert.equal(res.json.error, 'sharing_off');
    assert.deepEqual(Object.keys(res.json), ['error', 'message']);
    // The same answer whatever the body is: it is not looked at.
    assert.equal((await put(a, { streak: 'junk', days: 7 })).json.error, 'sharing_off');
    assert.equal((await put(a, {})).status, 403);
    assert.deepEqual(rowsOf(a.id), []);
    assert.equal(stored(a.id).streak, 0);

    assert.equal((await s.call('PUT', '/api/v1/progress', { body: { streak: 1, days: [] } })).status, 401);
    assert.equal((await s.call('GET', '/api/v1/progress', { token: a.token })).status, 405, 'progress is sent, never read back');
    assert.equal(rowCount(), 0);
  });

  it('stores the days and the streak of a sharing account: 204 and one row per day', async () => {
    const a = await s.signUp('sharer@example.com', SHARE);
    const res = await put(a, { streak: 12, days: [line(0, 5, 4, 2, 3, 100), line(-1, 3, 0, 0, 0, 0), line(-30, 0, 0, 60, 12, 100000)], extra: 'ignored' });
    assert.equal(res.status, 204);
    assert.equal(res.text, '');
    assert.equal(stored(a.id).streak, 12);
    assert.deepEqual(rowsOf(a.id), [
      { day: dayAt(-30), prayers: 0, on_time: 0, pages: 60, adhkar: 12, tasbih: 100000, updated_day: dayAt() },
      { day: dayAt(-1), prayers: 3, on_time: 0, pages: 0, adhkar: 0, tasbih: 0, updated_day: dayAt() },
      { day: dayAt(), prayers: 5, on_time: 4, pages: 2, adhkar: 3, tasbih: 100, updated_day: dayAt() },
    ]);
    // Nothing about the hour, and nothing finer than five numbers a day.
    const columns = s.db.prepare('PRAGMA table_info(progress)').all().map((c) => c.name);
    assert.deepEqual(columns, ['account_id', 'day', 'prayers', 'on_time', 'pages', 'adhkar', 'tasbih', 'updated_day']);
    assert.equal(columns.some((name) => /(_at|time|stamp)$/.test(name) && name !== 'on_time'), false);
    // The app is told that it shares, and is never handed the rows back.
    const me = await s.call('GET', '/api/v1/account', { token: a.token });
    assert.deepEqual(Object.keys(me.json.account), ['id', 'email', 'createdDay', 'lang', 'platform', 'shareProgress', 'backup']);
  });

  it('replaces the days that are sent and leaves the others alone', async () => {
    const a = await s.signUp('replace@example.com', SHARE);
    const other = await s.signUp('neighbour@example.com', SHARE);
    await put(a, { streak: 2, days: [line(0, 2, 1, 1, 1, 10), line(-1, 5, 5, 5, 5, 50)] });
    await put(other, { streak: 9, days: [line(0, 1, 1, 1, 1, 1)] });
    const first = dayAt();
    const yesterday = dayAt(-1);

    s.clock.t += DAY_MS;
    // The same day again with other numbers (also lower ones), and one new day.
    assert.equal((await put(a, { streak: 3, days: [{ day: first, prayers: 1, onTime: 0, pages: 0, adhkar: 0, tasbih: 0 }, line(0, 4, 4, 4, 4, 44)] })).status, 204);
    assert.deepEqual(rowsOf(a.id), [
      { day: yesterday, prayers: 5, on_time: 5, pages: 5, adhkar: 5, tasbih: 50, updated_day: first },
      { day: first, prayers: 1, on_time: 0, pages: 0, adhkar: 0, tasbih: 0, updated_day: dayAt() },
      { day: dayAt(), prayers: 4, on_time: 4, pages: 4, adhkar: 4, tasbih: 44, updated_day: dayAt() },
    ]);
    assert.equal(stored(a.id).streak, 3);

    // No days at all: only the streak changes.
    assert.equal((await put(a, { streak: 0, days: [] })).status, 204);
    assert.equal(stored(a.id).streak, 0);
    assert.equal(rowsOf(a.id).length, 3);

    // Each account has its own rows.
    assert.deepEqual(rowsOf(other.id), [{ day: first, prayers: 1, on_time: 1, pages: 1, adhkar: 1, tasbih: 1, updated_day: first }]);
    assert.equal(stored(other.id).streak, 9);
  });

  it('checks every field and every limit, and writes nothing from a body with one bad part', async () => {
    const a = await s.signUp('limits@example.com', SHARE);
    const good = line(0);
    const body = (change) => ({ streak: 1, days: [line(-2), { ...good, ...change }] });
    const bads = [
      { streak: undefined, days: [good] }, { streak: -1, days: [good] }, { streak: 100001, days: [good] }, { streak: 1.5, days: [good] }, { streak: '3', days: [good] }, { streak: null, days: [good] },
      { streak: 1 }, { streak: 1, days: null }, { streak: 1, days: {} }, { streak: 1, days: 'today' }, { streak: 1, days: [null] }, { streak: 1, days: ['2026-12-20'] }, { streak: 1, days: [[good]] }, { streak: 1, days: [7] },
      { streak: 1, days: [good, { ...good }] },
      { streak: 1, days: Array.from({ length: 63 }, (_, i) => line(-i)) },
      ...[{ day: undefined }, { day: '20-12-2026' }, { day: '2026-02-31' }, { day: 20261220 }, { day: `${dayAt()}T10:00:00Z` },
        { day: dayAt(2) }, { day: dayAt(30) }, { day: dayAt(-401) }, { day: '1999-01-01' },
        { prayers: 6 }, { prayers: -1 }, { prayers: 2.5 }, { prayers: '5' }, { prayers: undefined }, { prayers: null },
        { onTime: 6 }, { onTime: -1 }, { onTime: undefined }, { onTime: '1' }, { prayers: 2, onTime: 3 }, { prayers: 0, onTime: 1 },
        { pages: 61 }, { pages: -1 }, { pages: 1.5 }, { pages: undefined },
        { adhkar: 13 }, { adhkar: -1 }, { adhkar: NaN }, { adhkar: undefined },
        { tasbih: 100001 }, { tasbih: -1 }, { tasbih: 0.5 }, { tasbih: '10' }, { tasbih: undefined }].map(body),
    ];
    for (const bad of bads) {
      const res = await put(a, bad);
      assert.equal(res.status, 400, `accepted ${JSON.stringify(bad).slice(0, 160)}`);
      assert.equal(res.json.error, 'bad_request');
      assert.equal(typeof res.json.message, 'string');
    }
    // Not even the good day that came in the same body, and not the streak.
    assert.deepEqual(rowsOf(a.id), []);
    assert.equal(stored(a.id).streak, 0);

    // The edges themselves are fine: 62 days, tomorrow, 400 days back, and each number at its top.
    assert.equal((await put(a, { streak: 100000, days: Array.from({ length: 62 }, (_, i) => line(1 - i, 5, 5, 60, 12, 100000)) })).status, 204);
    assert.equal(rowsOf(a.id).length, 62);
    assert.equal(rowsOf(a.id).at(-1).day, dayAt(1));
    assert.equal((await put(a, { streak: 0, days: [line(-400, 0, 0, 0, 0, 0)] })).status, 204);
    assert.equal(rowsOf(a.id)[0].day, dayAt(-400));
    assert.equal(stored(a.id).streak, 0);
  });

  it('drops rows older than 400 days as new ones arrive, and once a day for everyone', async () => {
    const a = await s.signUp('old-rows@example.com', SHARE);
    const away = await s.signUp('away@example.com', SHARE);
    const insert = s.db.prepare('INSERT INTO progress (account_id, day, prayers, on_time, pages, adhkar, tasbih, updated_day) VALUES (?, ?, 5, 5, 1, 1, 1, ?)');
    for (const person of [a, away]) {
      insert.run(person.id, dayAt(-450), dayAt(-450));
      insert.run(person.id, dayAt(-401), dayAt(-401));
      insert.run(person.id, dayAt(-400), dayAt(-400));
    }
    const daysOf = (id) => rowsOf(id).map((row) => row.day);

    assert.equal((await put(a, { streak: 1, days: [line(0)] })).status, 204);
    assert.deepEqual(daysOf(a.id), [dayAt(-400), dayAt()]);
    assert.equal(daysOf(away.id).length, 3, 'another account is not touched by this one sending');

    // The person who no longer opens the app: their old rows go when the day changes.
    const kept = dayAt(-400);
    s.clock.t += DAY_MS;
    assert.equal((await s.call('GET', '/api/v1/health')).status, 200);
    assert.deepEqual(daysOf(away.id), []);
    assert.deepEqual(daysOf(a.id), [dayAt(-1)]);
    assert.equal(daysOf(a.id).includes(kept), false);
  });

  it('erases the rows and the streak in the same step in which sharing is switched off', async () => {
    const a = await s.signUp('stops@example.com', SHARE);
    const other = await s.signUp('goes-on@example.com', SHARE);
    await put(a, { streak: 40, days: [line(0), line(-1), line(-2)] });
    await put(other, { streak: 5, days: [line(0)] });
    assert.equal(rowsOf(a.id).length, 3);

    // Together with a password change that fails, nothing is erased and sharing stays on.
    const wrong = await s.call('PATCH', '/api/v1/account', { token: a.token, ip: freshAddress(), body: { shareProgress: false, authKey: randomKey(), newAuthKey: randomKey(), newSalt: randomSalt() } });
    assert.equal(wrong.status, 403);
    assert.equal(rowsOf(a.id).length, 3);
    assert.equal(stored(a.id).share_progress, 1);

    // One change, not two: when the switch itself cannot be written, the rows are not erased either.
    s.db.exec("CREATE TRIGGER test_block_switch BEFORE UPDATE OF share_progress ON accounts BEGIN SELECT RAISE(ABORT, 'blocked by the test'); END");
    try {
      assert.equal((await patch(a, { shareProgress: false })).status, 500);
    } finally {
      s.db.exec('DROP TRIGGER test_block_switch');
    }
    assert.equal(rowsOf(a.id).length, 3);
    assert.deepEqual(stored(a.id), { share_progress: 1, share_consent_day: dayAt(), streak: 40 });

    const off = await patch(a, { shareProgress: false });
    assert.equal(off.status, 200);
    assert.equal(off.json.account.shareProgress, false);
    assert.deepEqual(rowsOf(a.id), []);
    assert.deepEqual(stored(a.id), { share_progress: 0, share_consent_day: null, streak: 0 });
    // From now on nothing is taken.
    const late = await put(a, { streak: 41, days: [line(0)] });
    assert.equal(late.status, 403);
    assert.equal(late.json.error, 'sharing_off');
    assert.deepEqual(rowsOf(a.id), []);
    // Switching on again starts from nothing.
    assert.equal((await patch(a, SHARE)).status, 200);
    assert.deepEqual(rowsOf(a.id), []);
    assert.equal(stored(a.id).streak, 0);

    assert.equal(rowsOf(other.id).length, 1, 'another account keeps its rows');
    assert.equal(stored(other.id).streak, 5);
  });

  it('erases the progress with the account, when the person erases it', async () => {
    const a = await s.signUp('leaves@example.com', SHARE);
    await put(a, { streak: 7, days: [line(0), line(-1)] });
    assert.equal(rowsOf(a.id).length, 2);
    const res = await s.call('DELETE', '/api/v1/account', { token: a.token, ip: freshAddress(), body: { authKey: a.authKey } });
    assert.equal(res.status, 204);
    assert.deepEqual(rowsOf(a.id), []);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE id = ?').get(a.id).n, 0);
    // A new account with the same address starts with nothing and does not share.
    const again = await s.signUp('leaves@example.com');
    assert.deepEqual(stored(again.id), { share_progress: 0, share_consent_day: null, streak: 0 });
    assert.deepEqual(rowsOf(again.id), []);
  });
});

describe('shared progress: the admin side', () => {
  let s;
  let cookie;
  const { dayAt, line, put, patch, rowsOf } = tools(() => s);
  const admin = (method, target, options = {}) => s.call(method, target, { host: 'admin', cookie, ...options });
  const login = async () => {
    cookie = cookieOf(await s.call('POST', '/admin/api/login', { host: 'admin', ip: freshAddress(), body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } }));
  };
  const listed = async (email) => (await admin('GET', `/admin/api/accounts?q=${encodeURIComponent(email)}`)).json.items[0];
  const views = (id) => s.db.prepare("SELECT admin_email, action, target_id, at FROM audit WHERE action = 'account.view' AND target_id IS ? ORDER BY id").all(id).map((row) => ({ ...row }));
  const BASE = ['id', 'email', 'createdDay', 'lastSeenDay', 'lang', 'platform', 'status', 'hasBackup', 'sharing'];
  let sharer;
  let quiet;
  let fresh;

  before(async () => {
    s = await startApp({ allowSharing: true });
    await addAdmin(s.app.store, ADMIN_EMAIL, ADMIN_PASSWORD, s.clock.t);
    await login();
    sharer = await s.signUp('sharer@example.com', { ...SHARE, lang: 'ar' });
    quiet = await s.signUp('quiet@example.com');
    fresh = await s.signUp('fresh@example.com', SHARE);
    // Inside the last 7 days: today, yesterday and six days ago. Outside: seven days ago and tomorrow.
    await put(sharer, { streak: 12, days: [line(0, 5, 4, 2, 3, 100), line(-1, 4, 4, 0, 1, 0), line(-6, 3, 1, 10, 12, 33), line(-7, 5, 5, 60, 12, 100000), line(1, 1, 0, 1, 1, 1)] });
    // The edge of the 60 days of the account page, and far beyond it.
    await put(sharer, { streak: 12, days: [line(-59, 2, 2, 2, 2, 2), line(-60, 1, 1, 1, 1, 1), line(-399, 5, 5, 5, 5, 5)] });
  });
  after(() => s.close());

  it('lists who shares, with the streak and the sums of the last 7 days', async () => {
    const item = await listed(sharer.email);
    assert.deepEqual(Object.keys(item), [...BASE, 'streak', 'last7']);
    assert.equal(item.sharing, true);
    assert.equal(item.streak, 12);
    assert.deepEqual(item.last7, { prayers: 12, onTime: 9, pages: 12, adhkar: 16, days: 3 });

    // Sharing, but nothing sent yet: zeros, and no day with a row.
    const empty = await listed(fresh.email);
    assert.equal(empty.sharing, true);
    assert.equal(empty.streak, 0);
    assert.deepEqual(empty.last7, { prayers: 0, onTime: 0, pages: 0, adhkar: 0, days: 0 });

    const off = await listed(quiet.email);
    assert.deepEqual(Object.keys(off), BASE);
    assert.equal(off.sharing, false);

    // The answer to a status change has the same shape as the list.
    const disabled = await admin('PATCH', `/admin/api/accounts/${fresh.id}`, { body: { status: 'disabled' } });
    assert.deepEqual(disabled.json, { ...empty, status: 'disabled' });
  });

  it('shows one account with its last 60 days, oldest first, and writes account.view to the audit log each time', async () => {
    assert.deepEqual(views(sharer.id), []);
    const res = await admin('GET', `/admin/api/accounts/${sharer.id}`);
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.json), ['account', 'progress']);
    assert.deepEqual(res.json.account, await listed(sharer.email));
    assert.deepEqual(Object.keys(res.json.progress), ['consentDay', 'streak', 'updatedDay', 'days']);
    assert.equal(res.json.progress.consentDay, dayAt());
    assert.equal(res.json.progress.streak, 12);
    assert.equal(res.json.progress.updatedDay, dayAt());
    // Only days that have a row; not tomorrow, not the day 60 days back, not the one 399 days back.
    assert.deepEqual(res.json.progress.days, [
      { day: dayAt(-59), prayers: 2, onTime: 2, pages: 2, adhkar: 2, tasbih: 2 },
      { day: dayAt(-7), prayers: 5, onTime: 5, pages: 60, adhkar: 12, tasbih: 100000 },
      { day: dayAt(-6), prayers: 3, onTime: 1, pages: 10, adhkar: 12, tasbih: 33 },
      { day: dayAt(-1), prayers: 4, onTime: 4, pages: 0, adhkar: 1, tasbih: 0 },
      { day: dayAt(), prayers: 5, onTime: 4, pages: 2, adhkar: 3, tasbih: 100 },
    ]);
    assert.equal(res.headers['cache-control'], 'no-store');

    assert.deepEqual(views(sharer.id), [{ admin_email: ADMIN_EMAIL, action: 'account.view', target_id: sharer.id, at: s.clock.t }]);
    await admin('GET', `/admin/api/accounts/${sharer.id}`);
    assert.equal(views(sharer.id).length, 2, 'every look leaves its own row');

    // Sharing with nothing sent yet.
    const empty = await admin('GET', `/admin/api/accounts/${fresh.id}`);
    assert.deepEqual(empty.json.progress, { consentDay: dayAt(), streak: 0, updatedDay: null, days: [] });

    // The log shows it to the admins.
    const log = await admin('GET', '/admin/api/audit');
    assert.deepEqual(log.json.items.slice(0, 3).map((row) => [row.admin, row.action, row.targetId]), [
      [ADMIN_EMAIL, 'account.view', fresh.id],
      [ADMIN_EMAIL, 'account.view', sharer.id],
      [ADMIN_EMAIL, 'account.view', sharer.id],
    ]);
  });

  it('lets nobody look without the admin cookie, and writes no row for a look that showed nothing', async () => {
    const before = s.db.prepare('SELECT COUNT(*) AS n FROM audit').get().n;
    for (const options of [{ host: 'admin' }, { host: 'admin', token: sharer.token }, { host: 'admin', cookie: `__Secure-wirdi_admin=${randomBytes(32).toString('base64url')}` }]) {
      const res = await s.call('GET', `/admin/api/accounts/${sharer.id}`, options);
      assert.equal(res.status, 401);
      assert.equal(res.text.includes('prayers'), false);
    }
    assert.equal((await s.call('GET', `/admin/api/accounts/${sharer.id}`, { host: 'app', cookie })).status, 404, 'the app host has no admin side');
    for (const id of ['ffffffffffffffffffffffff', 'not-an-id', sharer.id.toUpperCase()]) {
      const res = await admin('GET', `/admin/api/accounts/${id}`);
      assert.equal(res.status, 404, id);
      assert.equal(res.json.error, 'not_found');
    }
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM audit').get().n, before);
  });

  it('returns nothing of the progress for an account that does not share', async () => {
    const res = await admin('GET', `/admin/api/accounts/${quiet.id}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { account: await listed(quiet.email), progress: null });
    assert.deepEqual(Object.keys(res.json.account), BASE);
    assert.equal(views(quiet.id).length, 1, 'the look is logged all the same');

    // Even if rows and a streak were somehow there for such an account, none of it comes out.
    // (The two numbers are long so that they cannot turn up by chance inside an account id.)
    s.db.prepare('INSERT INTO progress (account_id, day, prayers, on_time, pages, adhkar, tasbih, updated_day) VALUES (?, ?, 5, 5, 44, 11, 123456789, ?)').run(quiet.id, dayAt(), dayAt());
    s.db.prepare('UPDATE accounts SET streak = 987654321 WHERE id = ?').run(quiet.id);
    try {
      const detail = await admin('GET', `/admin/api/accounts/${quiet.id}`);
      assert.equal(detail.json.progress, null);
      const list = await admin('GET', `/admin/api/accounts?q=${encodeURIComponent(quiet.email)}`);
      const app = await s.call('GET', '/api/v1/account', { token: quiet.token });
      assert.equal(app.json.account.shareProgress, false);
      for (const text of [detail.text, list.text, app.text]) {
        for (const word of ['streak', 'last7', 'prayers', 'onTime', 'tasbih', 'consentDay', '987654321', '123456789']) {
          assert.equal(text.includes(word), false, `the answer holds ${word}`);
        }
      }
      assert.deepEqual(Object.keys(list.json.items[0]), BASE);
    } finally {
      s.db.prepare('DELETE FROM progress WHERE account_id = ?').run(quiet.id);
      s.db.prepare('UPDATE accounts SET streak = 0 WHERE id = ?').run(quiet.id);
    }
  });

  it('shows nothing any more once the person stopped sharing', async () => {
    const a = await s.signUp('changed-mind@example.com', SHARE);
    await put(a, { streak: 30, days: [line(0, 5, 5, 20, 12, 900), line(-1, 5, 5, 20, 12, 900)] });
    assert.equal((await admin('GET', `/admin/api/accounts/${a.id}`)).json.progress.days.length, 2);
    assert.equal((await patch(a, { shareProgress: false })).status, 200);

    const detail = await admin('GET', `/admin/api/accounts/${a.id}`);
    assert.equal(detail.json.progress, null);
    assert.equal(detail.json.account.sharing, false);
    assert.deepEqual(Object.keys(await listed(a.email)), BASE);
    assert.equal(/streak|last7|prayers|tasbih/.test(detail.text), false);
  });

  it('erases the progress when an admin deletes the account', async () => {
    const a = await s.signUp('removed@example.com', SHARE);
    await put(a, { streak: 3, days: [line(0), line(-1), line(-2)] });
    assert.equal(rowsOf(a.id).length, 3);
    assert.equal((await admin('DELETE', `/admin/api/accounts/${a.id}`)).status, 204);
    assert.deepEqual(rowsOf(a.id), []);
    assert.equal((await admin('GET', `/admin/api/accounts/${a.id}`)).status, 404);
  });

  it('counts the last 7 and the last 60 days from the server day, and says when rows were last sent', async () => {
    const sent = dayAt();
    s.clock.t += DAY_MS;
    await login();
    // A day later the row for "tomorrow" is today's, and the one of six days ago has left the week.
    assert.deepEqual((await listed(sharer.email)).last7, { prayers: 10, onTime: 8, pages: 3, adhkar: 5, days: 3 });
    const res = await admin('GET', `/admin/api/accounts/${sharer.id}`);
    assert.equal(res.json.progress.updatedDay, sent);
    assert.equal(res.json.progress.consentDay, sent);
    assert.deepEqual(res.json.progress.days.map((d) => d.day), [dayAt(-8), dayAt(-7), dayAt(-2), dayAt(-1), dayAt()]);

    await put(sharer, { streak: 13, days: [line(0, 2, 2, 0, 0, 0)] });
    const after = await admin('GET', `/admin/api/accounts/${sharer.id}`);
    assert.equal(after.json.progress.updatedDay, dayAt());
    assert.equal(after.json.progress.streak, 13);
    assert.deepEqual(after.json.progress.days.at(-1), { day: dayAt(), prayers: 2, onTime: 2, pages: 0, adhkar: 0, tasbih: 0 });
  });
});

describe('shared progress: switched off on the server (ALLOW_SHARING=0, the default)', () => {
  let s;
  const { dayAt, line, put, patch, rowsOf, stored, rowCount } = tools(() => s);
  const closed = (res, what) => {
    assert.equal(res.status, 403, what);
    assert.equal(res.json.error, 'sharing_closed', what);
    assert.deepEqual(Object.keys(res.json), ['error', 'message']);
  };
  before(async () => {
    // No option at all: a server that was not told otherwise takes no shared progress.
    s = await startApp();
  });
  after(() => s.close());

  it('says so to the app, and opens accounts and backups as usual', async () => {
    assert.equal(s.app.config.allowSharing, false);
    assert.equal((await s.call('GET', '/api/v1/content')).json.sharing, false);
    const a = await s.signUp('usual@example.com');
    assert.deepEqual(stored(a.id), { share_progress: 0, share_consent_day: null, streak: 0 });
    // Saying "no" to sharing in so many words is fine too.
    const no = await s.signUp('said-no@example.com', { shareProgress: false, shareConsent: true });
    assert.equal(stored(no.id).share_progress, 0);
    const backup = await s.call('PUT', '/api/v1/backup', { token: a.token, body: { data: Buffer.from('sealed').toString('base64'), baseVersion: 0 } });
    assert.equal(backup.status, 200);
    assert.equal((await s.call('GET', '/api/v1/backup', { token: a.token })).status, 200);
    assert.equal((await patch(a, { lang: 'fr' })).json.account.lang, 'fr');
    assert.equal((await s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email: a.email, authKey: a.authKey, platform: 'ios' } })).status, 200);
  });

  it('refuses a sign-up that asks to share (403 sharing_closed) and makes no account', async () => {
    const good = { email: 'wants@example.com', authKey: randomKey(), salt: randomSalt(), lang: 'ar', platform: 'android', consent: true };
    for (const change of [SHARE, { shareProgress: true }, { shareProgress: true, shareConsent: false }]) {
      closed(await s.call('POST', '/api/v1/accounts', { ip: freshAddress(), body: { ...good, ...change } }), JSON.stringify(change));
    }
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE email = ?').get(good.email).n, 0);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE a.email = ?').get(good.email).n, 0);
    // A value that is not true or false is still a plain mistake, not a closed door.
    for (const change of [{ shareProgress: 'true', shareConsent: true }, { shareProgress: 1 }, { shareProgress: null }]) {
      const res = await s.call('POST', '/api/v1/accounts', { ip: freshAddress(), body: { ...good, ...change } });
      assert.equal(res.status, 400, JSON.stringify(change));
    }
    // The same person without the wish to share gets the account.
    const res = await s.call('POST', '/api/v1/accounts', { ip: freshAddress(), body: good });
    assert.equal(res.status, 201);
    assert.equal(res.json.account.shareProgress, false);
  });

  it('refuses to switch sharing on (403 sharing_closed), also together with another change, and changes nothing', async () => {
    const a = await s.signUp('later@example.com');
    closed(await patch(a, SHARE), 'with consent');
    closed(await patch(a, { shareProgress: true }), 'without consent');
    closed(await patch(a, { lang: 'ar', ...SHARE }), 'with a language');
    const newKey = randomKey();
    closed(await s.call('PATCH', '/api/v1/account', { token: a.token, ip: freshAddress(), body: { ...SHARE, authKey: a.authKey, newAuthKey: newKey, newSalt: randomSalt() } }), 'with a password change');
    assert.deepEqual(stored(a.id), { share_progress: 0, share_consent_day: null, streak: 0 });
    const me = await s.call('GET', '/api/v1/account', { token: a.token });
    assert.equal(me.json.account.lang, 'en', 'the language that came with it was not changed');
    assert.equal(me.json.account.shareProgress, false);
    // The password is the old one still.
    assert.equal((await s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email: a.email, authKey: a.authKey, platform: 'android' } })).status, 200);
    assert.equal((await s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email: a.email, authKey: newKey, platform: 'android' } })).status, 401);
    // Switching off is never refused.
    assert.equal((await patch(a, { shareProgress: false })).status, 200);
    assert.equal((await patch(a, { shareProgress: 'true', shareConsent: true })).status, 400);
  });

  it('answers 403 sharing_closed to every PUT /api/v1/progress and stores nothing', async () => {
    const a = await s.signUp('sender@example.com');
    closed(await put(a, { streak: 4, days: [line(0)] }), 'a good body');
    closed(await put(a, { streak: 'junk', days: 7 }), 'a bad body');
    closed(await put(a, {}), 'an empty body');
    // Before the token is read: with none, and with one that is no session.
    closed(await s.call('PUT', '/api/v1/progress', { body: { streak: 1, days: [] } }), 'no token');
    closed(await s.call('PUT', '/api/v1/progress', { token: randomBytes(32).toString('base64url'), body: { streak: 1, days: [line(0)] } }), 'a forged token');
    assert.equal(rowCount(), 0);
    assert.equal(stored(a.id).streak, 0);
    assert.equal((await s.call('GET', '/api/v1/progress', { token: a.token })).status, 405);
  });

  it('tells the dashboard that sharing is off, and shows no account as sharing', async () => {
    await addAdmin(s.app.store, ADMIN_EMAIL, ADMIN_PASSWORD, s.clock.t);
    const cookie = cookieOf(await s.call('POST', '/admin/api/login', { host: 'admin', ip: freshAddress(), body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } }));
    const overview = await s.call('GET', '/admin/api/overview', { host: 'admin', cookie });
    assert.equal(overview.status, 200);
    assert.equal(overview.json.sharing, false);
    const list = await s.call('GET', '/admin/api/accounts', { host: 'admin', cookie });
    assert.ok(list.json.items.length >= 4);
    assert.ok(list.json.items.every((item) => item.sharing === false && item.streak === undefined && item.last7 === undefined));
    // On a server that takes shared progress the overview says so.
    const open = await startApp({ allowSharing: true });
    try {
      await addAdmin(open.app.store, ADMIN_EMAIL, ADMIN_PASSWORD, open.clock.t);
      const mine = cookieOf(await open.call('POST', '/admin/api/login', { host: 'admin', ip: freshAddress(), body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } }));
      assert.equal((await open.call('GET', '/admin/api/overview', { host: 'admin', cookie: mine })).json.sharing, true);
      assert.equal((await open.call('GET', '/api/v1/content')).json.sharing, true);
    } finally {
      await open.close();
    }
  });

  it('erases nothing when it is switched off later: no new progress arrives, and each person can still erase theirs', async () => {
    // A server that took shared progress, with two people who share.
    let open = await startApp({ allowSharing: true });
    const dataDir = open.dataDir;
    const get = () => open;
    const t = tools(get);
    const stays = await open.signUp('stays@example.com', SHARE);
    const stops = await open.signUp('stops@example.com', SHARE);
    const leaves = await open.signUp('leaves@example.com', SHARE);
    for (const person of [stays, stops, leaves]) assert.equal((await t.put(person, { streak: 9, days: [t.line(0), t.line(-1)] })).status, 204);
    await addAdmin(open.app.store, ADMIN_EMAIL, ADMIN_PASSWORD, open.clock.t);
    await open.app.close();

    // The owner switches it to 0 and starts the server again.
    open = await startApp({ dataDir, allowSharing: false });
    try {
      assert.equal(t.rowCount(), 6, 'switching it off erased rows');
      for (const person of [stays, stops, leaves]) assert.deepEqual(t.stored(person.id), { share_progress: 1, share_consent_day: t.dayAt(), streak: 9 });
      assert.equal((await open.call('GET', '/api/v1/account', { token: stays.token })).json.account.shareProgress, true);

      // Nothing new is taken, also from a person who agreed to share before.
      const late = await t.put(stays, { streak: 10, days: [t.line(0, 1, 1, 1, 1, 1), t.line(1)] });
      assert.equal(late.status, 403);
      assert.equal(late.json.error, 'sharing_closed');
      assert.equal(t.rowsOf(stays.id).length, 2);
      assert.equal(t.rowsOf(stays.id).at(-1).prayers, 5, 'the stored day was not replaced');
      assert.equal(t.stored(stays.id).streak, 9);
      // Agreeing again changes nothing either: the door is closed, the first consent day stays.
      assert.equal((await t.patch(stays, SHARE)).json.error, 'sharing_closed');

      // What is stored can still be seen by an admin, with the trace it leaves.
      const cookie = cookieOf(await open.call('POST', '/admin/api/login', { host: 'admin', ip: freshAddress(), body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } }));
      const detail = await open.call('GET', `/admin/api/accounts/${stays.id}`, { host: 'admin', cookie });
      assert.equal(detail.json.progress.days.length, 2);
      assert.equal(detail.json.account.sharing, true);

      // One person stops sharing: their rows go in that step. Another erases the account.
      const off = await t.patch(stops, { shareProgress: false });
      assert.equal(off.status, 200);
      assert.equal(off.json.account.shareProgress, false);
      assert.deepEqual(t.rowsOf(stops.id), []);
      assert.deepEqual(t.stored(stops.id), { share_progress: 0, share_consent_day: null, streak: 0 });
      // And cannot come back while it is closed.
      assert.equal((await t.patch(stops, SHARE)).json.error, 'sharing_closed');
      const gone = await open.call('DELETE', '/api/v1/account', { token: leaves.token, ip: freshAddress(), body: { authKey: leaves.authKey } });
      assert.equal(gone.status, 204);
      assert.deepEqual(t.rowsOf(leaves.id), []);
      assert.equal(t.rowsOf(stays.id).length, 2, 'the person who did nothing keeps their rows');
    } finally {
      await open.close();
    }
  });
});

// The tables as the server made them before shared progress existed.
const OLD_SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  auth_salt     BLOB NOT NULL,
  auth_hash     BLOB NOT NULL,
  kdf_salt      TEXT NOT NULL,
  created_day   TEXT NOT NULL,
  last_seen_day TEXT NOT NULL,
  lang          TEXT NOT NULL,
  platform      TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled'))
);
CREATE INDEX IF NOT EXISTS accounts_created ON accounts (created_day);
CREATE INDEX IF NOT EXISTS accounts_seen ON accounts (last_seen_day);
CREATE TABLE IF NOT EXISTS sessions (
  id          INTEGER PRIMARY KEY,
  token_hash  BLOB NOT NULL UNIQUE,
  account_id  TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  expires_day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account_id);
CREATE TABLE IF NOT EXISTS backups (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  version    INTEGER NOT NULL,
  day        TEXT NOT NULL,
  data       BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS pulse_totals (
  day      TEXT NOT NULL,
  lang     TEXT NOT NULL,
  platform TEXT NOT NULL,
  reports  INTEGER NOT NULL DEFAULT 0,
  prayers  INTEGER NOT NULL DEFAULT 0,
  pages    INTEGER NOT NULL DEFAULT 0,
  adhkar   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, lang, platform)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS admins (
  email      TEXT PRIMARY KEY,
  pass_salt  BLOB NOT NULL,
  pass_hash  BLOB NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash  BLOB PRIMARY KEY,
  admin_email TEXT NOT NULL REFERENCES admins (email) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          INTEGER NOT NULL,
  admin_email TEXT NOT NULL,
  action      TEXT NOT NULL,
  target_id   TEXT
);
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value BLOB NOT NULL
);
`;

describe('a database made by the older server', () => {
  const shape = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => `${c.name} ${c.type} notnull=${c.notnull} default=${c.dflt_value} pk=${c.pk}`);

  /** Writes an old database with one account in it, as a phone of that time left it: signed in, with a backup. */
  function oldDatabase(extraSql = '') {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wirdi-old-'));
    const db = new DatabaseSync(path.join(dataDir, 'wirdi.db'));
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    db.exec(OLD_SCHEMA);
    db.exec(extraSql);
    const person = { id: randomBytes(12).toString('hex'), email: 'early@example.com', authKey: randomKey(), token: randomBytes(32).toString('base64url') };
    const authSalt = randomBytes(16);
    const authHash = scryptSync(Buffer.from(person.authKey, 'hex'), authSalt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    db.prepare(`INSERT INTO accounts (id, email, auth_salt, auth_hash, kdf_salt, created_day, last_seen_day, lang, platform)
                VALUES (?, ?, ?, ?, ?, '2026-11-01', '2026-12-01', 'ar', 'android')`).run(person.id, person.email, authSalt, authHash, randomSalt());
    db.prepare('INSERT INTO sessions (token_hash, account_id, expires_day) VALUES (?, ?, ?)').run(createHash('sha256').update(person.token).digest(), person.id, '2027-02-01');
    db.prepare('INSERT INTO backups (account_id, version, day, data) VALUES (?, 3, ?, ?)').run(person.id, '2026-12-01', Buffer.from('sealed by the old phone'));
    db.close();
    return { dataDir, person };
  }

  it('gets the new columns and the progress table on start, and keeps what it held', async () => {
    const { dataDir, person } = oldDatabase();
    let s = await startApp({ dataDir, allowSharing: true });
    const { line, put, patch, rowsOf, stored, dayAt } = tools(() => s);
    try {
      const names = s.db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name);
      for (const column of ['share_progress', 'share_consent_day', 'streak']) assert.ok(names.includes(column), `${column} is missing`);
      assert.ok(s.db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = 'progress'").get());
      // The tables that came later still (the Quran text, the facts and their counters) are made too, empty.
      for (const table of ['quran_text', 'facts', 'content_versions']) {
        assert.ok(s.db.prepare("SELECT 1 AS yes FROM sqlite_master WHERE type = 'table' AND name = ?").get(table), `${table} is missing`);
        assert.equal(s.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0);
      }
      assert.deepEqual((await s.call('GET', '/api/v1/content')).json, { quran: null, facts: { version: 0, count: 0 }, signup: true, sharing: true });

      // The old account is as it was: nothing shared, still signed in, the backup untouched.
      assert.deepEqual(stored(person.id), { share_progress: 0, share_consent_day: null, streak: 0 });
      const me = await s.call('GET', '/api/v1/account', { token: person.token });
      assert.equal(me.status, 200);
      assert.equal(me.json.account.email, person.email);
      assert.equal(me.json.account.shareProgress, false);
      assert.deepEqual(me.json.account.backup, { version: 3, bytes: 23, at: '2026-12-01' });
      const signIn = await s.call('POST', '/api/v1/sessions', { ip: freshAddress(), body: { email: person.email, authKey: person.authKey, platform: 'android' } });
      assert.equal(signIn.status, 200);
      assert.equal((await put(person, { streak: 1, days: [line(0)] })).json.error, 'sharing_off');

      // The new part works on it.
      assert.equal((await patch(person, SHARE)).status, 200);
      assert.equal((await put(person, { streak: 6, days: [line(0), line(-1)] })).status, 204);
      assert.equal(rowsOf(person.id).length, 2);
      assert.throws(() => s.db.prepare('UPDATE accounts SET share_progress = 2 WHERE id = ?').run(person.id), /CHECK|constraint/i);

      // The same tables as a database that was made new today.
      const made = await startApp();
      try {
        assert.deepEqual(shape(s.db, 'accounts').sort(), shape(made.db, 'accounts').sort());
        assert.deepEqual(shape(s.db, 'progress'), shape(made.db, 'progress'));
        for (const table of ['quran_text', 'facts', 'content_versions']) assert.deepEqual(shape(s.db, table), shape(made.db, table), table);
        assert.throws(() => made.db.prepare("INSERT INTO accounts (id, email, auth_salt, auth_hash, kdf_salt, created_day, last_seen_day, lang, platform, share_progress) VALUES ('x', 'x@example.com', x'00', x'00', 'ab', '2026-12-20', '2026-12-20', 'en', 'web', 2)").run(), /CHECK|constraint/i);
      } finally {
        await made.close();
      }

      // A second start changes nothing and loses nothing.
      await s.app.close();
      s = await startApp({ dataDir, allowSharing: true });
      assert.equal(s.db.prepare('PRAGMA table_info(accounts)').all().length, names.length);
      assert.deepEqual(stored(person.id), { share_progress: 1, share_consent_day: dayAt(), streak: 6 });
      assert.equal(rowsOf(person.id).length, 2);
      assert.equal((await s.call('GET', '/api/v1/account', { token: person.token })).json.account.shareProgress, true);
    } finally {
      await s.close();
    }
  });

  it('finishes an upgrade that was only half done', async () => {
    const { dataDir, person } = oldDatabase('ALTER TABLE accounts ADD COLUMN streak INTEGER NOT NULL DEFAULT 0;');
    const s = await startApp({ dataDir, allowSharing: true });
    try {
      const names = s.db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name);
      assert.equal(names.filter((name) => name === 'streak').length, 1);
      assert.ok(names.includes('share_progress') && names.includes('share_consent_day'));
      assert.equal((await s.call('GET', '/api/v1/account', { token: person.token })).json.account.shareProgress, false);
    } finally {
      await s.close();
    }
  });
});
