// The whole app in a simulated browser while the Quran text and the daily facts arrive from the
// server: the screens redraw by themselves, a toast says the Quran is in the app, the reader opens,
// the fact of the day shows on Today and gets its reminder. The server is a stand-in that follows
// server/README.md; the text is the stand-in of tools/standin-quran.mjs, never the Quran.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM, VirtualConsole } from 'jsdom';
import { h, render } from 'preact';
import { contentServer, fakeIndexedDB, fillerFacts } from './content-helpers.js';
import * as S from '../src/state.js';
import { setLang, t } from '../src/i18n/index.js';
import { nav, goTab, openPage, followRoute } from '../src/ui/nav.js';
import { App } from '../src/ui/app.js';
import { BUILD } from '../src/build-info.js';
import { content, CHECK_EVERY_MS } from '../src/content/remote.js';
import { hasQuran, _setQuranText } from '../src/quran-text.js';
import { factOfDay } from '../src/lib/facts.js';
import { dayKey } from '../src/lib/dates.js';
import { standInText } from '../tools/standin-quran.mjs';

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const all = (selector) => [...document.querySelectorAll(selector)];
const text = () => document.getElementById('app').textContent;
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const tabs = () => all('nav.tabs button').map((b) => b.textContent.trim());
const button = (label) => all('button').find((b) => b.textContent.trim() === label || b.querySelector('.row-title, .field-text > span')?.textContent.trim() === label);
const planned = () => JSON.parse(window.__wirdiSchedule || '{"items":[]}').items;

async function until(check, what, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) assert.fail(`waited in vain for ${what}. On the page: ${text().slice(0, 300)}`);
    await sleep(10);
  }
}

// A build without the text, a phone past the first-start screens, a server with nothing on it yet.
const server = contentServer();
const idb = fakeIndexedDB();
const realNow = Date.now;
const realFetch = globalThis.fetch;
BUILD.hasQuran = false;
globalThis.indexedDB = idb;
globalThis.fetch = (...a) => server.fetch(...a);
localStorage.clear();
content._restart();
_setQuranText(null);
S._reset('');
S.setSetting('lang', 'en');
S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
S.finishOnboarding();
setLang('en');
/** The app comes back to the front, as when the person returns to it. */
const comeBack = () => document.dispatchEvent(new window.Event('visibilitychange'));

render(h(App), document.getElementById('app'));
await sleep(80);
test.after(() => {
  render(null, document.getElementById('app'));
  window.close();
  Date.now = realNow;
  globalThis.fetch = realFetch;
  delete globalThis.indexedDB;
  BUILD.hasQuran = true;
});

test('opened with nothing on the server: the app asks once, has no Quran tab and no fact card', async () => {
  assert.deepEqual(server.took(), ['GET content'], 'asked as the app opened');
  assert.deepEqual(tabs(), [t('tab.today'), t('tab.adhkar'), t('tab.counter'), t('tab.insights'), t('tab.more')]);
  assert.equal(window.__wirdiHasQuran, false);
  assert.equal(document.querySelector('.fact-card'), null);
  // Coming back to the front the same day asks nothing.
  comeBack();
  await sleep(30);
  assert.deepEqual(server.took(), []);
  await until(() => window.__wirdiSchedule, 'the reminders to be planned', 2000);
  assert.ok(!planned().some((i) => i.id === 'f:fact'));
});

test('a day later the owner has uploaded the text and published facts: the screens follow by themselves', async () => {
  server.putQuran(standInText());
  server.setFacts(fillerFacts(3));
  Date.now = () => realNow() + CHECK_EVERY_MS + 60000;
  comeBack();
  await until(() => document.querySelector('.toast'), 'the toast');
  assert.equal(document.querySelector('.toast').textContent, t('quran.arrived'));
  // The facts are fetched after the text.
  await until(() => content.facts().length === 3, 'the facts');
  assert.deepEqual(server.took(), ['GET content', 'GET content/quran', 'GET content/facts']);

  // The Quran took the second tab, and Insights moved to the More tab.
  assert.deepEqual(tabs(), [t('tab.today'), t('tab.quran'), t('tab.adhkar'), t('tab.counter'), t('tab.more')]);
  assert.equal(window.__wirdiHasQuran, true);
  assert.equal(hasQuran(), true);

  // Today shows the fact of the day, and its sheet shows it whole.
  const fact = factOfDay(dayKey(), content.facts());
  const card = await until(() => document.querySelector('.fact-card'), 'the fact card');
  assert.equal(card.querySelector('.fact-text').textContent, fact.en);
  assert.deepEqual([card.querySelector('.fact-text').lang, card.querySelector('.fact-text').dir], ['en', 'ltr']);
  assert.equal(card.querySelector('.fact-source').textContent, fact.source);
  click(card);
  await until(() => nav.sheet && nav.sheet.name === 'fact' && document.querySelector('.sheet .fact-text'), 'the fact sheet');
  assert.ok(document.querySelector('.sheet').textContent.includes(fact.en) && document.querySelector('.sheet').textContent.includes(fact.source));
  click(button(t('common.close')));
  await until(() => !nav.sheet, 'the sheet to close');

  // The reminder for it is planned, for 16:00, and opens the sheet.
  const item = await until(() => planned().find((i) => i.id === 'f:fact'), 'the fact reminder in the plan', 3000);
  assert.deepEqual([new Date(item.t).getHours(), item.route, item.title], [16, 'fact', t('fact.title')]);
  goTab('more');
  followRoute(item.route);
  await until(() => nav.tab === 'today' && document.querySelector('.sheet .fact-text'), 'the sheet a tapped reminder opens');
  click(button(t('common.close')));
  await until(() => !nav.sheet, 'the sheet to close');

  // The reader opens and reads the text kept on the phone.
  click(all('nav.tabs button')[1]);
  await until(() => text().includes(t('mushaf.lead')), 'the Quran tab');
  click(document.querySelector('.continue'));
  await until(() => all('.ayah-text').length === 7, 'the first page of the reader');
  assert.ok(text().includes(t('mushaf.standIn')), 'the stand-in text is flagged');
  window.__wirdi.back();
  await until(() => all('nav.tabs button').length === 5, 'the tabs to come back');

  // More: the Insights row is there, and the Sources page shows the notice of the file.
  click(all('nav.tabs button')[4]);
  await until(() => button(t('tab.insights')), 'the Insights row');
  assert.ok(!text().includes(t('more.quranComing')));
  click(button(t('sources.title')));
  const notice = await until(() => document.querySelector('pre.quran-notice'), 'the notice of the file');
  assert.equal(notice.textContent, '# STAND-IN TEXT FOR LAYOUT CHECKS. THIS IS NOT THE QURAN.');
  window.__wirdi.back();
});

test("the fact reminder's switch in Settings takes it out of the plan and puts it back", async () => {
  openPage({ name: 'settings' });
  const toggle = await until(() => all('label.field.toggle').find((l) => l.textContent.includes(t('settings.factHint'))), 'the switch');
  assert.equal(toggle.querySelector('input').checked, true);
  click(toggle.querySelector('input'));
  await until(() => !planned().some((i) => i.id === 'f:fact'), 'the reminder to leave the plan', 3000);
  assert.equal(S.getState().settings.remind.fact, false);
  click(all('label.field.toggle').find((l) => l.textContent.includes(t('settings.factHint'))).querySelector('input'));
  await until(() => planned().some((i) => i.id === 'f:fact'), 'the reminder to come back', 3000);
  goTab('today');
  await sleep(20);
});

test('after a restart the Quran tab and the fact are there at the first draw, without a call', async () => {
  await until(() => !nav.toast, 'the earlier toast to go');
  render(null, document.getElementById('app'));
  content._restart();
  _setQuranText(null);
  server.took();
  // As src/main.js does before the first screen.
  await content.load();
  render(h(App), document.getElementById('app'));
  assert.equal(tabs()[1], t('tab.quran'));
  assert.ok(document.querySelector('.fact-card'));
  await sleep(60);
  assert.equal(window.__wirdiHasQuran, true);
  assert.deepEqual(server.took(), [], 'asked already today');
  assert.equal(document.querySelector('.toast'), null, 'a text that was already there is not announced again');
});

test('nothing went wrong on the page while all of this happened', () => {
  assert.deepEqual(problems, []);
});
