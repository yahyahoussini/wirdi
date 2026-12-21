// Where the person is in the app: a tab, an optional page over it, an optional sheet, and a short toast.
const listeners = new Set();
let toastTimer = 0;

export const nav = { tab: 'today', page: null, sheet: null, toast: '' };
const emit = () => listeners.forEach((fn) => fn());

export function watchNav(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function goTab(tab) {
  nav.tab = tab;
  nav.page = null;
  nav.sheet = null;
  emit();
}

export function openPage(page) {
  nav.page = page;
  nav.sheet = null;
  emit();
}

export function closePage() {
  nav.page = null;
  nav.sheet = null;
  emit();
}

export function openSheet(sheet) {
  nav.sheet = sheet;
  emit();
}

export function closeSheet() {
  nav.sheet = null;
  emit();
}

/** The phone's back button. Returns false when there is nothing left to close. */
export function goBack() {
  if (nav.sheet) return closeSheet(), true;
  if (nav.page) return closePage(), true;
  if (nav.tab !== 'today') return goTab('today'), true;
  return false;
}

export function toast(text) {
  nav.toast = text;
  emit();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    nav.toast = '';
    emit();
  }, 2600);
}

let dailyReader = null;
/** Set by the Quran screens: opens the reader at the day's page, or says it cannot (no text yet). */
export function setDailyReader(fn) {
  dailyReader = fn;
}

/** Opens what a tapped reminder points to: "session/morning", "quran", "dhikr", "fact", "counter" or "today". */
export function followRoute(route) {
  const [head, rest] = String(route || '').split('/');
  if (head === 'session' && rest) {
    nav.tab = 'adhkar';
    openPage({ name: 'session', setId: rest, prayer: null });
  } else if (head === 'dhikr') {
    goTab('today');
    openSheet({ name: 'dhikr' });
  } else if (head === 'fact') {
    goTab('today');
    openSheet({ name: 'fact' });
  } else if (head === 'quran' && dailyReader && dailyReader()) {
    // The reader is open at the page.
  } else if (head === 'quran') {
    goTab('today');
    openSheet({ name: 'quran' });
  } else goTab(head === 'counter' ? 'counter' : 'today');
}
