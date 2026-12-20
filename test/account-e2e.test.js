// The account against the real server (server/src/main.js, started here as its own process):
// sign-up, sign-in on a "second phone", backup, restore into an empty state, shared progress,
// and account deletion. The server needs Node 24.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installStorage } from './account-helpers.js';
import { realServer, CAN_RUN } from './real-server.js';
import * as S from '../src/state.js';
import { setLang } from '../src/i18n/index.js';
import { createApi, ApiError } from '../src/account/api.js';
import { makeAccount } from '../src/account/index.js';
import { getSession, isSignedIn, _reloadSession } from '../src/account/session.js';
import { dayKey } from '../src/lib/dates.js';

const storage = installStorage();
const EMAIL = `e2e-${Date.now().toString(36)}@example.com`;
const PASSWORD = 'e2e pass phrase 1';
const failsWith = (promise, code) => assert.rejects(promise, (err) => err instanceof ApiError && err.code === code, `expected the code "${code}"`);

/** A phone with nothing on it, past the first-start screens, signed out. */
function emptyPhone() {
  storage.clear();
  _reloadSession();
  S._reset('');
  setLang('en');
  S.setSetting('lang', 'en');
  S.finishOnboarding();
}

test('end to end with the real server', { skip: CAN_RUN ? false : 'the server needs Node 24, and none was found' }, async (t) => {
  // Sharing is closed on a server until its owner opens it; this walk-through has it open, to go through it.
  const server = realServer({ ALLOW_SHARING: '1' });
  // Registered first: the server is stopped also when it starts but never answers.
  t.after(server.stop);
  await server.start();
  const { base } = server;
  // The account sends what the server says it offers, as in the app. A server from before that
  // question existed answers 404: it took the progress of everyone who agreed.
  let offers = { signup: true, sharing: true };
  try {
    const said = await createApi({ base }).content();
    offers = { signup: said.signup === true, sharing: said.sharing === true };
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== 'not_found') throw err;
  }
  // The server allows five password tries per email in ten minutes (sign-up, sign-in and deletion
  // each count as one), so this walk-through makes exactly five.
  const acc = makeAccount({ api: createApi({ base }), offers: () => offers });
  const today = dayKey();
  let shares = false;
  let first = '';

  await t.test('sign-up makes an account, a session and a first backup', async () => {
    emptyPhone();
    S.setCity({ name: 'Rabat', country: 'MA', lat: 34.0209, lon: -6.8416 });
    S.setPrayer(today, 'fajr', 'on');
    S.setPrayer(today, 'dhuhr', 'late');
    S.addCount(today, 't-istighfar', 100);
    S.readQuranPage(today);
    await acc.create({ email: EMAIL, password: PASSWORD, again: PASSWORD, agree: true });
    assert.equal(isSignedIn(), true);
    assert.equal(getSession().email, EMAIL);
    assert.match(getSession().token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(getSession().backupVersion, 1, `the first backup was saved (last result: ${getSession().lastResult})`);
    shares = getSession().share;
    const { account } = await createApi({ base }).account(getSession().token);
    assert.equal(account.email, EMAIL);
    assert.equal(account.backup.version, 1);
  });

  await t.test('shared progress reaches the server', async (st) => {
    if (!shares) {
      st.skip('the server did not report shareProgress for the new account: its progress part is not there yet');
      return;
    }
    const result = await acc.upkeep({ force: true });
    if (result === 'not_found') {
      st.skip('PUT /api/v1/progress answered 404: the server has no progress route yet');
      return;
    }
    assert.equal(result, 'ok');
    assert.equal(getSession().sharedDay, today);
    // Stopping and starting again, as the Account page does.
    assert.deepEqual(await acc.setSharing(false), { share: false });
    assert.equal((await createApi({ base }).account(getSession().token)).account.shareProgress, false);
    await failsWith(createApi({ base }).putProgress(getSession().token, { streak: 0, days: [] }), 'sharing_off');
    assert.deepEqual(await acc.setSharing(true, true), { share: true });
    assert.equal(getSession().sharedDay, today);
  });

  await t.test('a second backup, then sign-out ends the session on the server', async () => {
    S.setPrayer(today, 'asr', 'on');
    assert.deepEqual(Object.keys(await acc.backUp()), ['at']);
    assert.equal(getSession().backupVersion, 2);
    first = JSON.stringify(S.getState());
    const token = getSession().token;
    await acc.signOut();
    assert.equal(isSignedIn(), false);
    await failsWith(createApi({ base }).account(token), 'unauthorized');
    assert.equal(JSON.stringify(S.getState()), first, 'the phone keeps its data');
  });

  await t.test('sign-in on a second phone and restore into an empty state', async () => {
    emptyPhone();
    assert.deepEqual(S.getState().days, {});
    await failsWith(acc.signIn({ email: EMAIL, password: 'not the pass phrase' }), 'unauthorized');
    assert.equal(isSignedIn(), false);
    const result = await acc.signIn({ email: EMAIL, password: PASSWORD });
    assert.equal(result.email, EMAIL);
    assert.match(result.backup.at, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(S.getState().days, {}, 'nothing is restored before the person says so');
    await acc.restore();
    assert.equal(JSON.stringify(S.getState()), first);
    assert.deepEqual(S.getState().days[today].p, { fajr: 'on', dhuhr: 'late', asr: 'on' });
    assert.equal(S.getState().settings.loc.name, 'Rabat');
    assert.deepEqual([getSession().backupVersion, getSession().conflict], [2, 0]);
  });

  await t.test('account deletion asks for the password and erases the account', async () => {
    const token = getSession().token;
    await failsWith(acc.deleteAccount({ password: 'not the pass phrase' }), 'wrong_key');
    assert.equal(isSignedIn(), true, 'a mistyped password does not sign the phone out');
    await acc.deleteAccount({ password: PASSWORD });
    assert.equal(isSignedIn(), false);
    assert.equal(storage.getItem('wirdi-account'), null);
    await failsWith(createApi({ base }).account(token), 'unauthorized');
    assert.equal(JSON.stringify(S.getState()), first, 'the phone keeps its data');
  });

  await t.test('the server log holds no email and no password', () => {
    assert.ok(server.output.includes('listening'));
    assert.ok(!server.output.includes(EMAIL) && !server.output.includes(PASSWORD));
  });
});
