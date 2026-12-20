// Takes pictures of every screen in a real browser, in each language, light and dark.
//   node tools/shots.mjs [dist/web/wirdi.html] [out-folder] [--only=quran]
// --only=quran takes just the Quran screens (used with the layout-check build).
// Needs Chrome (CHROME_PATH, or the usual install places) and the puppeteer-core package.
// It runs on the build machine; the pictures are how the screens get looked at before a release.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const plain = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const only = (process.argv.find((a) => a.startsWith('--only=')) || '').slice(7);
const file = path.resolve(plain[0] || path.join(root, 'dist/web/wirdi.html'));
const out = path.resolve(plain[1] || path.join(root, 'shots'));
const chrome = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
if (!chrome) {
  console.error('No Chrome found. Set CHROME_PATH.');
  process.exit(2);
}

const PHONE = { width: 390, height: 844, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true };
const TALL = { ...PHONE, height: 3200 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const todayKey = new Date(Date.now() - 3 * 3600 * 1000).toLocaleDateString('en-CA', { timeZone: 'Africa/Casablanca' });

// Each view: a name, what to open, and whether the screen is long enough to want a tall picture too.
const VIEWS = [
  ['today', { tab: 'today' }, true],
  ['today-times', { tab: 'today', sheet: { name: 'times', key: todayKey } }],
  ['today-place', { tab: 'today', sheet: { name: 'place' } }],
  ['today-quran', { tab: 'today', sheet: { name: 'quran' } }],
  ['adhkar', { tab: 'adhkar' }, true],
  ['session-morning', { tab: 'adhkar', page: { name: 'session', setId: 'morning', prayer: null } }],
  ['counter', { tab: 'counter' }],
  ['counter-phrases', { tab: 'counter', sheet: { name: 'phrases' } }],
  ['insights', { tab: 'insights' }, true],
  ['quran', { tab: 'quran' }, true, 'quran'],
  ['mushaf-first', { tab: 'quran', page: { name: 'mushaf', page: 1, focus: null } }, true, 'quran'],
  ['mushaf-page', { tab: 'quran', page: { name: 'mushaf', page: 50, focus: null } }, true, 'quran'],
  ['mushaf-last', { tab: 'quran', page: { name: 'mushaf', page: 604, focus: [113, 1] } }, true, 'quran'],
  ['mushaf-ayah', { tab: 'quran', page: { name: 'mushaf', page: 604, focus: null }, sheet: { name: 'ayah', s: 112, a: 1 } }, false, 'quran'],
  ['more', { tab: 'more' }],
  ['settings', { tab: 'more', page: { name: 'settings' } }, true],
  ['qibla', { tab: 'more', page: { name: 'qibla' } }],
  ['travel', { tab: 'more', page: { name: 'travel' } }, true],
  ['about', { tab: 'more', page: { name: 'about' } }],
  ['sources', { tab: 'more', page: { name: 'sources' } }, true],
  ['privacy', { tab: 'more', page: { name: 'privacy' } }, true],
  ['support', { tab: 'more', page: { name: 'support' } }],
];

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files', '--font-render-hinting=none'] });
const problems = [];
let count = 0;

async function run(lang, theme) {
  const dir = path.join(out, `${lang}-${theme}`);
  fs.mkdirSync(dir, { recursive: true });
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`${lang}/${theme}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`${lang}/${theme}: console: ${m.text().slice(0, 200)}`));
  await page.emulateTimezone('Africa/Casablanca');
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
  await page.setViewport(PHONE);
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts && document.fonts.ready);
  let n = 0;
  const snap = async (name, viewport = PHONE) => {
    await page.setViewport(viewport);
    await wait(350);
    n += 1;
    await page.screenshot({ path: path.join(dir, `${String(n).padStart(2, '0')}-${name}${viewport === TALL ? '-tall' : ''}.png`) });
    count += 1;
  };

  // First start: language, place, start.
  const quiet = !!only;
  if (!quiet) await snap('start-language');
  await page.click(`.langs button[lang="${lang}"]`);
  if (!quiet) await snap('start-place');
  await page.type('.place input[type="search"]', lang === 'ar' ? 'الرباط' : 'Rabat');
  await wait(200);
  if (!quiet) await snap('start-place-search');
  await page.click('.results .result');
  const next = async () => page.evaluate(() => [...document.querySelectorAll('.screen.onboarding > button.btn.wide')].pop().click());
  await next();
  if (!quiet) await snap('start-ready');
  await next();
  await wait(200);

  // Log a little so the screens are not empty: two prayers and a few counts.
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.main button[aria-label]')].filter((b) => /\d\d:\d\d/.test(b.getAttribute('aria-label') || ''));
    rows.slice(0, 2).forEach((b) => b.click());
  });
  await wait(150);

  const hasQuran = await page.evaluate(() => document.querySelectorAll('nav.tabs button').length === 5 && !!document.querySelector('nav.tabs button:nth-child(2)') && window.__wirdiHasQuran === true);
  for (const [name, view, long, needs] of VIEWS) {
    if (needs === 'quran' && !hasQuran) continue;
    if (only && needs !== only) continue;
    await page.evaluate((v) => window.__wirdi.open(v), view);
    if (needs === 'quran') await wait(500);
    await snap(name);
    if (long) {
      await snap(name, TALL);
      await page.setViewport(PHONE);
    }
  }

  if (only) {
    await context.close();
    return;
  }
  // Travel mode switched on, as a traveller sees it.
  await page.evaluate(() => window.__wirdi.open({ tab: 'more', page: { name: 'travel' } }));
  await page.evaluate(() => {
    const toggle = document.querySelector('.main input[type="checkbox"], .main [role="switch"]');
    if (toggle) toggle.click();
  });
  await snap('travel-on', TALL);
  await page.setViewport(PHONE);
  await page.evaluate(() => window.__wirdi.open({ tab: 'today' }));
  await snap('today-travelling');
  await context.close();
}

if (only) {
  await run('ar', 'light');
  await run('en', 'light');
  await run('ar', 'dark');
} else {
  for (const lang of ['en', 'fr', 'ar']) await run(lang, 'light');
  await run('ar', 'dark');
  await run('en', 'dark');
}
await browser.close();

console.log(`${count} pictures in ${out}`);
if (problems.length) {
  console.log(`${problems.length} problem(s) seen in the browser:`);
  for (const p of [...new Set(problems)].slice(0, 30)) console.log(`  - ${p}`);
  process.exit(1);
}
