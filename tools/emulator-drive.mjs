// Drives the test app on the emulator and checks what only a phone can show: the screens as the
// phone draws them, the reminders handed to Android, a test reminder, and the place read from the
// phone's position. It talks to the app's own page through the debugging port of the test build.
//   node tools/emulator-drive.mjs            (run by tools/emulator-smoke.sh, after the app is started)
// Writes pictures and smoke/report.json. Exit code 1 when a check that must hold fails.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const APP = 'ma.brandhub.wirdi.test';
const OUT = 'smoke';
const PORT = 9333;
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function adb(...args) {
  try {
    return execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    return String((e && e.stdout) || '');
  }
}
const report = { app: APP, steps: [], facts: {}, problems: [], notes: [] };
const must = (ok, text) => {
  report.steps.push(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
  if (!ok) report.problems.push(text);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
  return ok;
};
const note = (text) => {
  report.notes.push(text);
  console.log(`note ${text}`);
};

/** A system window over the app (for example "Pixel Launcher isn't responding") would hide every picture. */
function clearSystemDialogs() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
  const xml = adb('shell', 'cat', '/sdcard/ui.xml');
  if (!/isn(&apos;|')t responding|keeps stopping/.test(xml)) return false;
  const wait = [...xml.matchAll(/<node [^>]*>/g)].map((m) => m[0]).find((n) => /text="Wait"/.test(n));
  const b = wait && wait.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  if (b) adb('shell', 'input', 'tap', String((+b[1] + +b[3]) >> 1), String((+b[2] + +b[4]) >> 1));
  else adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.CLOSE_SYSTEM_DIALOGS');
  return true;
}
let shotNo = 0;
async function shot(name) {
  await sleep(900);
  if (clearSystemDialogs()) await sleep(1200);
  shotNo += 1;
  const file = `${OUT}/${String(shotNo).padStart(2, '0')}-${name}.png`;
  fs.writeFileSync(file, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64e6 }));
}

// ---- the debugging port -------------------------------------------------------------------
const pid = adb('shell', 'pidof', APP).trim().split(/\s+/)[0];
if (!pid) {
  must(false, 'the app is running');
  finish();
}
adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
let target = null;
for (let i = 0; i < 40 && !target; i += 1) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    target = list.find((p) => p.type === 'page' && /localhost/.test(p.url)) || null;
  } catch {}
  if (!target) await sleep(1000);
}
if (!must(!!target, 'the app page answers on the debugging port')) finish();
report.facts.url = target.url;

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, bad) => {
  ws.onopen = ok;
  ws.onerror = () => bad(new Error('socket'));
});
let seq = 0;
const waiting = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) {
    waiting.get(msg.id)(msg);
    waiting.delete(msg.id);
  }
};
function send(method, params = {}) {
  seq += 1;
  const id = seq;
  return new Promise((ok) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      ok({ error: { message: 'no answer in 40 s' } });
    }, 40000);
    waiting.set(id, (msg) => {
      clearTimeout(timer);
      ok(msg);
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
/** Runs an expression in the app's page and returns its value (promises are awaited). */
async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.error) return { __error: r.error.message };
  if (r.result.exceptionDetails) return { __error: (r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description) || r.result.exceptionDetails.text };
  return r.result.result.value;
}
const press = (text) => ev(`(() => {
  const want = ${JSON.stringify(text)};
  const all = [...document.querySelectorAll('#app button, #app a')];
  const el = all.find((b) => b.textContent.trim() === want) || all.find((b) => b.textContent.trim().includes(want));
  if (!el) return false;
  el.click();
  return true;
})()`);
const screenText = () => ev(`document.querySelector('#app').innerText.replace(/\\s+/g, ' ').slice(0, 700)`);
const open = (view) => ev(`(window.__wirdi.open(${JSON.stringify(view)}), true)`);
const plugin = (name, call) => ev(`(async () => { const p = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.${name}; if (!p) return { __error: 'no plugin ${name}' }; return await p.${call}; })()`);

// ---- first start --------------------------------------------------------------------------
await sleep(1500);
const first = await ev(`({ langs: document.querySelectorAll('.langs button').length, platform: window.Capacitor && window.Capacitor.getPlatform(), native: window.Capacitor && window.Capacitor.isNativePlatform(), ua: navigator.userAgent, w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`);
report.facts.first = first;
must(first && first.langs === 3, 'first start shows the three languages');
must(first && first.platform === 'android' && first.native === true, 'the page runs inside the Android shell');
await shot('first-start');

must(await press('English'), 'English can be chosen');
await sleep(800);
report.facts.placeScreen = await screenText();
must(/Fajr/.test(report.facts.placeScreen || ''), 'the place step shows prayer times');
await shot('place');

must(await press('Continue'), 'Continue works');
await sleep(800);
report.facts.readyScreen = await screenText();
await shot('ready');
must(await press('Start'), 'Start works');
await sleep(1500);
report.facts.today = await screenText();
must(await ev(`!!document.querySelector('nav.tabs')`), 'the Today screen with its tabs is up');
await shot('today');

// ---- edges of the screen ------------------------------------------------------------------
report.facts.insets = await ev(`(() => {
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(d);
  const c = getComputedStyle(d);
  const v = { top: c.paddingTop, right: c.paddingRight, bottom: c.paddingBottom, left: c.paddingLeft };
  d.remove();
  return v;
})()`);
note(`safe edges reported to the page: ${JSON.stringify(report.facts.insets)}`);

// ---- reminders handed to Android ----------------------------------------------------------
await sleep(4000);
const perm = await plugin('LocalNotifications', 'checkPermissions()');
const exact = await plugin('LocalNotifications', 'checkExactNotificationSetting()');
const channels = await plugin('LocalNotifications', 'listChannels()');
const pending = await plugin('LocalNotifications', 'getPending()');
const held = (pending && pending.notifications) || [];
report.facts.reminders = {
  permission: perm,
  exact,
  channels: ((channels && channels.channels) || []).map((c) => `${c.id}:${c.importance}`),
  pending: held.length,
  firstFew: held.slice().sort((a, b) => new Date(a.schedule && a.schedule.at) - new Date(b.schedule && b.schedule.at)).slice(0, 6).map((n) => `${n.schedule && n.schedule.at} | ${n.title} | ${n.body}`),
};
must(perm && perm.display === 'granted', 'the reminder permission (granted by the test) is seen by the app');
must(held.length > 20, `reminders are handed to Android (${held.length} waiting)`);
must(report.facts.reminders.channels.some((c) => c.startsWith('wirdi-prayer')) && report.facts.reminders.channels.some((c) => c.startsWith('wirdi-wird')), 'both reminder channels exist');
const alarms = adb('shell', 'dumpsys', 'alarm').split('\n').filter((l) => l.includes(APP) && /RTC|ELAPSED/.test(l)).length;
report.facts.reminders.androidAlarms = alarms;
note(`Android's own alarm list holds ${alarms} lines for the app; exact timing: ${JSON.stringify(exact)}`);

// ---- every tab and the main pages -----------------------------------------------------------
const hasQuran = await ev('!!window.__wirdiHasQuran');
report.facts.hasQuran = hasQuran;
const views = [
  ['adhkar', { tab: 'adhkar' }],
  ['counter', { tab: 'counter' }],
  ['more', { tab: 'more' }],
  ['settings', { tab: 'more', page: { name: 'settings' } }],
  ['qibla', { tab: 'more', page: { name: 'qibla' } }],
  ['travel', { tab: 'more', page: { name: 'travel' } }],
  ['about', { tab: 'more', page: { name: 'about' } }],
  ['times-sheet', { tab: 'today', sheet: { name: 'times', key: new Date().toLocaleDateString('en-CA') } }],
  ['dhikr-sheet', { tab: 'today', sheet: { name: 'dhikr' } }],
];
if (hasQuran) views.unshift(['quran', { tab: 'quran' }]);
for (const [name, view] of views) {
  const r = await open(view);
  await sleep(500);
  const text = await screenText();
  const opened = await ev(`(() => { return JSON.stringify(window.__wirdi.where()); })()`);
  const want = view.page ? `"page":"${view.page.name}"` : view.sheet ? `"sheet":"${view.sheet.name}"` : `"tab":"${view.tab}"`;
  must(r === true && typeof text === 'string' && text.length > 40 && String(opened).includes(want), `${name} opens`);
  await shot(name);
  await ev(`(window.__wirdi.back(), true)`);
}

// ---- the phone's back key -----------------------------------------------------------------
await open({ tab: 'more', page: { name: 'about' } });
await sleep(400);
const before = await screenText();
adb('shell', 'input', 'keyevent', '4');
await sleep(900);
const after = await screenText();
must(before !== after && !!adb('shell', 'pidof', APP).trim(), 'the back key closes a page and keeps the app open');

// ---- a test reminder, as the person would send it from Settings ---------------------------
await open({ tab: 'more', page: { name: 'settings' } });
await sleep(500);
must(await press('Send a test reminder'), 'the test reminder button is there');
await sleep(16000);
const posted = adb('shell', 'dumpsys', 'notification', '--noredact');
const mine = posted.split('NotificationRecord(').filter((r) => r.includes(`pkg=${APP}`));
report.facts.testReminder = { records: mine.length, channel: (mine[0] && (mine[0].match(/channel=[^\s,]+|mChannelId=[^\s,]+/) || [''])[0]) || '' };
must(mine.length > 0, 'the test reminder was shown by Android');
adb('shell', 'cmd', 'statusbar', 'expand-notifications');
await shot('reminder-in-shade');
adb('shell', 'cmd', 'statusbar', 'collapse');
await sleep(800);

// ---- the place from the phone's position (Marrakesh is set on the emulator) -----------------
await open({ tab: 'today', sheet: { name: 'place' } });
await sleep(600);
const readPlace = () => ev(`(() => { try { const s = JSON.parse(localStorage.getItem('wirdi-state') || '{}'); return (s.settings && s.settings.loc) || null; } catch { return null; } })()`);
await ev(`(window.__wirdi.onNative('pause'), true)`);
const placeBefore = await readPlace();
const pressed = await press('Use my location');
let placeAfter = placeBefore;
let placeError = '';
for (let i = 0; i < 40 && pressed; i += 1) {
  await sleep(1000);
  await ev(`(window.__wirdi.onNative('pause'), true)`);
  placeAfter = await readPlace();
  placeError = await ev(`(() => { const n = document.querySelector('.place .notice'); return n ? n.textContent : ''; })()`);
  if (placeError || (placeAfter && placeAfter.mode === 'auto')) break;
}
report.facts.place = { before: placeBefore, after: placeAfter, error: placeError, pressed };
await shot('place-from-position');
if (placeAfter && placeAfter.mode === 'auto') note(`place from the phone's position: ${placeAfter.name || ''} (${placeAfter.lat}, ${placeAfter.lon})`);
else note(`the emulator gave no position (${placeError || 'no answer'}); this needs a real phone`);
await ev(`(window.__wirdi.back(), true)`);

// ---- Arabic and dark, as the phone draws them ---------------------------------------------
await open({ tab: 'more', page: { name: 'settings' } });
await sleep(400);
await press('العربية');
await sleep(700);
// The app opens in the light look by default; "follow the phone" is the choice that tracks dark mode.
must((await ev(`document.documentElement.dataset.theme`)) === 'light', 'the light look is the default');
await press('حسب الهاتف');
await sleep(400);
await open({ tab: 'today' });
const ar = await ev(`({ dir: document.documentElement.dir, lang: document.documentElement.lang })`);
must(ar && ar.dir === 'rtl', 'Arabic switches the app to right-to-left');
await shot('today-arabic');
adb('shell', 'cmd', 'uimode', 'night', 'yes');
await sleep(2500);
const theme = await ev(`document.documentElement.dataset.theme`);
must(theme === 'dark', 'the app follows the phone into dark mode');
await shot('today-arabic-dark');
if (hasQuran) {
  await open({ tab: 'quran' });
  await shot('quran-arabic-dark');
}
adb('shell', 'cmd', 'uimode', 'night', 'no');

// ---- leaving and coming back keeps the data -------------------------------------------------
adb('shell', 'input', 'keyevent', '3');
await sleep(1500);
adb('shell', 'am', 'force-stop', APP);
await sleep(800);
adb('shell', 'am', 'start', '-W', '-n', `${APP}/ma.brandhub.wirdi.MainActivity`);
await sleep(6000);
await shot('after-restart');
report.facts.afterRestart = 'see the picture: the app must open on Today in Arabic, not on first start';

finish();

function finish() {
  try {
    ws && ws.close();
  } catch {}
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  fs.writeFileSync(`${OUT}/report.txt`, [...report.steps, '', ...report.notes.map((n) => `note ${n}`), '', report.problems.length ? `${report.problems.length} problem(s)` : 'no problems'].join('\n'));
  process.exit(report.problems.length ? 1 : 0);
}
