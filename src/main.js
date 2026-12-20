import { render } from 'preact';
import { html } from './ui/html.js';
import { App } from './ui/app.js';
import { nav } from './ui/nav.js';
import { native } from './native.js';
import { exportBackup, importBackup, reloadState } from './state.js';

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

// The phone shell first restores saved data and reads its permissions; a browser has nothing to wait for.
native.ready().then(() => {
  if (native.kind === 'capacitor') reloadState();
  boot();
}, boot);
