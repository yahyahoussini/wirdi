// The day's Quran page in one tap, in a simulated browser: the reader opens at the next unread page,
// one press at the end marks it read, then the person chooses to read on or to stop. A reminder that
// is tapped opens the same place. The text is the stand-in of tools/standin-quran.mjs, never the Quran.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM, VirtualConsole } from 'jsdom';
import { h, render } from 'preact';
import * as S from '../src/state.js';
import { setLang } from '../src/i18n/index.js';
import { nav, goTab, followRoute } from '../src/ui/nav.js';
import { App } from '../src/ui/app.js';
import { BUILD } from '../src/build-info.js';
import { content } from '../src/content/remote.js';
import { _setQuranText } from '../src/quran-text.js';
import { parseTanzil } from '../src/lib/quran.js';
import { dayKey } from '../src/lib/dates.js';
import { standInText } from '../tools/standin-quran.mjs';

const problems = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (e) => problems.push(`page error: ${e.message}`));
virtualConsole.on('error', (...a) => problems.push(`console.error: ${a.map(String).join(' ')}`));
const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url: 'https://wirdi.test/', pretendToBeVisual: true, virtualConsole });
const { window } = dom;
const { document } = window;
for (const name of ['window', 'document', 'localStorage']) Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true });
window.addEventListener('error', (e) => problems.push(`uncaught: ${e.message}`));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const all = (selector) => [...document.querySelectorAll(selector)];
const text = () => document.getElementById('app').textContent;
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const button = (label) => all('button').find((b) => b.textContent.trim() === label);
async function until(check, what, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) assert.fail(`waited in vain for ${what}. On the page: ${text().slice(0, 300)}`);
    await sleep(10);
  }
}

// No network here: the app's own text is put in place directly.
globalThis.fetch = async () => new Response('', { status: 404 });
BUILD.hasQuran = true;
content._set({ quran: null });
_setQuranText(parseTanzil(standInText()));
localStorage.clear();
S._reset('');
S.setSetting('lang', 'en');
S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
S.finishOnboarding();
setLang('en');
render(h(App), document.getElementById('app'));
await sleep(60);
test.after(() => {
  render(null, document.getElementById('app'));
  window.close();
  BUILD.hasQuran = true;
});
const today = dayKey();

test('one press on Today opens the reader at the next unread page', async () => {
  goTab('today');
  await sleep(20);
  click(await until(() => button('Read'), 'the Read button on the Quran row'));
  await until(() => nav.page && nav.page.name === 'mushaf', 'the reader');
  assert.equal(nav.page.page, 1);
  assert.equal(nav.page.daily, true);
  await until(() => button('Done: I read page 1'), 'the button at the end of the page');
});

test('at the end of the page one press marks it read, then reading on is a choice', async () => {
  click(button('Done: I read page 1'));
  await until(() => text().includes('Page 1 is read.'), 'the choice after the page');
  assert.deepEqual(S.day(today).q, [1]);
  assert.equal(S.getState().quran.page, 2);
  assert.ok(button('Stop here'), 'stopping is offered');
  click(await until(() => button('Read page 2'), 'the next page offer'));
  await until(() => nav.page && nav.page.page === 2, 'page 2');
  assert.equal(nav.page.daily, true, 'the next page is read the same way');
  assert.equal(text().includes('Page 1 is read.'), false, 'the choice is gone on the new page');
  click(await until(() => button('Done: I read page 2'), 'the button at the end of page 2'));
  await until(() => text().includes('Page 2 is read.'), 'the choice after page 2');
  assert.deepEqual(S.day(today).q, [1, 2]);
  click(button('Stop here'));
  await until(() => !nav.page, 'back on Today');
  assert.equal(nav.tab, 'today');
});

test('a tapped Quran reminder opens the reader at the page that is next', async () => {
  followRoute('quran');
  await until(() => nav.page && nav.page.name === 'mushaf', 'the reader');
  assert.equal(nav.page.page, 3);
  assert.equal(nav.page.daily, true);
});

test('without the text, the reminder opens the page sheet and Today keeps its Mark read button', async () => {
  BUILD.hasQuran = false;
  _setQuranText(null);
  goTab('today');
  followRoute('quran');
  await until(() => nav.sheet && nav.sheet.name === 'quran', 'the page sheet');
  assert.equal(nav.page, null);
  goTab('today');
  S.undoQuranPage(today);
  S.undoQuranPage(today);
  await until(() => button('Mark read'), 'the Mark read button');
  assert.equal(button('Read'), undefined);
  BUILD.hasQuran = true;
});

test('nothing went wrong on the page', () => {
  assert.deepEqual(problems, []);
});
