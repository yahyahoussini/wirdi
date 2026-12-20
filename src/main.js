import { render } from 'preact';
import { html } from './ui/html.js';
import { App } from './ui/app.js';
import { nav } from './ui/nav.js';
import { native } from './native.js';
import { exportBackup, importBackup, reloadState } from './state.js';
import { content } from './content/remote.js';
import { BUILD } from './build-info.js';

// A hosted preview page can be replaced by a newer version while it is open. When the host offers
// a way to carry what is on screen across that reload, hand it the saved data and the open tab.
const hot = typeof window !== 'undefined' && window.claude && window.claude.hot ? window.claude.hot : null;

function start(kept) {
  if (kept && typeof kept.backup === 'string') importBackup(kept.backup);
  if (kept && typeof kept.tab === 'string') nav.tab = kept.tab;
  render(html`<${App} />`, document.getElementById('app'));
}

function boot() {
  if (hot && typeof hot.snapshot === 'function') hot.snapshot(() => ({ backup: exportBackup(), tab: nav.tab }));
  if (hot && typeof hot.ready === 'function') hot.ready(start);
  else start((hot && hot.data) || null);
}

// On the website, keep the app's files on the phone so it opens without a connection.
if (BUILD.target === 'web' && BUILD.hasNetwork && native.kind === 'web' && typeof navigator !== 'undefined' && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// The phone shell first restores saved data and reads its permissions.
const shellReady = native.ready().then(() => {
  if (native.kind === 'capacitor') reloadState();
}, () => {});
// What the app took from the server on an earlier day (the Quran text, the daily facts) is read from
// the device before the first screen, so the Quran tab and the fact of the day are there at once.
// A device that is slow to answer does not hold the app up: the screens follow when it does.
const keptRead = Promise.race([content.load(), new Promise((resolve) => setTimeout(resolve, 1500))]);
Promise.all([shellReady, keptRead]).then(boot, boot);
