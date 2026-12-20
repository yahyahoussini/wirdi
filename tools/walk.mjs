// Walks through the built app in a simulated browser and reports anything that throws.
//   node tools/walk.mjs [dist/web/wirdi.html]
// For each language it goes through the first-start screens, opens every tab, presses every button
// it finds there, and presses every button on whatever that opened. It checks behaviour, not looks.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const file = path.resolve(process.argv[2] || path.join(root, 'dist/web/wirdi.html'));
const page = fs.readFileSync(file, 'utf8');
const RAW_KEY = /\b(?:tab|common|today|prayer|place|settings|onb|travel|qibla|about|sources|privacy|support|backup|insights|adhkar|session|counter|set|extra|item|school|method|compass|unit|more|times|quran|remind|mushaf)\.[a-z][A-Za-z0-9.]*[a-z0-9]\b/;

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function boot(langId) {
  const problems = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => problems.push(`page error: ${e.detail && e.detail.stack ? e.detail.stack.split('\n').slice(0, 3).join(' | ') : e.message}`));
  virtualConsole.on('error', (...a) => problems.push(`console.error: ${a.map(String).join(' ').slice(0, 300)}`));
  const dom = new JSDOM(page, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://wirdi.test/',
    virtualConsole,
    beforeParse(window) {
      window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      window.scrollTo = () => {};
      window.Element.prototype.scrollIntoView = () => {};
      window.URL.createObjectURL = () => 'blob:walk';
      // Files beside the page (the Quran text) are read from the build folder.
      window.fetch = async (url) => {
        const name = decodeURIComponent(new URL(String(url), 'https://wirdi.test/').pathname).replace(/^\/+/, '');
        const local = path.join(path.dirname(file), name);
        const ok = !name.includes('..') && fs.existsSync(local);
        return { ok, status: ok ? 200 : 404, text: async () => (ok ? fs.readFileSync(local, 'utf8') : '') };
      };
      window.HTMLAnchorElement.prototype.click = function () {};
      window.HTMLInputElement.prototype.click = function () {
        if (this.type === 'file') return;
        this.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
      };
    },
  });
  const { window } = dom;
  const { document } = window;
  window.addEventListener('error', (e) => problems.push(`uncaught: ${e.message}`));
  await wait(20);

  const press = async (el) => {
    el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await wait(0);
    await wait(0);
  };
  const type = async (el, text) => {
    el.value = text;
    el.dispatchEvent(new window.Event('input', { bubbles: true }));
    await wait(0);
  };

  // First start: language, place, start.
  const langButton = document.querySelector(`.langs button[lang="${langId}"]`);
  if (!langButton) return { problems: [`no language button for ${langId}`], presses: 0 };
  await press(langButton);
  const search = document.querySelector('.place input[type="search"]');
  if (search) {
    await type(search, 'Rabat');
    const hit = document.querySelector('.results .result');
    if (hit) await press(hit);
    else problems.push('city search found nothing for Rabat');
  } else problems.push('no city search on the first-start screen');
  for (let i = 0; i < 2; i++) {
    const next = [...document.querySelectorAll('.screen.onboarding > button.btn.wide')].pop();
    if (next) await press(next);
  }
  if (!document.querySelector('nav.tabs')) return { problems: [...problems, 'the app did not open after the first-start screens'], presses: 0 };
  if (document.documentElement.lang !== langId) problems.push(`page language is "${document.documentElement.lang}", expected "${langId}"`);
  const wantDir = langId === 'ar' ? 'rtl' : 'ltr';
  if ((document.documentElement.dir || 'ltr') !== wantDir) problems.push(`page direction is "${document.documentElement.dir}", expected "${wantDir}"`);

  const home = async (tabIndex) => {
    for (let i = 0; i < 6 && window.__wirdi && window.__wirdi.back(); i++) await wait(0);
    const tabs = document.querySelectorAll('nav.tabs button');
    if (tabs[tabIndex]) await press(tabs[tabIndex]);
  };
  // Language buttons are left alone so that the whole walk stays in the language under test.
  const LANG_NAMES = new Set(['English', 'Français', 'العربية']);
  const targets = () => [...document.querySelectorAll('.app button, .app a.btn, .app input[type="checkbox"], .app [role="switch"]')].filter((el) => !el.closest('nav.tabs') && !el.disabled && !LANG_NAMES.has((el.textContent || '').trim()));
  const check = (where) => {
    const text = (document.getElementById('app') || document.body).textContent || '';
    const raw = text.match(RAW_KEY);
    if (raw) problems.push(`untranslated text key "${raw[0]}" at ${where}`);
    if (/undefined|NaN|\[object Object\]/.test(text)) problems.push(`"${text.match(/undefined|NaN|\[object Object\]/)[0]}" shown at ${where}`);
  };

  let presses = 0;
  const tabCount = document.querySelectorAll('nav.tabs button').length;
  for (let tab = 0; tab < tabCount; tab++) {
    await home(tab);
    check(`tab ${tab}`);
    const first = targets().length;
    for (let i = 0; i < first; i++) {
      await home(tab);
      const el = targets()[i];
      if (!el) break;
      const label = (el.getAttribute('aria-label') || el.textContent || el.className || '').trim().slice(0, 40);
      const before = problems.length;
      await press(el);
      presses++;
      check(`tab ${tab} > "${label}"`);
      // Whatever that opened: press each of its buttons once, from the same starting point.
      const second = targets().length;
      for (let j = 0; j < second && j < 60; j++) {
        await home(tab);
        const again = targets()[i];
        if (!again) break;
        await press(again);
        const inner = targets()[j];
        if (!inner) continue;
        const innerLabel = (inner.getAttribute('aria-label') || inner.textContent || inner.className || '').trim().slice(0, 40);
        const mark = problems.length;
        await press(inner);
        presses++;
        check(`tab ${tab} > "${label}" > "${innerLabel}"`);
        if (problems.length > mark) problems[mark] += `   [after: tab ${tab} > "${label}" > "${innerLabel}"]`;
        // A press can change the language (settings); keep the walk in the language under test.
        if (document.documentElement.lang !== langId) {
          problems.push(`language changed to "${document.documentElement.lang}" at tab ${tab} > "${label}" > "${innerLabel}" (expected when the walk presses a language button)`);
          break;
        }
      }
      if (problems.length > before && !/\[after:/.test(problems[before])) problems[before] += `   [after: tab ${tab} > "${label}"]`;
      if (document.documentElement.lang !== langId) {
        problems.push(`language changed to "${document.documentElement.lang}" at tab ${tab} > "${label}" (expected when the walk presses a language button)`);
        break;
      }
    }
  }
  // A screen that cannot be drawn must send the person back to Today, not leave a broken page.
  // (A times sheet without its day is such a screen; the error it throws is expected here.)
  const known = problems.length;
  window.__wirdi.open({ tab: 'more' });
  await wait(20);
  window.__wirdi.open({ tab: 'more', sheet: { name: 'times' } });
  await wait(60);
  problems.length = known;
  const where = window.__wirdi.where();
  if (!document.querySelector('nav.tabs') || where.tab !== 'today' || where.sheet) problems.push(`no recovery after a screen failed to draw (now at ${JSON.stringify(where)})`);
  if (!document.querySelector('.toast')) problems.push('no message after a screen failed to draw');
  window.close();
  return { problems, presses };
}

let failed = false;
for (const id of ['en', 'fr', 'ar']) {
  const { problems, presses } = await boot(id);
  const real = [...new Set(problems)].filter((p) => !/expected when the walk presses a language button/.test(p));
  const notes = problems.filter((p) => /expected when the walk presses a language button/.test(p));
  console.log(`${id}: ${presses} presses, ${real.length} problem${real.length === 1 ? '' : 's'}`);
  for (const n of notes) console.log(`   note: ${n}`);
  for (const p of real.slice(0, 25)) console.log(`   - ${p}`);
  if (real.length) failed = true;
}
process.exit(failed ? 1 : 0);
