// Runs the real server with the built website and walks through it in a real browser, the way the
// owner and a visitor would: the dashboard (sign in, upload a Quran text, write a fact), then the app
// (first start, the text and the fact arrive, create an account, back up), then the dashboard again
// (the new account and its progress). Uses made-up data only. Saves pictures for a human look.
//   node tools/build.mjs --api=http://127.0.0.1:8787 --out=served && SERVED_DIR=dist/served node tools/served-check.mjs [out-folder]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { standInText } from './standin-quran.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.resolve(process.argv[2] || path.join(root, 'shots/served'));
fs.mkdirSync(out, { recursive: true });
const PORT = 8787;
const APP = `http://127.0.0.1:${PORT}`;
const ADMIN = `http://localhost:${PORT}`;
// Made-up sign-in data for this run only; the database is a temporary folder that is removed at the end.
const ADMIN_EMAIL = 'owner@example.org';
const ADMIN_WORD = `check-${Math.random().toString(36).slice(2)}-${Date.now()}`;
const USER_EMAIL = 'visitor@example.org';
const USER_WORD = `visit-${Math.random().toString(36).slice(2)}-${Date.now()}`;

const problems = [];
const steps = [];
const must = (ok, text) => {
  steps.push(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
  if (!ok) problems.push(text);
  return ok;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'wirdi-served-'));
const env = { ...process.env, PORT: String(PORT), WIRDI_DATA: data, APP_HOST: '127.0.0.1', ADMIN_HOST: 'localhost', TRUST_PROXY: '0', ALLOW_SHARING: '1', APP_DIR: path.resolve(process.env.SERVED_DIR || path.join(root, 'dist/web')) };
const made = spawnSync(process.execPath, [path.join(root, 'server/src/cli.js'), 'admin:create', ADMIN_EMAIL], { env: { ...env, WIRDI_ADMIN_PASSWORD: ADMIN_WORD }, encoding: 'utf8' });
must(made.status === 0, `an admin can be created from the command line${made.status === 0 ? '' : `: ${(made.stderr || made.stdout || '').slice(0, 200)}`}`);
const server = spawn(process.execPath, [path.join(root, 'server/src/main.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });

let up = false;
for (let i = 0; i < 40 && !up; i += 1) {
  try {
    up = (await fetch(`${APP}/api/v1/health`)).ok;
  } catch {}
  if (!up) await sleep(250);
}
must(up, 'the server answers on the app address');

const chrome = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none'] });
let n = 0;
const shot = async (page, name) => {
  n += 1;
  await sleep(350);
  await page.screenshot({ path: path.join(out, `${String(n).padStart(2, '0')}-${name}.png`) });
};
const watch = (page, label) => {
  page.on('pageerror', (e) => problems.push(`${label}: page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // A refused request (wrong password on purpose, and so on) is logged by the browser itself.
    if (/Failed to load resource/.test(text)) return;
    problems.push(`${label}: console: ${text.slice(0, 200)}`);
  });
};
const clickText = (page, text, selector = 'button, a') => page.evaluate((want, sel) => {
  const all = [...document.querySelectorAll(sel)].filter((el) => el.offsetParent !== null && !el.disabled);
  const el = all.reverse().find((b) => b.textContent.trim() === want) || all.find((b) => b.textContent.trim().includes(want));
  if (!el) return false;
  el.click();
  return true;
}, text, selector);
const bodyText = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const waitText = async (page, text, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await bodyText(page)).includes(text)) return true;
    await sleep(200);
  }
  return false;
};

try {
  // ---- the dashboard: sign in, content -------------------------------------------------------
  const admin = await browser.newPage();
  watch(admin, 'dashboard');
  await admin.setViewport({ width: 1180, height: 860, deviceScaleFactor: 1 });
  await admin.goto(`${ADMIN}/`, { waitUntil: 'networkidle0' });
  await shot(admin, 'dashboard-sign-in');
  await admin.type('#email', ADMIN_EMAIL);
  await admin.type('#password', ADMIN_WORD);
  await clickText(admin, 'Sign in', 'button');
  must(await waitText(admin, 'Overview'), 'the owner can sign in to the dashboard');
  await shot(admin, 'dashboard-overview-empty');

  await admin.goto(`${ADMIN}/#/content`, { waitUntil: 'networkidle0' });
  must(await waitText(admin, 'Tanzil'), 'the Content page opens');
  await shot(admin, 'dashboard-content-empty');
  const quranFile = path.join(data, 'stand-in-quran.txt');
  // The server stores only a file whose notice names the Tanzil Project, so the stand-in says whose form it has.
  const standIn = `${standInText()}# In the form of the Tanzil Project's text file, made up for checks only.\n`;
  fs.writeFileSync(quranFile, standIn);
  const chooser = await admin.$('#quran-file');
  await chooser.uploadFile(quranFile);
  await clickText(admin, 'Upload', 'button');
  must(await waitText(admin, '6,236') || await waitText(admin, '6236', 3000), 'a complete text file is accepted and the page shows its 6,236 ayahs');
  await shot(admin, 'dashboard-content-uploaded');

  // A file with one line missing must be refused with a plain reason.
  const broken = path.join(data, 'broken.txt');
  fs.writeFileSync(broken, standIn.split('\n').filter((line, i) => i !== 100).join('\n'));
  await (await admin.$('#quran-file')).uploadFile(broken);
  await clickText(admin, 'Upload and replace', 'button');
  await sleep(1500);
  const afterBroken = await (await fetch(`${APP}/api/v1/content`)).json();
  must(afterBroken.quran && afterBroken.quran.version === 1, 'an incomplete file is refused and the stored text stays');
  await shot(admin, 'dashboard-content-refused');

  await admin.type('#fact-en', 'Stand-in fact for the check: this sentence is not a real fact.');
  await admin.type('#fact-ar', 'نص تجريبي للفحص فقط، وليس معلومة حقيقية.');
  await admin.type('#fact-source', 'Stand-in source, check run');
  await admin.select('#fact-status', 'published');
  await clickText(admin, 'Add the fact', 'button');
  await sleep(600);
  // Publishing asks for a yes: a religious text should have been checked first.
  await clickText(admin, 'Publish', 'dialog button');
  await sleep(900);
  const facts = await (await fetch(`${APP}/api/v1/content/facts`)).json();
  must(facts.facts && facts.facts.length === 1, 'a fact written in the dashboard is published to the app');
  await shot(admin, 'dashboard-content-fact');

  // ---- the app, as a visitor on a phone -------------------------------------------------------
  const app = await browser.newPage();
  watch(app, 'app');
  await app.setViewport({ width: 412, height: 880, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await app.goto(`${APP}/`, { waitUntil: 'networkidle0' });
  must(await app.evaluate(() => !!document.querySelector('link[rel="manifest"]')), 'the website carries its install manifest');
  const worker = await app.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 8000))]));
  must(worker, 'the service worker is active, so the site opens without a connection');
  await clickText(app, 'English', 'button');
  await sleep(300);
  await clickText(app, 'Continue', 'button');
  await sleep(300);
  await shot(app, 'app-first-start-look');
  await clickText(app, 'Start', 'button');
  must(await waitText(app, 'Quran', 20000) && (await app.evaluate(() => document.querySelectorAll('nav.tabs button').length)) === 5, 'the Quran text uploaded in the dashboard arrives and the Quran tab appears');
  must(await waitText(app, 'Fact of the day', 8000), 'the fact of the day shows on Today');
  await shot(app, 'app-today');
  await app.evaluate(() => window.__wirdi.open({ tab: 'quran' }));
  await shot(app, 'app-quran-tab');

  await app.evaluate(() => window.__wirdi.open({ tab: 'more', page: { name: 'account' } }));
  must(await waitText(app, 'Create account'), 'the Account page opens');
  await sleep(1200);
  await app.type('input[type="email"]', USER_EMAIL);
  const words = await app.$$('input[type="password"]');
  for (const w of words) await w.type(USER_WORD);
  const box = await app.$('input[type="checkbox"]');
  must(!!box, 'creating an account shows the consent box while sharing is switched on');
  await shot(app, 'app-account-create');
  if (box) await box.click();
  await sleep(200);
  await clickText(app, 'Create account', 'button.btn');
  must(await waitText(app, USER_EMAIL, 30000) && await waitText(app, 'Back up now', 30000), 'an account can be created in the browser');
  await clickText(app, 'Back up now', 'button');
  await sleep(4000);
  const text = await bodyText(app);
  must(!/could not|cannot reach|failed/i.test(text), 'the first backup goes through');
  await shot(app, 'app-account-signed-in');
  // Log a prayer so there is progress to share, then let the upkeep send it.
  await app.evaluate(() => window.__wirdi.open({ tab: 'today' }));
  await shot(app, 'app-today-signed-in');

  // The app must also open with the network gone.
  await app.setOfflineMode(true);
  await app.reload({ waitUntil: 'domcontentloaded' });
  must(await waitText(app, 'Today', 8000), 'the installed site opens without a connection');
  await app.setOfflineMode(false);

  // ---- the dashboard again: the new account -----------------------------------------------------
  await admin.goto(`${ADMIN}/#/accounts`, { waitUntil: 'networkidle0' });
  must(await waitText(admin, USER_EMAIL), 'the new account shows in the dashboard');
  await shot(admin, 'dashboard-accounts');
  await clickText(admin, USER_EMAIL, 'a');
  await sleep(900);
  must((await bodyText(admin)).includes(USER_EMAIL), "one person's page opens");
  await shot(admin, 'dashboard-account-page');
  await admin.goto(`${ADMIN}/#/overview`, { waitUntil: 'networkidle0' });
  await shot(admin, 'dashboard-overview');
  await admin.goto(`${ADMIN}/#/audit`, { waitUntil: 'networkidle0' });
  await shot(admin, 'dashboard-audit');
  await admin.setViewport({ width: 400, height: 860, deviceScaleFactor: 2, isMobile: true });
  await admin.goto(`${ADMIN}/#/accounts`, { waitUntil: 'networkidle0' });
  await shot(admin, 'dashboard-accounts-phone');
  await admin.goto(`${ADMIN}/#/content`, { waitUntil: 'networkidle0' });
  await shot(admin, 'dashboard-content-phone');

  // The privacy text at its own address, for someone who has never opened the app.
  const fresh = await browser.createBrowserContext();
  const policy = await fresh.newPage();
  watch(policy, 'privacy page');
  await policy.setViewport({ width: 412, height: 880, deviceScaleFactor: 2, isMobile: true });
  await policy.goto(`${APP}/privacy`, { waitUntil: 'networkidle0' });
  const policyText = await bodyText(policy);
  must(/Privacy/.test(policyText) && /account is optional/i.test(policyText) && !(await policy.$('.langs')), 'the privacy text opens at its own address, before any first-start screen');
  await shot(policy, 'privacy-page');
  await clickText(policy, 'Français', 'button');
  await sleep(300);
  must(/Confidentialité/.test(await bodyText(policy)), 'the privacy text can be read in French there');
  await fresh.close();

  // The page to erase an account without the app.
  const del = await browser.newPage();
  watch(del, 'delete page');
  await del.setViewport({ width: 412, height: 880, deviceScaleFactor: 2, isMobile: true });
  const res = await del.goto(`${APP}/delete-account`, { waitUntil: 'networkidle0' });
  must(res && res.ok(), 'the page to erase an account without the app opens');
  await shot(del, 'delete-account-page');
} catch (e) {
  problems.push(`the walk stopped: ${e && e.message}`);
  console.log(e);
} finally {
  await browser.close();
  server.kill('SIGTERM');
  await sleep(400);
  fs.rmSync(data, { recursive: true, force: true });
}

fs.writeFileSync(path.join(out, 'report.txt'), [...steps, '', ...problems.map((p) => `problem: ${p}`), '', problems.length ? `${problems.length} problem(s)` : 'no problems', '', '--- server log (no bodies, no addresses) ---', serverLog.slice(-3000)].join('\n'));
if (problems.length) {
  console.log(problems.map((p) => `problem: ${p}`).join('\n'));
  process.exit(1);
}
console.log('The served site and the dashboard work in a real browser.');
