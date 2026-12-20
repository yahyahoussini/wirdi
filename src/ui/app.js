// The root: decides which screen shows, and keeps the app in step with the phone.
import { useState, useEffect, useReducer, useErrorBoundary } from 'preact/hooks';
import { html } from './html.js';
import { Icon } from './common.js';
import { nav, watchNav, goTab, goBack, toast, followRoute, openPage, openSheet } from './nav.js';
import { Today, PrayerSheet, QuranSheet, TimesSheet, DhikrSheet, FactSheet } from './today.js';
import { AdhkarTab, Session } from './adhkar.js';
import { CounterTab, PhrasesSheet, ResetCountSheet, AboutPhraseSheet } from './counter.js';
import { InsightsTab } from './insights.js';
import { SettingsPage } from './settings.js';
import { Onboarding } from './onboarding.js';
import { MoreTab, QiblaPage, TravelPage, AboutPage, SourcesPage, PrivacyPage, SupportPage } from './more.js';
import { PlaceSheet, refreshPlaceQuietly } from './place.js';
import { QuranTab, MushafPage, AyahSheet, GoPageSheet } from './quran.js';
import { AccountPage, AccountRestoreSheet, AccountConflictSheet, AccountShareSheet, AccountPasswordSheet, AccountDeleteSheet } from './account.js';
import { account } from '../account/index.js';
import { content } from '../content/remote.js';
import { hasQuran } from '../quran-text.js';
import { BUILD } from '../build-info.js';
import { getState, subscribe, onChange, saveNow, applyPending, importBackup } from '../state.js';
import { native } from '../native.js';
import { scheduleSoon, scheduleNow } from '../schedule.js';
import { t, setLang, lang, guessLang, LANGS } from '../i18n/index.js';

// Five tabs at most. Once the Quran is in the app it takes a tab and Insights opens from More.
// The text can arrive from the server while the app is open, so the tabs are chosen at each draw.
const TABS_WITH_QURAN = [['today', 'today', 'tab.today'], ['quran', 'page', 'tab.quran'], ['adhkar', 'book', 'tab.adhkar'], ['counter', 'counter', 'tab.counter'], ['more', 'more', 'tab.more']];
const TABS_WITHOUT = [['today', 'today', 'tab.today'], ['adhkar', 'book', 'tab.adhkar'], ['counter', 'counter', 'tab.counter'], ['insights', 'chart', 'tab.insights'], ['more', 'more', 'tab.more']];
const SHEETS = {
  dhikr: DhikrSheet, fact: FactSheet, prayer: PrayerSheet, quran: QuranSheet, times: TimesSheet, phrases: PhrasesSheet, resetCount: ResetCountSheet, aboutPhrase: AboutPhraseSheet, place: PlaceSheet, ayah: AyahSheet, goPage: GoPageSheet,
  accountRestore: AccountRestoreSheet, accountConflict: AccountConflictSheet, accountShare: AccountShareSheet, accountPassword: AccountPasswordSheet, accountDelete: AccountDeleteSheet,
};
const PAGES = { settings: SettingsPage, qibla: QiblaPage, travel: TravelPage, about: AboutPage, sources: SourcesPage, privacy: PrivacyPage, support: SupportPage };
// A preview build may not call the server, so it has no Account page.
if (BUILD.hasAccounts) PAGES.account = AccountPage;
const CHROME = { light: '#F5F7FB', dark: '#0C1126' };

// The privacy text has its own web address, /privacy, because the app stores ask for one. Opened that
// way it shows at once, before any first-start screen; its back button leads into the app.
const asksForPrivacy = () => typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && /\/privacy$/.test(location.pathname);

function applyTheme(theme, night) {
  const mode = theme === 'auto' ? (night ? 'dark' : 'light') : theme;
  document.documentElement.dataset.theme = mode;
  native.setChrome(CHROME[mode], mode === 'light');
}

export function App() {
  const [, redraw] = useReducer((n) => n + 1, 0);
  const [now, setNow] = useState(() => new Date());
  const [info, setInfo] = useState(() => native.info());
  const state = getState();
  const [policyFirst, setPolicyFirst] = useState(asksForPrivacy);
  const [policyLang, setPolicyLang] = useState('');
  const wanted = (policyFirst && policyLang) || state.settings.lang || guessLang();
  if (lang() !== wanted) setLang(wanted);
  useEffect(() => {
    if (!policyFirst) return undefined;
    // Its back button asks to close a page: that is the way into the app.
    return watchNav(() => {
      setPolicyFirst(false);
      try {
        history.replaceState(null, '', location.pathname.replace(/privacy$/, ''));
      } catch {}
    });
  }, [policyFirst]);

  useEffect(() => {
    const stopState = subscribe(redraw);
    const stopNav = watchNav(redraw);
    onChange(scheduleSoon);
    // The Quran text or the daily facts can arrive, or be read from the device, after the first draw.
    const stopContent = content.watch((what) => {
      window.__wirdiHasQuran = hasQuran();
      if (what === 'quran-arrived') toast(t('quran.arrived'));
      // The fact reminder is planned only for days that have a fact.
      if (what === 'facts') scheduleSoon();
      redraw();
    });

    const resume = () => {
      applyPending(native.takePending());
      setInfo(native.info());
      setNow(new Date());
      scheduleNow();
      refreshPlaceQuietly();
      // Once a day: is there a Quran text or new daily facts? Asked without a sign-in, account or not.
      content.check();
      // Signed in: send what is due, a few times a day at most. Signed out, the account makes no call.
      account.upkeep();
    };
    // The phone shell talks to the app through this object.
    window.__wirdiHasQuran = hasQuran();
    window.__wirdi = {
      back: goBack,
      /** For tools that drive the app: where the person is now. */
      where: () => ({ tab: nav.tab, page: nav.page ? nav.page.name : '', sheet: nav.sheet ? nav.sheet.name : '' }),
      /** For tools that drive the app (screenshots): opens a tab, then a page or a sheet over it. */
      open(view = {}) {
        goTab(view.tab || 'today');
        if (view.page) openPage(view.page);
        if (view.sheet) openSheet(view.sheet);
      },
      onNative(event, payload) {
        if (event === 'resume' || event === 'permission') resume();
        else if (event === 'pause') saveNow();
        else if (event === 'pending') applyPending(native.takePending());
        else if (event === 'route') followRoute(native.launchRoute());
        else if (event === 'position') native.deliverPosition(payload);
        else if (event === 'exported') toast(payload === 'ok' ? t('backup.saved') : t('backup.failed'));
        else if (event === 'imported') toast(importBackup(payload) ? t('backup.restored') : t('backup.notWirdi'));
      },
    };
    const onVisible = () => {
      if (document.visibilityState === 'hidden') saveNow();
      else {
        setNow(new Date());
        if (!native.onPhone) refreshPlaceQuietly();
        content.check();
        account.upkeep();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    const clockTick = setInterval(() => setNow(new Date()), 30000);
    const route = native.launchRoute();
    if (route && getState().onboarded) followRoute(route);
    resume();
    return () => {
      stopState();
      stopNav();
      stopContent();
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(clockTick);
    };
  }, []);

  useEffect(() => applyTheme(state.settings.theme, !!info.night), [state.settings.theme, info.night]);

  // A screen that fails to draw must not leave the app broken: go back to Today and say so.
  const [crash, clearCrash] = useErrorBoundary();
  useEffect(() => {
    if (!crash) return;
    goTab('today');
    toast(t('common.recovered'));
    clearCrash();
  }, [crash]);
  if (crash) return html`<div class="app"><main class="main"></main></div>`;

  if (policyFirst) {
    return html`
      <div class="app">
        <main class="main">
          <${PrivacyPage} />
          <p class="policy-langs">${LANGS.map((l) => html`<button key=${l.id} class="link" lang=${l.id} onClick=${() => setPolicyLang(l.id)}>${l.name}</button>`)}</p>
        </main>
      </div>
    `;
  }
  if (!state.onboarded) return html`<${Onboarding} info=${info} />`;

  const SheetView = nav.sheet ? SHEETS[nav.sheet.name] : null;
  const PageView = nav.page ? PAGES[nav.page.name] : null;
  let screen;
  if (nav.page && nav.page.name === 'session') screen = html`<${Session} key=${`${nav.page.setId}:${nav.page.prayer || ''}`} page=${nav.page} />`;
  else if (nav.page && nav.page.name === 'mushaf') screen = html`<${MushafPage} page=${nav.page} />`;
  else if (nav.page && nav.page.name === 'insights') screen = html`<${InsightsTab} now=${now} asPage=${true} />`;
  else if (PageView) screen = html`<${PageView} info=${info} />`;
  else if (nav.tab === 'quran' && hasQuran()) screen = html`<${QuranTab} />`;
  else if (nav.tab === 'adhkar') screen = html`<${AdhkarTab} now=${now} />`;
  else if (nav.tab === 'counter') screen = html`<${CounterTab} now=${now} />`;
  else if (nav.tab === 'insights') screen = html`<${InsightsTab} now=${now} />`;
  else if (nav.tab === 'more') screen = html`<${MoreTab} />`;
  else screen = html`<${Today} now=${now} info=${info} />`;

  return html`
    <div class="app">
      <main class="main">${screen}</main>
      ${!nav.page && html`
        <nav class="tabs five" aria-label=${t('tab.label')}>
          ${(hasQuran() ? TABS_WITH_QURAN : TABS_WITHOUT).map(([id, icon, label]) => html`
            <button key=${id} class=${nav.tab === id ? 'is-on' : ''} aria-current=${nav.tab === id ? 'page' : undefined} onClick=${() => goTab(id)}>
              <${Icon} name=${icon} size=${22} /><span>${t(label)}</span>
            </button>
          `)}
        </nav>
      `}
      ${SheetView && html`<${SheetView} sheet=${nav.sheet} />`}
      ${nav.toast && html`<div class="toast" role="status">${nav.toast}</div>`}
    </div>
  `;
}
