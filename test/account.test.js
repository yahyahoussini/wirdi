// The optional account against a stand-in server: every flow, every failure, the progress summary,
// the quiet upkeep, and that the sign-in never ends up in the app's data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installStorage, fakeServer } from './account-helpers.js';
import { deriveKeys, sealBackup, openBackup } from '../server/public/kdf.js';
import * as S from '../src/state.js';
import { setLang } from '../src/i18n/index.js';
import { createApi, ApiError } from '../src/account/api.js';
import { makeAccount, account, dataMark, UPKEEP_EVERY_MS, MIN_PASSWORD, checkCreate, checkSignIn, checkNewPassword } from '../src/account/index.js';
import { getSession, isSignedIn, startSession, forgetSession, _reloadSession } from '../src/account/session.js';
import { progressSummary, daySummary, SHARED_DAYS } from '../src/account/progress.js';
import { addDays } from '../src/lib/dates.js';
import { itemsOf } from '../src/content/index.js';

const storage = installStorage();
const EMAIL = 'amina@example.com';
const PASSWORD = 'correct horse 42';
const SALT = '0123456789abcdef0123456789abcdef';
const TODAY = '2026-12-20';
const hex = (bytes) => Buffer.from(bytes).toString('hex');
// Deriving keys takes a moment, so the keys of the test account are worked out once.
const KEYS = await deriveKeys(PASSWORD, EMAIL, SALT);

const failsWith = (promise, code) => assert.rejects(promise, (err) => err instanceof ApiError && err.code === code, `expected the code "${code}"`);
const sentTexts = (server) => server.calls.map((c) => `${c.url} ${c.text} ${JSON.stringify(c.headers)}`).join('\n');

/** A phone that has been through the first-start screens and logged a little, a server, and a clock. */
function phone() {
  storage.clear();
  _reloadSession();
  S._reset('');
  setLang('en');
  S.setSetting('lang', 'en');
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
  S.finishOnboarding();
  S.setPrayer(TODAY, 'fajr', 'on');
  S.setPrayer(TODAY, 'dhuhr', 'late');
  const server = fakeServer({ today: TODAY });
  const clock = { t: new Date(2026, 11, 20, 10, 0).getTime() };
  const acc = makeAccount({ api: createApi({ base: 'https://wirdi.test', fetch: server.fetch }), now: () => clock.t });
  return { server, clock, acc };
}

/** Puts the test account on the server and signs this phone in, without the slow key derivation. */
function seed(server, { share = true, backup = null } = {}) {
  const a = { id: 'id-seed', email: EMAIL, authKey: KEYS.authKey, salt: SALT, lang: 'en', platform: 'web', status: 'active', share, backup, progress: new Map(), streak: 0 };
  server.accounts.set(EMAIL, a);
  const token = `seeded-${'t'.repeat(36)}`;
  server.tokens.set(token, EMAIL);
  startSession({ email: EMAIL, token, backupKey: hex(KEYS.backupKey), share, backupVersion: backup ? backup.version : 0 });
  return a;
}

async function opened(key, data) {
  return JSON.parse(new TextDecoder().decode(await openBackup(key, Uint8Array.from(Buffer.from(data, 'base64')))));
}

// --- the forms ---------------------------------------------------------------------------------

test('a form says what is missing before anything is sent', () => {
  const ok = { email: EMAIL, password: PASSWORD, again: PASSWORD, agree: true };
  assert.equal(MIN_PASSWORD, 10);
  assert.equal(checkCreate(ok), '');
  assert.equal(checkCreate({ ...ok, email: '  ' }), 'need_email');
  assert.equal(checkCreate({ ...ok, email: 'amina@example' }), 'need_email_shape');
  assert.equal(checkCreate({ ...ok, email: 'أمينة@example.com' }), 'need_email_shape');
  assert.equal(checkCreate({ ...ok, password: '', again: '' }), 'need_password');
  assert.equal(checkCreate({ ...ok, password: 'nine chars', again: 'nine chars' }), '');
  assert.equal(checkCreate({ ...ok, password: 'too short', again: 'too short' }), 'need_password_length');
  assert.equal(checkCreate({ ...ok, again: 'something else' }), 'need_password_match');
  assert.equal(checkCreate({ ...ok, agree: false }), 'need_consent');
  assert.equal(checkCreate({ ...ok, agree: 'yes' }), 'need_consent', 'only a real yes counts');
  assert.equal(checkSignIn({ email: ' Amina@Example.com ', password: 'x' }), '');
  assert.equal(checkSignIn({ email: '', password: 'x' }), 'need_email');
  assert.equal(checkSignIn({ email: EMAIL, password: '' }), 'need_password');
  assert.equal(checkNewPassword({ current: '', password: PASSWORD, again: PASSWORD }), 'need_password');
  assert.equal(checkNewPassword({ current: 'x', password: 'short', again: 'short' }), 'need_password_length');
  assert.equal(checkNewPassword({ current: 'x', password: PASSWORD, again: `${PASSWORD}!` }), 'need_password_match');
  assert.equal(checkNewPassword({ current: 'x', password: PASSWORD, again: PASSWORD }), '');
});

// --- create ------------------------------------------------------------------------------------

test('create: the keys are made on the phone, only the auth key is sent, and the sign-in is kept apart from the data', async () => {
  const { server, acc } = phone();
  await acc.create({ email: '  Amina@Example.com ', password: PASSWORD, again: PASSWORD, agree: true });

  assert.deepEqual(server.calls.map((c) => `${c.method} ${c.path}`), ['POST accounts', 'PUT progress', 'PUT backup']);
  const sent = server.calls[0].body;
  assert.deepEqual(Object.keys(sent).sort(), ['authKey', 'consent', 'email', 'lang', 'platform', 'salt', 'shareConsent', 'shareProgress']);
  assert.deepEqual([sent.email, sent.lang, sent.platform, sent.consent, sent.shareProgress, sent.shareConsent], [EMAIL, 'en', 'web', true, true, true]);
  assert.match(sent.salt, /^[0-9a-f]{32}$/);
  const keys = await deriveKeys(PASSWORD, EMAIL, sent.salt);
  assert.equal(sent.authKey, keys.authKey, 'the auth key follows the key derivation of the server README');
  assert.ok(!sentTexts(server).includes(PASSWORD), 'the password is never sent');
  assert.ok(!sentTexts(server).includes(hex(keys.backupKey)), 'the backup key is never sent');

  // The session: under its own key on the phone, with what the brief lists and no password.
  const saved = JSON.parse(storage.getItem('wirdi-account'));
  assert.deepEqual([saved.email, saved.backupKey, saved.share, saved.backupVersion, saved.backupDay, saved.sharedDay, saved.syncDay, saved.lastResult],
    [EMAIL, hex(keys.backupKey), true, 1, TODAY, TODAY, TODAY, 'ok']);
  assert.equal(saved.token, [...server.tokens.keys()][0]);
  assert.ok(!storage.getItem('wirdi-account').includes(PASSWORD) && !storage.getItem('wirdi-account').includes(keys.authKey));

  // The app's own data: no trace of the session, in the backup file or in what is saved on the phone.
  S.saveNow();
  for (const text of [S.exportBackup(), storage.getItem('wirdi-state'), JSON.stringify(S.getState())]) {
    for (const secret of [saved.token, saved.backupKey, EMAIL, PASSWORD]) assert.ok(!text.includes(secret));
  }
  assert.deepEqual(storage.keys().sort(), ['wirdi-account', 'wirdi-state']);

  // The server holds a backup it cannot read; the backup key opens it.
  const stored = server.accounts.get(EMAIL).backup;
  assert.ok(!Buffer.from(stored.data, 'base64').toString('latin1').includes('fajr'));
  const file = await opened(keys.backupKey, stored.data);
  assert.equal(file.app, 'wirdi');
  assert.deepEqual(file.state.days[TODAY].p, { fajr: 'on', dhuhr: 'late' });
  assert.equal(server.accounts.get(EMAIL).progress.get(TODAY).prayers, 2);

  // After a restart of the app the phone is still signed in.
  _reloadSession();
  assert.equal(isSignedIn(), true);
  assert.equal(getSession().email, EMAIL);
});

test('create: nothing is sent while the form is incomplete, and the box must be ticked', async () => {
  const { server, acc } = phone();
  const ok = { email: EMAIL, password: PASSWORD, again: PASSWORD, agree: true };
  await failsWith(acc.create({ ...ok, email: '' }), 'need_email');
  await failsWith(acc.create({ ...ok, email: 'not an email' }), 'need_email_shape');
  await failsWith(acc.create({ ...ok, password: '', again: '' }), 'need_password');
  await failsWith(acc.create({ ...ok, password: 'short', again: 'short' }), 'need_password_length');
  await failsWith(acc.create({ ...ok, again: 'another password' }), 'need_password_match');
  await failsWith(acc.create({ ...ok, agree: false }), 'need_consent');
  await failsWith(acc.create({}), 'need_email');
  assert.equal(server.calls.length, 0);
  assert.equal(isSignedIn(), false);
});

test('create: each refusal of the server has its own name, and leaves the phone signed out', async () => {
  const { server, acc } = phone();
  const form = { email: EMAIL, password: PASSWORD, again: PASSWORD, agree: true };
  seed(server);
  forgetSession();
  await failsWith(acc.create(form), 'exists');
  server.next(403, { error: 'signup_closed', message: 'x' });
  await failsWith(acc.create(form), 'signup_closed');
  server.next(429, { error: 'rate_limited', message: 'x' }, { 'Retry-After': '300' });
  await failsWith(acc.create(form), 'rate_limited');
  server.next(503, { error: 'busy', message: 'x' });
  await failsWith(acc.create(form), 'busy');
  server.next(500, { error: 'server_error', message: 'x' });
  await failsWith(acc.create(form), 'server_error');
  server.next(400, { error: 'bad_request', message: 'x' });
  await failsWith(acc.create(form), 'bad_request');
  // An answer that says "created" without a token is not believed.
  server.next(201, { account: { email: EMAIL } });
  await failsWith(acc.create(form), 'server_error');
  server.offline = true;
  await failsWith(acc.create(form), 'network');
  assert.equal(isSignedIn(), false);
  assert.equal(storage.getItem('wirdi-account'), null);
});

test('create: the account stands even when its first backup cannot be saved yet', async () => {
  const { server, acc } = phone();
  const realFetch = server.fetch;
  server.fetch = async (url, init) => {
    if (init.method === 'PUT') throw new TypeError('fetch failed');
    return realFetch(url, init);
  };
  const flaky = makeAccount({ api: createApi({ base: 'https://wirdi.test', fetch: (...a) => server.fetch(...a) }) });
  await flaky.create({ email: EMAIL, password: PASSWORD, again: PASSWORD, agree: true });
  assert.equal(isSignedIn(), true);
  assert.deepEqual([getSession().backupVersion, getSession().lastResult], [0, 'network']);
  assert.equal(acc !== flaky, true);
});

// --- what the server offers ----------------------------------------------------------------------

test('create while the server does not offer sharing: no yes is asked for, and nothing about sharing is sent', async () => {
  const { server, clock } = phone();
  server.offers = { signup: true, sharing: false };
  const acc = makeAccount({ api: createApi({ base: 'https://wirdi.test', fetch: server.fetch }), now: () => clock.t, offers: () => server.offers });
  const form = { email: EMAIL, password: PASSWORD, again: PASSWORD };
  assert.equal(checkCreate({ ...form, agree: false, share: false }), '');
  assert.equal(checkCreate({ ...form, agree: false, share: true }), 'need_consent');
  assert.equal(checkCreate({ ...form, agree: false }), 'need_consent', 'left out, the box counts as needed');
  assert.equal(checkCreate({ ...form, password: 'short', again: 'short', share: false }), 'need_password_length', 'the rest of the form is checked as ever');

  await acc.create({ ...form, agree: false });
  assert.deepEqual(server.took(), ['POST accounts', 'PUT backup'], 'no numbers are sent');
  assert.deepEqual([server.accounts.get(EMAIL).share, server.accounts.get(EMAIL).progress.size], [false, 0]);
  assert.deepEqual([getSession().share, getSession().sharedDay, getSession().backupVersion, getSession().lastResult], [false, '', 1, 'ok']);

  // A box that was ticked before the server closed sharing changes nothing: sharing is not sent.
  forgetSession();
  server.accounts.clear();
  server.calls.length = 0;
  await acc.create({ ...form, agree: true });
  assert.deepEqual(Object.keys(server.calls[0].body).sort(), ['authKey', 'consent', 'email', 'lang', 'platform', 'salt']);
  assert.equal(getSession().share, false);
});

test('sharing_closed: the refusal has its own name, an account that agreed earlier sends nothing, and can still erase', async () => {
  const { server, clock } = phone();
  const api = createApi({ base: 'https://wirdi.test', fetch: server.fetch });
  // This phone last heard that sharing is offered; the server has closed it since.
  const stale = makeAccount({ api, now: () => clock.t, offers: () => ({ signup: true, sharing: true }) });
  server.offers.sharing = false;
  await failsWith(stale.create({ email: EMAIL, password: PASSWORD, again: PASSWORD, agree: true }), 'sharing_closed');
  assert.equal(isSignedIn(), false);
  assert.equal(server.accounts.size, 0, 'no account was made');

  // An account that agreed while sharing was open.
  const a = seed(server, { share: true });
  a.progress.set('2026-12-19', { day: '2026-12-19', prayers: 5, onTime: 5, pages: 1, adhkar: 2, tasbih: 33 });
  server.took();
  await failsWith(stale.setSharing(true, true), 'sharing_closed');
  assert.equal(await stale.upkeep(), 'sharing_closed', 'the refusal is kept for the Account page');
  assert.deepEqual(server.took(), ['PATCH account', 'PUT progress', 'PUT backup'], 'the backup goes on as usual');
  assert.deepEqual([getSession().share, getSession().backupVersion, getSession().lastResult], [true, 1, 'sharing_closed']);

  // Once the phone knows, it sends no numbers at all.
  const knows = makeAccount({ api, now: () => clock.t, offers: () => server.offers });
  S.setPrayer(TODAY, 'asr', 'on');
  assert.equal(await knows.upkeep({ force: true }), 'ok');
  assert.deepEqual(server.took(), ['PUT backup']);
  // A backup from another phone settled: still no numbers.
  a.backup = { ...a.backup, version: 9 };
  await failsWith(knows.backUp(), 'conflict');
  await knows.backUp({ keepPhone: true });
  assert.deepEqual(server.took(), ['PUT backup', 'PUT backup']);
  assert.equal(a.progress.size, 1, 'what the server held stays until the person erases it');

  // Stopping is always possible, and erases what the server still holds.
  assert.deepEqual(await knows.setSharing(false), { share: false });
  assert.deepEqual([a.share, a.progress.size, getSession().share], [false, 0, false]);
});

// --- sign in, restore --------------------------------------------------------------------------

test('sign in on a second phone: the backup is offered, nothing is sent before the choice, and restore brings the data back', async () => {
  const { server, acc } = phone();
  await acc.create({ email: EMAIL, password: PASSWORD, again: PASSWORD, agree: true });
  const first = JSON.stringify(S.getState().days);

  // The second phone: fresh data, nobody signed in.
  storage.clear();
  _reloadSession();
  S._reset('');
  S.finishOnboarding();
  server.took();
  const result = await acc.signIn({ email: ' AMINA@example.com', password: PASSWORD });
  assert.deepEqual(result, { email: EMAIL, backup: { at: TODAY } });
  assert.deepEqual(server.took(), ['POST accounts/salt', 'POST sessions']);
  assert.deepEqual([getSession().conflict, getSession().backupVersion, getSession().share], [1, 0, true]);
  assert.ok(!sentTexts(server).includes(PASSWORD));

  // Until the person chooses, the upkeep sends nothing: an empty phone must not overwrite the account.
  assert.equal(await acc.upkeep(), 'conflict');
  assert.deepEqual(server.took(), []);
  await failsWith(acc.backUp(), 'conflict');
  assert.deepEqual(server.took(), []);

  assert.deepEqual(await acc.restore(), { at: TODAY });
  assert.deepEqual(server.took(), ['GET backup', 'PUT progress']);
  assert.equal(JSON.stringify(S.getState().days), first);
  assert.deepEqual([getSession().conflict, getSession().backupVersion, getSession().backupDay], [0, 1, TODAY]);
  assert.equal(getSession().backupMark, await dataMark(), 'the restored data counts as backed up');
});

test('sign in to an account without a backup saves this phone at once', async () => {
  const { server, acc } = phone();
  seed(server, { share: false });
  forgetSession();
  const result = await acc.signIn({ email: EMAIL, password: PASSWORD });
  assert.equal(result.backup, null);
  assert.deepEqual(server.took(), ['POST accounts/salt', 'POST sessions', 'PUT backup']);
  assert.deepEqual([getSession().backupVersion, getSession().conflict, getSession().share], [1, 0, false]);
});

test('sign in: a wrong password, an unknown email, a disabled account and a dead connection', async () => {
  const { server, acc } = phone();
  const a = seed(server);
  forgetSession();
  await failsWith(acc.signIn({ email: EMAIL, password: 'not the password' }), 'unauthorized');
  await failsWith(acc.signIn({ email: 'nobody@example.com', password: PASSWORD }), 'unauthorized');
  a.status = 'disabled';
  await failsWith(acc.signIn({ email: EMAIL, password: PASSWORD }), 'disabled');
  a.status = 'active';
  server.next(429, { error: 'rate_limited', message: 'x' });
  await failsWith(acc.signIn({ email: EMAIL, password: PASSWORD }), 'rate_limited');
  // A salt that is not a salt is not used to derive keys.
  server.next(200, { salt: 'nonsense' });
  await failsWith(acc.signIn({ email: EMAIL, password: PASSWORD }), 'server_error');
  server.took();
  await failsWith(acc.signIn({ email: '', password: PASSWORD }), 'need_email');
  await failsWith(acc.signIn({ email: EMAIL, password: '' }), 'need_password');
  assert.deepEqual(server.took(), []);
  server.offline = true;
  await failsWith(acc.signIn({ email: EMAIL, password: PASSWORD }), 'network');
  assert.equal(isSignedIn(), false);
});

test('restore: no backup, a backup this password cannot open, and a backup that is not from Wirdi', async () => {
  const { server, acc } = phone();
  const a = seed(server);
  const before = JSON.stringify(S.getState());
  await failsWith(acc.restore(), 'no_backup');

  const otherKey = (await deriveKeys('another password', EMAIL, SALT)).backupKey;
  const seal = async (key, text) => Buffer.from(await sealBackup(key, new TextEncoder().encode(text))).toString('base64');
  a.backup = { version: 4, at: TODAY, data: await seal(otherKey, S.exportBackup()) };
  await failsWith(acc.restore(), 'cannot_open');
  a.backup = { version: 5, at: TODAY, data: 'AAAA' };
  await failsWith(acc.restore(), 'cannot_open');
  a.backup = { version: 6, at: TODAY, data: await seal(KEYS.backupKey, '{"app":"other","state":{}}') };
  await failsWith(acc.restore(), 'bad_backup');
  server.offline = true;
  await failsWith(acc.restore(), 'network');
  assert.equal(JSON.stringify(S.getState()), before, 'a failed restore changes nothing on the phone');
  assert.equal(getSession().backupVersion, 0);
});

// --- sign out ----------------------------------------------------------------------------------

test('sign out tells the server, forgets the sign-in and keeps the phone\'s data', async () => {
  const { server, acc } = phone();
  seed(server);
  const token = getSession().token;
  const data = JSON.stringify(S.getState());
  await acc.signOut();
  assert.deepEqual(server.calls.map((c) => [c.method, c.path, c.auth]), [['DELETE', 'sessions/current', `Bearer ${token}`]]);
  assert.equal(server.tokens.has(token), false);
  assert.equal(getSession(), null);
  assert.equal(storage.getItem('wirdi-account'), null);
  assert.equal(JSON.stringify(S.getState()), data);

  // Without a connection the phone forgets the sign-in all the same.
  seed(server);
  server.offline = true;
  await acc.signOut();
  assert.equal(getSession(), null);
  // Signed out already: no call.
  server.took();
  await acc.signOut();
  assert.deepEqual(server.took(), []);
});

// --- back up -----------------------------------------------------------------------------------

test('back up now seals the data with the backup key and sends the version it knows', async () => {
  const { server, acc } = phone();
  const a = seed(server);
  assert.deepEqual(await acc.backUp(), { at: TODAY });
  assert.deepEqual(server.calls.map((c) => [c.method, c.path, c.body.baseVersion]), [['PUT', 'backup', 0]]);
  S.setPrayer(TODAY, 'asr', 'on');
  await acc.backUp();
  assert.equal(server.calls[1].body.baseVersion, 1);
  assert.deepEqual([getSession().backupVersion, getSession().backupDay, getSession().lastResult], [2, TODAY, 'ok']);
  assert.equal((await opened(KEYS.backupKey, a.backup.data)).state.days[TODAY].p.asr, 'on');
  assert.notEqual(server.calls[0].body.data, server.calls[1].body.data);
});

test('a backup saved by another phone is never overwritten without the person\'s choice', async () => {
  const { server, acc } = phone();
  const a = seed(server);
  await acc.backUp();
  // Another phone saves version 2.
  const others = await Buffer.from(await sealBackup(KEYS.backupKey, new TextEncoder().encode(JSON.stringify({ app: 'wirdi', state: { settings: { lang: 'fr' }, days: { '2026-12-01': { p: { isha: 'on' }, x: {}, a: {}, t: {}, q: [] } } } })))).toString('base64');
  a.backup = { version: 2, at: TODAY, data: others };

  await assert.rejects(acc.backUp(), (err) => err.code === 'conflict' && err.version === 2);
  assert.equal(a.backup.data, others, 'the other phone\'s backup is still there');
  assert.deepEqual([getSession().conflict, getSession().backupVersion], [2, 1]);
  // Asking again does not even send the data: the person has to choose first.
  server.took();
  await failsWith(acc.backUp(), 'conflict');
  assert.deepEqual(server.took(), []);

  // Choice one: keep this phone's data.
  await acc.backUp({ keepPhone: true });
  // The backup goes on top of the other phone's version; the progress that was held back follows.
  assert.deepEqual(server.calls.map((c) => [c.method, c.path, c.body.baseVersion]), [['PUT', 'backup', 2], ['PUT', 'progress', undefined]]);
  assert.deepEqual([getSession().conflict, getSession().backupVersion, a.backup.version], [0, 3, 3]);
  assert.ok((await opened(KEYS.backupKey, a.backup.data)).state.days[TODAY]);

  // Choice two, after a new conflict: take the server's.
  a.backup = { version: 4, at: TODAY, data: others };
  await failsWith(acc.backUp(), 'conflict');
  await acc.restore();
  assert.equal(S.getState().settings.lang, 'fr');
  assert.deepEqual(Object.keys(S.getState().days), ['2026-12-01']);
  assert.deepEqual([getSession().conflict, getSession().backupVersion], [0, 4]);
});

test('back up: when the account lost its backup, the phone simply saves again', async () => {
  const { server, acc } = phone();
  seed(server);
  startSession({ ...getSession(), backupVersion: 5 });
  await acc.backUp();
  assert.deepEqual(server.calls.map((c) => c.body.baseVersion), [5, 0]);
  assert.equal(getSession().backupVersion, 1);
});

test('back up: too large, a dead connection, a server in trouble, and a sign-in the server has ended', async () => {
  const { server, acc } = phone();
  seed(server);
  server.next(413, { error: 'too_large', message: 'x' });
  await failsWith(acc.backUp(), 'too_large');
  server.next(500, { error: 'server_error', message: 'x' });
  await failsWith(acc.backUp(), 'server_error');
  server.offline = true;
  await failsWith(acc.backUp(), 'network');
  server.offline = false;
  assert.equal(getSession().backupVersion, 0);

  // The server no longer knows the token: the phone forgets it too and keeps only the email, to sign in again.
  server.tokens.clear();
  await failsWith(acc.backUp(), 'ended');
  assert.equal(isSignedIn(), false);
  assert.deepEqual([getSession().email, getSession().ended, getSession().token, getSession().backupKey], [EMAIL, true, '', '']);
  await failsWith(acc.backUp(), 'ended');
  await failsWith(acc.restore(), 'ended');
  await failsWith(acc.setSharing(false), 'ended');
  await failsWith(acc.changePassword({ current: PASSWORD, password: 'a new password', again: 'a new password' }), 'ended');
  await failsWith(acc.deleteAccount({ password: PASSWORD }), 'ended');
});

// --- sharing -----------------------------------------------------------------------------------

test('stop sharing erases the stored progress; starting again needs a clear yes', async () => {
  const { server, acc } = phone();
  const a = seed(server);
  await acc.upkeep();
  assert.equal(a.progress.size, SHARED_DAYS);
  server.took();

  assert.deepEqual(await acc.setSharing(false), { share: false });
  assert.deepEqual(server.calls.map((c) => [c.method, c.path, c.body]), [['PATCH', 'account', { shareProgress: false }]]);
  assert.deepEqual([a.share, a.progress.size, getSession().share, getSession().sharedDay], [false, 0, false, '']);

  // Switched off: the upkeep sends no progress.
  server.took();
  await acc.upkeep({ force: true });
  assert.ok(!server.took().includes('PUT progress'));

  await failsWith(acc.setSharing(true), 'need_consent');
  await failsWith(acc.setSharing(true, 'yes'), 'need_consent');
  assert.deepEqual(server.took(), []);

  assert.deepEqual(await acc.setSharing(true, true), { share: true });
  assert.deepEqual(server.calls.map((c) => [c.method, c.path, c.body && c.body.shareConsent]), [['PATCH', 'account', true], ['PUT', 'progress', undefined]]);
  assert.deepEqual([a.share, a.progress.size, getSession().share, getSession().sharedDay], [true, SHARED_DAYS, true, TODAY]);
});

test('sharing: failures leave the switch where the server has it', async () => {
  const { server, acc } = phone();
  seed(server);
  server.offline = true;
  await failsWith(acc.setSharing(false), 'network');
  assert.equal(getSession().share, true);
  server.offline = false;
  server.next(500, { error: 'server_error', message: 'x' });
  await failsWith(acc.setSharing(false), 'server_error');
  // A server that answers without switching it on has not understood.
  seed(server, { share: false });
  server.next(200, { account: { email: EMAIL } });
  await failsWith(acc.setSharing(true, true), 'bad_request');
  assert.equal(getSession().share, false);
});

// --- change password ---------------------------------------------------------------------------

test('change password: new keys, and a new backup at once because the old one cannot be opened any more', async () => {
  const { server, acc } = phone();
  const a = seed(server);
  await acc.backUp();
  const oldData = a.backup.data;
  // A second phone is signed in too.
  server.tokens.set('other-phone', EMAIL);
  server.took();

  const next = 'a brand new password';
  assert.deepEqual(await acc.changePassword({ current: PASSWORD, password: next, again: next }), { backedUp: true });
  assert.deepEqual(server.calls.map((c) => `${c.method} ${c.path}`), ['GET account', 'POST accounts/salt', 'PATCH account', 'PUT backup']);
  const patch = server.calls[2].body;
  assert.deepEqual(Object.keys(patch).sort(), ['authKey', 'newAuthKey', 'newSalt']);
  assert.equal(patch.authKey, KEYS.authKey);
  assert.notEqual(patch.newSalt, SALT);
  const fresh = await deriveKeys(next, EMAIL, patch.newSalt);
  assert.equal(patch.newAuthKey, fresh.authKey);
  assert.ok(!sentTexts(server).includes(PASSWORD) && !sentTexts(server).includes(next));

  assert.equal(getSession().backupKey, hex(fresh.backupKey));
  assert.deepEqual([getSession().backupVersion, getSession().replaceBackup, a.backup.version], [2, false, 2]);
  assert.notEqual(a.backup.data, oldData);
  assert.ok((await opened(fresh.backupKey, a.backup.data)).state.days[TODAY]);
  await assert.rejects(opened(KEYS.backupKey, a.backup.data), 'the old key does not open the new backup');
  assert.equal(server.tokens.has('other-phone'), false, 'the other phone is signed out');
  assert.equal(isSignedIn(), true);

  // The new password signs in, the old one does not.
  forgetSession();
  await failsWith(acc.signIn({ email: EMAIL, password: PASSWORD }), 'unauthorized');
  assert.equal((await acc.signIn({ email: EMAIL, password: next })).backup.at, TODAY);
  await acc.restore();
});

test('change password: a wrong current password or an incomplete form changes nothing', async () => {
  const { server, acc } = phone();
  const a = seed(server);
  const next = 'a brand new password';
  await failsWith(acc.changePassword({ current: '', password: next, again: next }), 'need_password');
  await failsWith(acc.changePassword({ current: PASSWORD, password: 'short', again: 'short' }), 'need_password_length');
  await failsWith(acc.changePassword({ current: PASSWORD, password: next, again: 'not the same one' }), 'need_password_match');
  assert.deepEqual(server.took(), []);

  await failsWith(acc.changePassword({ current: 'not my password', password: next, again: next }), 'wrong_key');
  assert.equal(a.authKey, KEYS.authKey);
  assert.equal(getSession().backupKey, hex(KEYS.backupKey));
  assert.equal(isSignedIn(), true, 'a mistyped password does not sign the phone out');
  server.next(429, { error: 'rate_limited', message: 'x' });
  await failsWith(acc.changePassword({ current: PASSWORD, password: next, again: next }), 'rate_limited');
  server.offline = true;
  await failsWith(acc.changePassword({ current: PASSWORD, password: next, again: next }), 'network');
  assert.equal(a.authKey, KEYS.authKey);
});

test('change password: a backup another phone saved has to be settled first', async () => {
  const { server, acc } = phone();
  const a = seed(server);
  a.backup = { version: 3, at: TODAY, data: 'AAAA' };
  const next = 'a brand new password';
  await failsWith(acc.changePassword({ current: PASSWORD, password: next, again: next }), 'backup_first');
  assert.deepEqual(server.took(), ['GET account']);
  assert.equal(a.authKey, KEYS.authKey);
  assert.equal(getSession().conflict, 3);
  // Known already: not even asked again.
  await failsWith(acc.changePassword({ current: PASSWORD, password: next, again: next }), 'backup_first');
});

test('change password: when the new backup cannot be saved, the upkeep saves it later and replaces the old one', async () => {
  const { server, clock, acc } = phone();
  const a = seed(server);
  await acc.backUp();
  const realFetch = server.fetch;
  const down = { on: true };
  const flaky = makeAccount({
    api: createApi({ base: 'https://wirdi.test', fetch: async (url, init) => {
      if (down.on && init.method === 'PUT') throw new TypeError('fetch failed');
      return realFetch(url, init);
    } }),
    now: () => clock.t,
  });
  const next = 'a brand new password';
  assert.deepEqual(await flaky.changePassword({ current: PASSWORD, password: next, again: next }), { backedUp: false });
  assert.deepEqual([getSession().replaceBackup, getSession().backupMark, getSession().lastResult, a.backup.version], [true, '', 'network', 1]);
  // Meanwhile the stored backup is the old one: restore says so instead of breaking.
  await failsWith(flaky.restore(), 'cannot_open');

  down.on = false;
  assert.equal(await flaky.upkeep(), 'ok');
  assert.deepEqual([getSession().replaceBackup, a.backup.version], [false, 2]);
  const fresh = await deriveKeys(next, EMAIL, a.salt);
  assert.ok((await opened(fresh.backupKey, a.backup.data)).state);
  assert.equal(acc !== flaky, true);
});

// --- delete ------------------------------------------------------------------------------------

test('delete account asks for the password, erases the account and keeps the phone\'s data', async () => {
  const { server, acc } = phone();
  seed(server);
  const data = JSON.stringify(S.getState());
  await failsWith(acc.deleteAccount({ password: '' }), 'need_password');
  assert.deepEqual(server.took(), []);
  await failsWith(acc.deleteAccount({ password: 'not my password' }), 'wrong_key');
  assert.equal(server.accounts.has(EMAIL), true);
  assert.equal(isSignedIn(), true);
  server.offline = true;
  await failsWith(acc.deleteAccount({ password: PASSWORD }), 'network');
  server.offline = false;
  server.took();

  await acc.deleteAccount({ password: PASSWORD });
  assert.deepEqual(server.calls.map((c) => [c.method, c.path, c.body]), [['POST', 'accounts/salt', { email: EMAIL }], ['DELETE', 'account', { authKey: KEYS.authKey }]]);
  assert.ok(!sentTexts(server).includes(PASSWORD));
  assert.equal(server.accounts.has(EMAIL), false);
  assert.equal(getSession(), null);
  assert.equal(storage.getItem('wirdi-account'), null);
  assert.equal(JSON.stringify(S.getState()), data);
});

// --- shared progress ---------------------------------------------------------------------------

test('the progress summary is built from what the app already keeps', () => {
  phone();
  S._reset('');
  S.finishOnboarding();
  const d = (n) => addDays(TODAY, -n);
  // Today: three prayers logged as prayed (two on time), one missed, two pages, two sets, 133 on the counter.
  S.setPrayer(TODAY, 'fajr', 'on');
  S.setPrayer(TODAY, 'dhuhr', 'on');
  S.setPrayer(TODAY, 'asr', 'late');
  S.setPrayer(TODAY, 'maghrib', 'missed');
  S.readQuranPage(TODAY);
  S.readQuranPage(TODAY);
  S.markSet(TODAY, 'morning', true);
  S.markSet(TODAY, 'evening', true);
  S.markSet(TODAY, 'sleep', true);
  S.markSet(TODAY, 'sleep', false);
  for (const item of itemsOf('wake', 'full')) S.countDhikr(TODAY, 'wake', null, item);
  S.addCount(TODAY, 't-istighfar', 100);
  S.addCount(TODAY, 't-tasbih', 33);
  // Yesterday and the day before: all five, so the streak is two (today is not complete yet).
  for (const key of [d(1), d(2)]) for (const p of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) S.setPrayer(key, p, p === 'isha' ? 'late' : 'on');
  S.toggleQuranDay(d(1));
  // Outside the 14 days: not sent.
  S.setPrayer(d(14), 'fajr', 'on');

  const wakeDone = S.setProgress(TODAY, 'wake', null).done ? 1 : 0;
  assert.deepEqual(daySummary(TODAY), { day: TODAY, prayers: 3, onTime: 2, pages: 2, adhkar: 2 + wakeDone, tasbih: 133 });
  const sum = progressSummary(TODAY);
  assert.equal(sum.streak, 2);
  assert.equal(sum.days.length, 14);
  assert.deepEqual(sum.days.map((x) => x.day), Array.from({ length: 14 }, (_, i) => d(13 - i)), 'oldest first, ending today');
  assert.deepEqual(sum.days[12], { day: d(1), prayers: 5, onTime: 4, pages: 1, adhkar: 0, tasbih: 0 });
  assert.deepEqual(sum.days[0], { day: d(13), prayers: 0, onTime: 0, pages: 0, adhkar: 0, tasbih: 0 }, 'an empty day is sent as zeros, so a cleared day is corrected');
  assert.deepEqual(Object.keys(sum), ['streak', 'days']);
  assert.ok(!JSON.stringify(sum).includes('Casablanca') && !JSON.stringify(sum).includes('33.57'), 'no place in it');
});

test('the progress summary never passes what the server accepts', async () => {
  const { server, acc } = phone();
  const a = seed(server);
  for (let i = 0; i < 70; i++) S.readQuranPage(TODAY);
  S.addCount(TODAY, 't-istighfar', 250000);
  for (const id of ['wake', 'morning', 'evening', 'sleep', 'daily', 'rizq', 'health', 'life', 'afterPrayer:fajr', 'afterPrayer:dhuhr', 'afterPrayer:asr', 'afterPrayer:maghrib', 'afterPrayer:isha']) S.markSet(TODAY, id, true);
  assert.deepEqual(daySummary(TODAY), { day: TODAY, prayers: 2, onTime: 1, pages: 60, adhkar: 12, tasbih: 100000 });
  assert.equal(await acc.upkeep(), 'ok');
  assert.equal(a.progress.get(TODAY).tasbih, 100000);
});

// --- the quiet upkeep --------------------------------------------------------------------------

test('upkeep: nobody signed in means no call at all', async () => {
  const { server, clock, acc } = phone();
  assert.equal(await acc.upkeep(), 'signed-out');
  assert.equal(await acc.upkeep({ force: true }), 'signed-out');
  clock.t += 10 * UPKEEP_EVERY_MS;
  assert.equal(await acc.upkeep(), 'signed-out');
  assert.equal(server.calls.length, 0);
  // The account the screens use (it would call the real address) keeps as quiet.
  let called = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    called += 1;
    throw new TypeError('no network in this test');
  };
  try {
    assert.equal(await account.upkeep(), 'signed-out');
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(called, 0);
});

test('upkeep: at most once every 6 hours, progress each time, a backup only when the data changed', async () => {
  const { server, clock, acc } = phone();
  const a = seed(server);
  assert.equal(UPKEEP_EVERY_MS, 6 * 60 * 60 * 1000);

  assert.equal(await acc.upkeep(), 'ok');
  assert.deepEqual(server.took(), ['PUT progress', 'PUT backup']);
  assert.deepEqual([getSession().sharedDay, getSession().syncDay, getSession().backupVersion, getSession().lastResult], [TODAY, TODAY, 1, 'ok']);

  // Again at once, and just under six hours later: nothing.
  assert.equal(await acc.upkeep(), 'too-soon');
  S.setPrayer(TODAY, 'asr', 'on');
  clock.t += UPKEEP_EVERY_MS - 1000;
  assert.equal(await acc.upkeep(), 'too-soon');
  assert.deepEqual(server.took(), []);

  // Six hours later: the data changed, so both go.
  clock.t += 1000;
  assert.equal(await acc.upkeep(), 'ok');
  assert.deepEqual(server.took(), ['PUT progress', 'PUT backup']);
  assert.deepEqual([a.backup.version, a.progress.get(TODAY).prayers], [2, 3]);

  // Six hours later with nothing new: the progress goes, no backup.
  clock.t += UPKEEP_EVERY_MS;
  assert.equal(await acc.upkeep(), 'ok');
  assert.deepEqual(server.took(), ['PUT progress']);
  assert.equal(a.backup.version, 2);

  // Reading the position again is not a change worth a backup.
  S.applyPosition({ lat: 33.5731, lon: -7.5898 });
  S.applyPosition({ lat: 33.5731, lon: -7.5898 });
  clock.t += UPKEEP_EVERY_MS;
  await acc.upkeep();
  // (The first reading switched the place to "follows this phone": that one is a change.)
  S.getState().settings.loc.at += 5000;
  clock.t += UPKEEP_EVERY_MS;
  server.took();
  await acc.upkeep();
  assert.deepEqual(server.took(), ['PUT progress']);

  // Not sharing: no progress call.
  a.share = false;
  startSession({ ...getSession(), share: false });
  clock.t += UPKEEP_EVERY_MS;
  S.setPrayer(TODAY, 'maghrib', 'on');
  assert.equal(await acc.upkeep(), 'ok');
  assert.deepEqual(server.took(), ['PUT backup']);
  clock.t += UPKEEP_EVERY_MS;
  assert.equal(await acc.upkeep(), 'ok');
  assert.deepEqual(server.took(), []);

  // A clock that was set back does not hold the upkeep off for ever.
  clock.t -= 30 * 24 * 60 * 60 * 1000;
  assert.equal(await acc.upkeep(), 'ok');
});

test('upkeep: two openings at the same moment make one run', async () => {
  const { server, acc } = phone();
  seed(server);
  const [one, two, three] = await Promise.all([acc.upkeep(), acc.upkeep(), acc.upkeep({ force: true })]);
  assert.deepEqual([one, two, three].sort(), ['ok', 'ok', 'too-soon']);
  assert.deepEqual(server.took(), ['PUT progress', 'PUT backup']);
});

test('a press on "Back up now" while the upkeep runs is not taken for a second phone', async () => {
  const { server, acc } = phone();
  const a = seed(server);
  const [quiet, pressed] = await Promise.all([acc.upkeep(), acc.backUp()]);
  assert.equal(quiet, 'ok');
  assert.deepEqual(pressed, { at: TODAY });
  // One after the other: the second backup builds on the first, so the server sees no conflict.
  assert.deepEqual(server.calls.map((c) => [c.path, c.body.baseVersion]), [['progress', undefined], ['backup', 0], ['backup', 1]]);
  assert.deepEqual([a.backup.version, getSession().backupVersion, getSession().conflict], [2, 2, 0]);
  // An action that fails does not hold up the next one.
  server.next(500, { error: 'server_error', message: 'x' });
  const failed = acc.backUp();
  const next = acc.backUp();
  await failsWith(failed, 'server_error');
  assert.deepEqual(await next, { at: TODAY });
  assert.equal(a.backup.version, 3);
});

test('upkeep: failures are silent, are kept for the Account page, and wait six hours like a success', async () => {
  const { server, clock, acc } = phone();
  const a = seed(server);
  server.offline = true;
  assert.equal(await acc.upkeep(), 'network');
  assert.deepEqual([getSession().lastResult, getSession().syncDay, getSession().backupVersion, getSession().sharedDay], ['network', TODAY, 0, '']);
  server.took();
  server.offline = false;
  assert.equal(await acc.upkeep(), 'too-soon');
  assert.deepEqual(server.took(), []);

  // A server without the progress route: the backup still goes, and the failure is named.
  clock.t += UPKEEP_EVERY_MS;
  server.next(404, { error: 'not_found', message: 'x' });
  assert.equal(await acc.upkeep(), 'not_found');
  assert.deepEqual(server.took(), ['PUT progress', 'PUT backup']);
  assert.deepEqual([getSession().lastResult, getSession().backupVersion, getSession().sharedDay], ['not_found', 1, '']);

  // Sharing was switched off somewhere else: the phone believes the server and stops sending.
  a.share = false;
  clock.t += UPKEEP_EVERY_MS;
  assert.equal(await acc.upkeep(), 'sharing_off');
  assert.deepEqual(server.took(), ['PUT progress']);
  assert.equal(getSession().share, false);
  clock.t += UPKEEP_EVERY_MS;
  assert.equal(await acc.upkeep(), 'ok');
  assert.deepEqual(server.took(), []);

  // Another phone saved a backup: recorded, not overwritten, and then nothing more is sent.
  a.backup = { version: 9, at: TODAY, data: 'AAAA' };
  S.setPrayer(TODAY, 'isha', 'on');
  clock.t += UPKEEP_EVERY_MS;
  assert.equal(await acc.upkeep(), 'conflict');
  assert.deepEqual([getSession().conflict, getSession().lastResult, a.backup.version], [9, 'conflict', 9]);
  clock.t += UPKEEP_EVERY_MS;
  server.took();
  assert.equal(await acc.upkeep(), 'conflict');
  assert.deepEqual(server.took(), []);

  // The server ended the sign-in: the phone forgets it, and from then on makes no call.
  startSession({ ...getSession(), conflict: 0 });
  server.tokens.clear();
  clock.t += UPKEEP_EVERY_MS;
  assert.equal(await acc.upkeep(), 'ended');
  assert.equal(isSignedIn(), false);
  server.took();
  clock.t += UPKEEP_EVERY_MS;
  assert.equal(await acc.upkeep(), 'signed-out');
  assert.deepEqual(server.took(), []);
});
