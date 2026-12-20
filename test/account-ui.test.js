// Draws the Account page and its sheets in every language, signed out and signed in, and checks
// that every error has a plain sentence. (test/account-dom.test.js presses the buttons.)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { installStorage } from './account-helpers.js';
import * as S from '../src/state.js';
import { setLang, LANGS, dictionaries, t } from '../src/i18n/index.js';
import { nav } from '../src/ui/nav.js';
import { App } from '../src/ui/app.js';
import { MoreTab, PrivacyPage } from '../src/ui/more.js';
import { SettingsPage } from '../src/ui/settings.js';
import { AccountPage, AccountRestoreSheet, AccountConflictSheet, AccountShareSheet, AccountPasswordSheet, AccountDeleteSheet, problemText } from '../src/ui/account.js';
import { startSession, endSession, _reloadSession } from '../src/account/session.js';
import { MIN_PASSWORD } from '../src/account/index.js';
import { content } from '../src/content/remote.js';
import { dayKey } from '../src/lib/dates.js';

const storage = installStorage();
const draw = (Comp, props = {}) => renderToString(h(Comp, props));
const KEY_LIKE = /(?:account|more|privacy|backup|common)\.[a-z][A-Za-z0-9.]*[a-z0-9]\b/;
const EMAIL = 'amina@example.com';
const today = dayKey();
const en = dictionaries.en;

/** A phone on which the server has said what it offers. As most tests want it: everything offered. */
function start(lang, offers = { signup: true, sharing: true }) {
  storage.clear();
  _reloadSession();
  content._restart();
  if (offers) content._set({ offers });
  S._reset('');
  S.setSetting('lang', lang);
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
  S.finishOnboarding();
  setLang(lang);
  nav.tab = 'more';
  nav.page = null;
  nav.sheet = null;
}

const signIn = (extra = {}) => startSession({ email: EMAIL, token: 't'.repeat(43), backupKey: 'ab'.repeat(32), share: true, backupVersion: 3, backupDay: '2026-12-19', sharedDay: '2026-12-20', syncDay: '2026-12-20', lastResult: 'ok', ...extra });

function fine(name, out) {
  assert.ok(out.length > 150, `${name} is empty`);
  const text = out.replace(/<[^>]+>/g, ' ');
  assert.ok(!KEY_LIKE.test(text), `${name} shows a raw text key: ${(text.match(KEY_LIKE) || [''])[0]}`);
  assert.ok(!/undefined|NaN|\[object|\{\w+\}/.test(text), `${name} shows a broken value`);
}

// Every key the Account code builds at run time.
const CODES = ['need_email', 'need_email_shape', 'need_password', 'need_password_length', 'need_password_match', 'need_consent',
  'network', 'unauthorized', 'ended', 'wrong_key', 'rate_limited', 'disabled', 'signup_closed', 'sharing_closed', 'exists', 'conflict', 'backup_first', 'too_large',
  'busy', 'server_error', 'bad_request', 'forbidden', 'not_found', 'method_not_allowed', 'sharing_off', 'no_backup', 'cannot_open', 'bad_backup', 'unsupported'];

test('keys built at run time for the account exist in English', () => {
  const need = [];
  for (const id of ['prayers', 'onTime', 'pages', 'adhkar', 'tasbih', 'streak']) need.push(`account.num.${id}`);
  for (const id of ['email', 'emailShape', 'password', 'passwordLength', 'passwordMatch', 'consent']) need.push(`account.need.${id}`);
  for (const id of ['network', 'unauthorized', 'ended', 'wrongKey', 'rateLimited', 'disabled', 'signupClosed', 'sharingClosed', 'exists', 'conflict', 'backupFirst', 'tooLarge', 'busy', 'server', 'refused', 'sharingOff', 'noBackup', 'cannotOpen', 'badBackup', 'unsupported', 'unknown']) need.push(`account.err.${id}`);
  for (const id of ['account', 'control']) need.push(`privacy.${id}.title`, `privacy.${id}.text`);
  assert.deepEqual(need.filter((key) => en[key] === undefined), []);
  // And nothing is left over that no screen uses.
  const used = new Set(need);
  const spare = Object.keys(en).filter((key) => /^account\.(num|need|err)\./.test(key) && !used.has(key));
  assert.deepEqual(spare, []);
});

for (const { id } of LANGS) {
  test(`${id}: every failure has its own plain sentence`, () => {
    start(id);
    const unknown = problemText('something new');
    assert.equal(unknown, t('account.err.unknown'));
    const seen = new Map();
    for (const code of CODES) {
      const text = problemText(code);
      assert.ok(text.length > 10 && !KEY_LIKE.test(text) && !text.includes('{'), `${code}: ${text}`);
      assert.notEqual(text, unknown, `${code} has no sentence of its own`);
      assert.ok(!/[a-z]_[a-z]/.test(text), `${code} shows a code`);
      seen.set(code, text);
    }
    assert.ok(seen.get('need_password_length').includes(String(MIN_PASSWORD)));
    // "Wrong email or password" at sign-in is not the sentence for a sign-in the server ended.
    assert.notEqual(seen.get('unauthorized'), seen.get('ended'));
    assert.equal(problemText(undefined), unknown);
  });

  test(`${id}: the Account page signed out`, () => {
    start(id);
    const out = draw(AccountPage);
    fine('signed out', out);
    for (const key of ['account.lead', 'account.consent', 'account.consentNote', 'account.forgetNote', 'account.privacyLink', 'account.create', 'account.signIn', 'account.email', 'account.password', 'account.passwordAgain']) {
      assert.ok(out.includes(t(key)), `${key} is on the page`);
    }
    assert.ok(out.includes(t('account.passwordHint', { n: MIN_PASSWORD })));
    // One box, not ticked; two password fields; nothing pre-filled.
    assert.equal((out.match(/type="checkbox"/g) || []).length, 1);
    assert.ok(!/type="checkbox"[^>]*\schecked/.test(out), 'the box is not ticked');
    assert.equal((out.match(/type="password"/g) || []).length, 2);
    assert.ok(!/<button[^>]*type="submit"[^>]*disabled/.test(out), 'the button can be pressed, and then says what is missing');
    assert.ok(/<form[^>]*novalidate/.test(out));

    // A sign-in the server ended: the form opens on "Sign in" with the email, and says why.
    signIn();
    endSession();
    const ended = draw(AccountPage);
    fine('ended', ended);
    assert.ok(ended.includes(t('account.err.ended')) && ended.includes(`value="${EMAIL}"`));
    assert.equal((ended.match(/type="password"/g) || []).length, 1);
    assert.ok(!ended.includes('type="checkbox"'));
  });

  test(`${id}: the Account page signed in, and its sheets`, () => {
    start(id);
    S.setPrayer(today, 'fajr', 'on');
    S.setPrayer(today, 'dhuhr', 'late');
    S.addCount(today, 't-istighfar', 41);
    signIn();
    const out = draw(AccountPage);
    fine('signed in', out);
    assert.ok(out.includes(`<span dir="ltr">${EMAIL}</span>`), 'the email reads left to right in every language');
    for (const key of ['account.backup', 'account.backUpNow', 'account.restore', 'account.share', 'account.shareToggle', 'account.shareOn', 'account.changePassword', 'account.signOut', 'account.delete', 'account.consentNote',
      'account.num.prayers', 'account.num.onTime', 'account.num.pages', 'account.num.adhkar', 'account.num.tasbih', 'account.num.streak']) {
      assert.ok(out.includes(t(key)), `${key} is on the page`);
    }
    assert.ok(/role="switch"[^>]*checked/.test(out), 'the switch shows that sharing is on');
    assert.ok(out.includes('<b dir="ltr">2</b>') && out.includes('<b dir="ltr">41</b>'), 'today\'s numbers are listed');
    assert.ok(!out.includes(t('account.conflictNotice')) && !out.includes(t('account.noBackup')));
    assert.ok(out.includes(t('account.checkOk', { date: '' }).split(':')[0]), 'the last automatic check is shown');
    assert.ok(!out.includes('t'.repeat(43)) && !out.includes('ab'.repeat(32)), 'no token or key on the page');

    // Not sharing, no backup yet, a failed check.
    signIn({ share: false, backupDay: '', sharedDay: '', lastResult: 'network' });
    const off = draw(AccountPage);
    fine('not sharing', off);
    assert.ok(off.includes(t('account.shareOff')) && off.includes(t('account.noBackup')) && off.includes(t('account.err.network')));
    assert.ok(!/role="switch"[^>]*checked/.test(off));

    // Another phone saved a backup: the page asks for a choice.
    signIn({ conflict: 4, lastResult: 'conflict' });
    const conflict = draw(AccountPage);
    fine('conflict', conflict);
    assert.ok(conflict.includes(t('account.conflictNotice')) && conflict.includes(t('account.choose')));

    const sheets = {
      restore: draw(AccountRestoreSheet, { sheet: { name: 'accountRestore' } }),
      offer: draw(AccountRestoreSheet, { sheet: { name: 'accountRestore', offer: true, at: '2026-12-19' } }),
      offerNoDate: draw(AccountRestoreSheet, { sheet: { name: 'accountRestore', offer: true, at: 'soon' } }),
      conflict: draw(AccountConflictSheet, { sheet: { name: 'accountConflict' } }),
      shareOn: draw(AccountShareSheet, { sheet: { name: 'accountShare', on: true } }),
      shareOff: draw(AccountShareSheet, { sheet: { name: 'accountShare', on: false } }),
      password: draw(AccountPasswordSheet, { sheet: { name: 'accountPassword' } }),
      remove: draw(AccountDeleteSheet, { sheet: { name: 'accountDelete' } }),
    };
    for (const [name, sheet] of Object.entries(sheets)) fine(name, sheet);
    assert.ok(sheets.restore.includes(t('account.restoreNote')));
    assert.ok(sheets.offer.includes(t('account.offerTitle')) && sheets.offer.includes(t('account.notNow')));
    assert.ok(sheets.offerNoDate.includes(t('account.restoreNote')), 'a date that is not a date is not shown');
    assert.ok(sheets.conflict.includes(t('account.keepPhone')) && sheets.conflict.includes(t('account.takeBackup')));
    assert.ok(sheets.shareOn.includes(t('account.consent')) && sheets.shareOn.includes(t('account.shareOnDo')), 'switching on shows the same consent sentence');
    assert.ok(sheets.shareOff.includes(t('account.shareOffNote')));
    assert.equal((sheets.password.match(/type="password"/g) || []).length, 3);
    assert.ok(sheets.remove.includes(t('account.deleteNote')) && sheets.remove.includes('type="password"'));
  });

  test(`${id}: the create form follows what the server offers`, () => {
    // Sharing is not offered: no box, no sentence about it, and the form can still be sent.
    start(id, { signup: true, sharing: false });
    const plain = draw(AccountPage);
    fine('without sharing', plain);
    assert.ok(!plain.includes('type="checkbox"') && !plain.includes(t('account.consent')) && !plain.includes(t('account.consentNote')));
    assert.equal((plain.match(/type="password"/g) || []).length, 2);
    assert.ok(/<button[^>]*type="submit"/.test(plain) && plain.includes(t('account.forgetNote')));

    // Offered: the page is as it always was, with its one box.
    content._set({ offers: { signup: true, sharing: true } });
    const offered = draw(AccountPage);
    assert.equal((offered.match(/type="checkbox"/g) || []).length, 1);
    assert.ok(offered.includes(t('account.consent')) && offered.includes(t('account.consentNote')));

    // New accounts are closed: the create form says so and has nothing to fill in. Signing in stays.
    content._set({ offers: { signup: false, sharing: true } });
    const closed = draw(AccountPage);
    fine('closed', closed);
    assert.ok(closed.includes(t('account.signupClosed')));
    assert.ok(!closed.includes('<form') && !closed.includes('type="password"') && !closed.includes('type="checkbox"') && !closed.includes('type="submit"'));
    assert.ok(closed.includes(`>${t('account.signIn')}</button>`) && closed.includes(t('account.privacyLink')));
    // Someone who had an account lands on "Sign in", where nothing is closed.
    signIn();
    endSession();
    const back = draw(AccountPage);
    assert.ok(!back.includes(t('account.signupClosed')) && /<button[^>]*type="submit"/.test(back));
    assert.equal((back.match(/type="password"/g) || []).length, 1);

    // Before the server has said anything: accounts count as open, and nobody is asked about sharing.
    start(id, null);
    const unknown = draw(AccountPage);
    fine('not asked yet', unknown);
    assert.ok(/<button[^>]*type="submit"/.test(unknown) && !unknown.includes('type="checkbox"') && !unknown.includes(t('account.signupClosed')));
  });

  test(`${id}: signed in while sharing is not offered, the page says so in one line`, () => {
    start(id, { signup: true, sharing: false });
    signIn({ share: false, sharedDay: '' });
    const out = draw(AccountPage);
    fine('sharing closed', out);
    assert.ok(out.includes(`<h2>${t('account.share')}</h2>`) && out.includes(`<p class="notice">${t('account.shareClosed')}</p>`));
    for (const key of ['account.shareToggle', 'account.shareOn', 'account.shareOff', 'account.numbersHead', 'account.num.prayers', 'account.consentNote', 'account.notSent']) {
      assert.ok(!out.includes(t(key)), `${key} is not on the page`);
    }
    assert.ok(!out.includes('role="switch"'), 'there is nothing to switch');
    for (const key of ['account.backUpNow', 'account.restore', 'account.changePassword', 'account.signOut', 'account.delete']) assert.ok(out.includes(t(key)), `${key} stays`);

    // Someone who agreed while it was offered: nothing new goes out, and the switch is there to erase what the server holds.
    signIn({ share: true });
    const held = draw(AccountPage);
    fine('agreed earlier', held);
    assert.ok(held.includes(t('account.shareClosed')) && held.includes(t('account.shareHeld')) && /role="switch"[^>]*checked/.test(held));
    assert.ok(!held.includes(t('account.shareOn')) && !held.includes(t('account.numbersHead')) && !held.includes(t('account.consentNote')));
    assert.ok(draw(AccountShareSheet, { sheet: { name: 'accountShare', on: false } }).includes(t('account.shareOffNote')));
  });

  test(`${id}: the More tab, Privacy and Settings say what is true with an account`, () => {
    start(id);
    const more = draw(MoreTab);
    assert.ok(more.includes(t('account.title')) && more.includes(t('more.accountDetail')));
    signIn();
    assert.ok(draw(MoreTab).includes(t('more.accountOn')));
    const privacy = draw(PrivacyPage);
    fine('privacy', privacy);
    for (const key of ['privacy.lead', 'privacy.none.text', 'privacy.account.title', 'privacy.account.text', 'privacy.control.title', 'privacy.control.text', 'privacy.internet.text']) {
      assert.ok(privacy.includes(t(key)), `${key} is on the Privacy page`);
    }
    fine('settings', draw(SettingsPage, { info: { notifications: true, exact: true, night: false, version: 'test' } }));
    nav.page = { name: 'account' };
    const app = draw(App);
    assert.ok(app.includes(EMAIL), 'the app opens the Account page');
    nav.page = null;
  });
}

test('the claims about privacy changed again when the app began to take the Quran text and the facts from the server', () => {
  // These sentences were true only while the app made no call without an account.
  const gone = [/only when you create or use an account/i, /Without an account it sends nothing/i, /works fully offline/i, /no network call/i, /No server is involved/i, /nothing leaves your phone/i, /not in this (build|version)/i];
  for (const text of Object.values(en)) for (const old of gone) assert.ok(!old.test(text), text);
  const internet = en['privacy.internet.text'];
  assert.match(internet, /once a day/i);
  assert.match(internet, /when you open the Account page/);
  assert.match(internet, /whether there is a Quran text or new daily facts/);
  assert.match(internet, /without an account too/);
  assert.match(internet, /carries nothing about you/);
  assert.match(internet, /The server keeps nothing about who asked/);
  assert.match(internet, /only if you create or use an account/);
  assert.match(en['privacy.stays.text'], /planned on the phone itself/);
  assert.match(en['privacy.none.title'], /what you log stays on your phone/);
  // What a person logs still never leaves the phone without an account.
  assert.match(en['privacy.none.text'], /saved on this phone only/);
  for (const { id } of LANGS) {
    setLang(id);
    assert.ok(draw(PrivacyPage).includes(t('privacy.internet.text')));
    if (id !== 'en') assert.notEqual(t('privacy.internet.text'), internet, `${id} has its own sentence`);
  }
  // The same holds for what the repository says about the app.
  const root = process.cwd();
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  for (const [name, text] of [['README.md', readme], ['AndroidManifest.xml', manifest]]) {
    assert.ok(!/no network call|for the optional account only|nothing leaves the phone\b(?! through)/.test(text.replace(/\s+/g, ' ')), name);
    assert.match(text.replace(/\s+/g, ' '), /once a day/i, name);
    assert.match(text.replace(/\s+/g, ' '), /nothing about the person/, name);
  }
});

test('the claims about privacy changed with the account', () => {
  // These sentences were true only while the app had no account and no network.
  const gone = [/no account(?! needed)/i, /nothing leaves the phone/i, /collects nothing/i, /never sent anywhere/i, /works fully offline\. Later/i, /Everything stays on this phone\./i];
  for (const text of Object.values(en)) for (const old of gone) assert.ok(!old.test(text), text);
  assert.match(en['privacy.account.text'], /email/);
  assert.match(en['privacy.account.text'], /neither the server nor the Wirdi team can read it/);
  assert.match(en['privacy.account.text'], /Only if you agreed/);
  assert.match(en['privacy.control.text'], /stop sharing at any time/);
  assert.match(en['privacy.control.text'], /delete the account/);
  assert.match(en['privacy.none.text'], /^Without an account/);
  assert.match(en['account.consent'], /^I agree that the Wirdi team can see my progress/);
});
