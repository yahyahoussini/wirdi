// Presses the buttons of the Account page in a simulated browser, against the stand-in server.
// tools/walk.mjs cannot sign in, so everything behind the sign-in is pressed here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM, VirtualConsole } from 'jsdom';
import { h, render } from 'preact';
import { fakeServer } from './account-helpers.js';
import * as S from '../src/state.js';
import { setLang, t } from '../src/i18n/index.js';
import { nav, goTab, openPage } from '../src/ui/nav.js';
import { App } from '../src/ui/app.js';
import { account } from '../src/account/index.js';
import { getSession, isSignedIn, startSession, forgetSession, _reloadSession } from '../src/account/session.js';
import { dayKey } from '../src/lib/dates.js';

// The page the app runs in. The app code finds window, document and localStorage as in a browser.
const problems = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (e) => problems.push(`page error: ${e.message}`));
virtualConsole.on('error', (...a) => problems.push(`console.error: ${a.map(String).join(' ')}`));
const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url: 'https://wirdi.test/', pretendToBeVisual: true, virtualConsole });
const { window } = dom;
const { document } = window;
for (const name of ['window', 'document', 'localStorage']) Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true });
window.addEventListener('error', (e) => problems.push(`uncaught: ${e.message}`));

const EMAIL = 'amina@example.com';
const PASSWORD = 'correct horse 42';
const NEW_PASSWORD = 'a brand new password';
const today = dayKey();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const all = (selector) => [...document.querySelectorAll(selector)];
const text = () => document.getElementById('app').textContent;
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const button = (label) => all('button').find((b) => b.textContent.trim() === label || b.querySelector('.row-title, .field-text > span')?.textContent.trim() === label);
const fields = (type) => all(`input[type="${type}"]`);
/** Types into a field, and lets the page take it in before the next press. */
async function fill(el, value) {
  el.value = value;
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
  await sleep(5);
}

async function until(check, what, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) assert.fail(`waited in vain for ${what}. On the page: ${text().slice(0, 400)}`);
    await sleep(10);
  }
}

/** Presses a button by its words, and gives the page a moment to follow. */
async function press(label) {
  const el = await until(() => button(label), `the button "${label}"`);
  assert.equal(el.disabled, false, `"${label}" can be pressed`);
  click(el);
  await sleep(20);
}
const says = (words) => until(() => text().includes(words), `"${words}"`);
// The message of the form in front: the sheet's when one is open, else the page's.
const warning = () => (document.querySelector(`${nav.sheet ? '.sheet ' : ''}.notice.warn[role="alert"]`) || { textContent: '' }).textContent;
const warns = (words) => until(() => warning() === words, `the message "${words}" (now: "${warning()}")`);

let server;
function freshPhone(lang = 'en') {
  localStorage.clear();
  _reloadSession();
  S._reset('');
  S.setSetting('lang', lang);
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
  S.finishOnboarding();
  S.setPrayer(today, 'fajr', 'on');
  setLang(lang);
  server = fakeServer({ today });
  // The screens use the app's own account object, which calls the global fetch.
  globalThis.fetch = (...a) => server.fetch(...a);
}

// Two turns of the event loop: enough for the page to redraw after a press.
const soon = async () => {
  await sleep(0);
  await sleep(0);
};

/** Waits for whatever the page has started. (A request to share without a yes is refused when its turn comes, without a call.) */
const settled = async () => {
  await account.setSharing(true).catch(() => {});
  await soon();
};

/** Opens the Account page anew, so that nothing of an earlier press is left on it. */
async function openAccount() {
  goTab('more');
  await soon();
  openPage({ name: 'account' });
  await soon();
}

freshPhone();
render(h(App), document.getElementById('app'));
// The app listens to its data and its navigation a moment after the first draw.
await sleep(80);
// Taking the app off the page stops its clock, so this file can end.
test.after(() => {
  render(null, document.getElementById('app'));
  window.close();
});

test('the More tab opens the Account page, and an incomplete form says what is missing without calling the server', async () => {
  click(all('nav.tabs button').pop());
  await sleep(20);
  await press(t('account.title'));
  assert.equal(nav.page.name, 'account');
  await says(t('account.lead'));
  const submit = () => click(document.querySelector('form.account-form button[type="submit"]'));

  submit();
  await warns(t('account.need.email'));
  await fill(fields('email')[0], 'Amina@Example.com');
  submit();
  await warns(t('account.need.password'));
  await fill(fields('password')[0], 'too short');
  await fill(fields('password')[1], 'too short');
  submit();
  await warns(t('account.need.passwordLength', { n: 10 }));
  await fill(fields('password')[0], PASSWORD);
  await fill(fields('password')[1], 'another password');
  submit();
  await warns(t('account.need.passwordMatch'));
  await fill(fields('password')[1], PASSWORD);
  submit();
  await warns(t('account.need.consent'));
  assert.equal(fields('checkbox')[0].checked, false, 'the box starts unticked');
  assert.equal(server.calls.length, 0, 'nothing was sent');
  assert.equal(isSignedIn(), false);

  // Switching to "Sign in" hides what belongs to a new account, and keeps what was typed.
  await press(t('account.signIn'));
  assert.equal(fields('password').length, 1);
  assert.equal(fields('checkbox').length, 0);
  assert.equal(warning(), '');
  all('.seg button')[0].click();
  await sleep(20);
  assert.equal(fields('email')[0].value, 'Amina@Example.com');
});

test('create account, back up, stop and start sharing, restore', async () => {
  await fill(fields('password')[0], PASSWORD);
  await fill(fields('password')[1], PASSWORD);
  click(fields('checkbox')[0]);
  await sleep(20);
  assert.equal(fields('checkbox')[0].checked, true);
  click(document.querySelector('form.account-form button[type="submit"]'));
  await says(t('account.signedInAs'));
  await says(t('account.created'));
  assert.ok(text().includes(EMAIL));
  const a = server.accounts.get(EMAIL);
  assert.deepEqual([a.share, a.backup.version, a.progress.size], [true, 1, 14]);
  assert.ok(!server.calls.some((c) => c.text.includes(PASSWORD)), 'the password was not sent');
  assert.equal(fields('password').length, 0, 'no password field stays on the page');

  S.setPrayer(today, 'dhuhr', 'on');
  await press(t('account.backUpNow'));
  await says(t('account.backedUp'));
  assert.equal(a.backup.version, 2);

  // The switch: off needs a confirmation that says what is erased.
  const toggle = () => document.querySelector('input[role="switch"]');
  assert.equal(toggle().checked, true);
  click(toggle());
  await says(t('account.shareOffNote'));
  assert.equal(a.share, true, 'nothing happens before the confirmation');
  await press(t('account.cancel'));
  assert.equal(toggle().checked, true, 'cancelled: the switch stays on');
  click(toggle());
  await press(t('account.shareOffDo'));
  await says(t('account.shareStopped'));
  assert.deepEqual([a.share, a.progress.size, toggle().checked], [false, 0, false]);
  await says(t('account.shareOff'));

  // On again: the same consent sentence, and a clear yes.
  click(toggle());
  await says(t('account.shareOnTitle'));
  assert.ok(document.querySelector('.sheet').textContent.includes(t('account.consent')));
  await press(t('account.cancel'));
  assert.deepEqual([a.share, toggle().checked], [false, false]);
  click(toggle());
  await press(t('account.shareOnDo'));
  await says(t('account.shareStarted'));
  assert.deepEqual([a.share, a.progress.size, toggle().checked], [true, 14, true]);

  // Restore asks first, because it replaces what is on the phone.
  S.setPrayer(today, 'asr', 'on');
  await press(t('account.restore'));
  await says(t('account.restoreNote'));
  await press(t('account.cancel'));
  assert.equal(S.day(today).p.asr, 'on');
  await press(t('account.restore'));
  await press(t('account.restoreDo'));
  await says(t('backup.restored'));
  assert.equal(S.day(today).p.asr, undefined, 'the phone holds what the backup held');
  assert.equal(S.day(today).p.dhuhr, 'on');
});

test('a backup from another phone: the page asks which data to keep', async () => {
  const a = server.accounts.get(EMAIL);
  a.backup = { ...a.backup, version: 7 };
  S.setPrayer(today, 'maghrib', 'on');
  await press(t('account.backUpNow'));
  // The question comes up by itself, and the page keeps a notice until it is answered.
  await says(t('account.conflictNote'));
  assert.equal(a.backup.version, 7, 'not overwritten');
  await press(t('account.notNow'));
  await says(t('account.conflictNotice'));
  assert.equal(warning(), '', 'a choice to make is not shown as an error');
  await press(t('account.choose'));
  await says(t('account.conflictNote'));
  await press(t('account.notNow'));
  assert.equal(a.backup.version, 7);
  // "Back up now" leads to the same question while it is open.
  await press(t('account.backUpNow'));
  await press(t('account.keepPhone'));
  await says(t('account.phoneKept'));
  assert.equal(a.backup.version, 8);
  await until(() => !text().includes(t('account.conflictNotice')), 'the notice to go');
});

test('change password, sign out, sign in with the restore offer, delete the account', async () => {
  const a = server.accounts.get(EMAIL);
  const submit = () => click(document.querySelector('.sheet form.account-form button[type="submit"]'));
  await press(t('account.changePassword'));
  await says(t('account.passwordNote'));
  submit();
  await warns(t('account.need.password'));
  const [current, next, again] = fields('password');
  await fill(current, 'not my password');
  await fill(next, NEW_PASSWORD);
  await fill(again, NEW_PASSWORD);
  submit();
  await warns(t('account.err.wrongKey'));
  assert.equal(isSignedIn(), true);
  await fill(current, PASSWORD);
  submit();
  await says(t('account.passwordChanged'));
  assert.equal(nav.sheet, null);
  assert.equal(a.backup.version, 9, 'a new backup was saved with the new key');

  await press(t('account.signOut'));
  await says(t('account.signedOut'));
  await says(t('account.lead'));
  assert.equal(getSession(), null);
  assert.equal(localStorage.getItem('wirdi-account'), null);
  assert.equal(S.day(today).p.fajr, 'on', 'the data stays on the phone');

  // Sign in: the old password is refused in plain words, the new one works and the backup is offered.
  all('.seg button')[1].click();
  await sleep(20);
  await fill(fields('email')[0], EMAIL);
  await fill(fields('password')[0], PASSWORD);
  click(document.querySelector('form.account-form button[type="submit"]'));
  await warns(t('account.err.unauthorized'));
  server.offline = true;
  click(document.querySelector('form.account-form button[type="submit"]'));
  await warns(t('account.err.network'));
  server.offline = false;
  await fill(fields('password')[0], NEW_PASSWORD);
  click(document.querySelector('form.account-form button[type="submit"]'));
  await says(t('account.offerTitle'));
  assert.equal(isSignedIn(), true);
  await press(t('account.notNow'));
  await says(t('account.conflictNotice'));
  await press(t('account.choose'));
  await press(t('account.takeBackup'));
  await says(t('backup.restored'));
  await until(() => !text().includes(t('account.conflictNotice')), 'the notice to go');

  // Delete: the sheet says what is erased and asks for the password.
  await press(t('account.delete'));
  await says(t('account.deleteNote'));
  await press(t('account.deleteDo'));
  await warns(t('account.need.password'));
  await fill(fields('password')[0], PASSWORD);
  await press(t('account.deleteDo'));
  await warns(t('account.err.wrongKey'));
  assert.equal(server.accounts.has(EMAIL), true);
  await fill(fields('password')[0], NEW_PASSWORD);
  await press(t('account.deleteDo'));
  await says(t('account.deleted'));
  assert.equal(server.accounts.has(EMAIL), false);
  assert.equal(getSession(), null);
  assert.equal(S.day(today).p.fajr, 'on', 'the data stays on the phone');
  await says(t('account.lead'));
});

test('a sign-in the server ended sends the person back to the sign-in form, with the reason', async () => {
  const seedSession = () => startSession({ email: EMAIL, token: 'gone'.repeat(11), backupKey: 'ab'.repeat(32), share: true });
  seedSession();
  await says(t('account.signedInAs'));
  await press(t('account.backUpNow'));
  await says(t('account.err.ended'));
  await until(() => fields('email')[0], 'the sign-in form');
  assert.equal(fields('email')[0].value, EMAIL);
  assert.equal(fields('password').length, 1, 'the form is on "Sign in"');
  assert.equal(isSignedIn(), false);
  // From a sheet too: it closes, and the page behind says why.
  seedSession();
  await press(t('account.restore'));
  await press(t('account.restoreDo'));
  await until(() => nav.sheet === null && !isSignedIn(), 'the sheet to close');
  await says(t('account.err.ended'));
  forgetSession();
});

for (const lang of ['en', 'fr', 'ar']) {
  test(`${lang}: every button behind the sign-in can be pressed with the server out of reach`, async () => {
    freshPhone(lang);
    server.offline = true;
    const seedSession = (extra = {}) => startSession({ email: EMAIL, token: 'tok'.repeat(14), backupKey: 'ab'.repeat(32), share: true, backupVersion: 2, backupDay: today, sharedDay: today, syncDay: today, lastResult: 'network', ...extra });
    const targets = () => all('.app button, .app input[type="checkbox"]').filter((el) => !el.closest('nav.tabs') && !el.disabled);
    const check = (where) => {
      const shown = text();
      const raw = shown.match(/\b(?:account|more|privacy|backup|common|tab)\.[a-z][A-Za-z0-9.]*[a-z0-9]\b/);
      assert.ok(!raw, `untranslated text key "${raw && raw[0]}" at ${where}`);
      assert.ok(!/undefined|NaN|\[object Object\]|\{\w+\}/.test(shown), `a broken value at ${where}`);
    };
    let presses = 0;
    for (const extra of [{}, { conflict: 5, lastResult: 'conflict' }, { share: false, backupDay: '', lastResult: '' }]) {
      seedSession(extra);
      await openAccount();
      assert.equal(document.documentElement.dir, lang === 'ar' ? 'rtl' : 'ltr');
      check('the page');
      const first = targets().length;
      assert.ok(first >= 7, `${first} things to press`);
      for (let i = 0; i < first; i++) {
        // Each press starts from the same page, signed in.
        seedSession(extra);
        await openAccount();
        const el = targets()[i];
        assert.ok(el, `the page has its button ${i} again`);
        click(el);
        presses += 1;
        await settled();
        check(`press ${i}`);
        const second = nav.page && nav.page.name === 'account' ? targets().length : 0;
        for (let j = 0; j < second; j++) {
          seedSession(extra);
          await openAccount();
          assert.ok(targets()[i], `the page has its button ${i} again`);
          click(targets()[i]);
          await settled();
          const inner = targets()[j];
          if (!inner) continue;
          click(inner);
          presses += 1;
          await settled();
          check(`press ${i} then ${j}`);
        }
      }
    }
    assert.ok(presses > 150, `${presses} presses`);
    assert.equal(S.day(today).p.fajr, 'on', 'the data is untouched');
    forgetSession();
    goTab('today');
    await sleep(20);
  });
}

test('nothing went wrong on the page while all of this was pressed', () => {
  assert.deepEqual(problems, []);
});
