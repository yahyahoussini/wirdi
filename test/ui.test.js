// Draws every screen in every language without a browser, to catch a broken template or a missing text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import * as S from '../src/state.js';
import { setLang, LANGS } from '../src/i18n/index.js';
import { nav } from '../src/ui/nav.js';
import { App } from '../src/ui/app.js';
import { Today, PrayerSheet, QuranSheet, TimesSheet } from '../src/ui/today.js';
import { AdhkarTab, Session } from '../src/ui/adhkar.js';
import { CounterTab, PhrasesSheet, ResetCountSheet, AboutPhraseSheet } from '../src/ui/counter.js';
import { InsightsTab } from '../src/ui/insights.js';
import { SettingsPage } from '../src/ui/settings.js';
import { Onboarding } from '../src/ui/onboarding.js';
import { MoreTab, QiblaPage, TravelPage, AboutPage, SourcesPage, PrivacyPage, SupportPage, compassPoint } from '../src/ui/more.js';
import { PlaceSheet } from '../src/ui/place.js';
import { QuranTab, MushafPage, AyahSheet, GoPageSheet, surahName } from '../src/ui/quran.js';
import { _setQuranText, quranText } from '../src/quran-text.js';
import { parseTanzil } from '../src/lib/quran.js';
import { standInText } from '../tools/standin-quran.mjs';
import { dayKey } from '../src/lib/dates.js';

const now = new Date(2026, 11, 20, 14, 30);
_setQuranText(parseTanzil(standInText()));
const info = { notifications: true, exact: true, night: false, version: 'test' };
const draw = (Comp, props = {}) => renderToString(h(Comp, props));
const KEY_LIKE = />\s*(?:prayer|time|tab|set|extra|item|common|unit|rel|today|times|quran|adhkar|session|counter|insights|place|settings|backup|method|school|onb|more|qibla|compass|travel|about|sources|privacy|support|notif|mushaf)\.[A-Za-z0-9.]+\s*</;

function onboarded(lang) {
  S._reset('');
  S.setSetting('lang', lang);
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
  S.finishOnboarding();
  setLang(lang);
  nav.tab = 'today';
  nav.page = null;
  nav.sheet = null;
}

for (const { id } of LANGS) {
  test(`${id}: every screen draws`, () => {
    onboarded(id);
    const today = dayKey(now);
    S.setPrayer(today, 'fajr', 'on');
    S.setPrayer(today, 'dhuhr', 'late');
    S.addCount(today, 't-istighfar', 33);
    S.readQuranPage(today);
    const screens = {
      today: draw(Today, { now, info }),
      adhkar: draw(AdhkarTab, { now }),
      session: draw(Session, { page: { name: 'session', setId: 'morning', prayer: null } }),
      afterPrayer: draw(Session, { page: { name: 'session', setId: 'afterPrayer', prayer: 'fajr' } }),
      counter: draw(CounterTab, { now }),
      insights: draw(InsightsTab, { now }),
      more: draw(MoreTab),
      settings: draw(SettingsPage, { info }),
      qibla: draw(QiblaPage),
      travel: draw(TravelPage),
      about: draw(AboutPage),
      sources: draw(SourcesPage),
      privacy: draw(PrivacyPage),
      support: draw(SupportPage),
      prayerSheet: draw(PrayerSheet, { sheet: { key: today, prayer: 'fajr' } }),
      quranSheet: draw(QuranSheet),
      timesSheet: draw(TimesSheet, { sheet: { key: today } }),
      phrases: draw(PhrasesSheet),
      resetCount: draw(ResetCountSheet, { sheet: { phraseKey: 't-istighfar' } }),
      aboutPhrase: draw(AboutPhraseSheet, { sheet: { phraseKey: 't-istighfar' } }),
      place: draw(PlaceSheet),
      quranTab: draw(QuranTab),
      mushaf: draw(MushafPage, { page: { name: 'mushaf', page: 604, focus: [113, 1] } }),
      mushafFirst: draw(MushafPage, { page: { name: 'mushaf', page: 1, focus: null } }),
      ayahSheet: draw(AyahSheet, { sheet: { s: 2, a: 255 } }),
      goPage: draw(GoPageSheet, { sheet: { page: 42 } }),
      insightsPage: draw(InsightsTab, { now, asPage: true }),
    };
    for (const [name, out] of Object.entries(screens)) {
      assert.ok(out.length > 200, `${name} is empty`);
      assert.ok(!KEY_LIKE.test(out), `${name} shows a raw text key: ${(out.match(KEY_LIKE) || [''])[0]}`);
      assert.ok(!out.includes('undefined') && !out.includes('NaN') && !out.includes('[object'), `${name} shows a broken value`);
    }
    assert.ok(screens.today.includes(id === 'ar' ? 'الدار البيضاء' : 'Casablanca'), 'the place is named in the language of the screen');
    assert.ok(screens.qibla.includes('94°'), 'Qibla from Casablanca');
    assert.ok(screens.about.includes('BrandHub.ma'));
  });

  test(`${id}: first start, travel mode on, and the whole app`, () => {
    S._reset('');
    setLang(id);
    assert.ok(draw(Onboarding, { info }).includes('Wirdi'));
    S.setSetting('lang', id);
    assert.ok(draw(Onboarding, { info }).length > 300);

    onboarded(id);
    S.applyPosition({ lat: 31.6295, lon: -7.9811 });
    const hinted = draw(Today, { now, info });
    assert.ok(hinted.includes('travel-hint'), 'far from home, travel mode is suggested');
    S.setTravel(true, dayKey(now));
    const on = draw(Today, { now, info });
    assert.ok(on.includes('travel-line') && !on.includes('travel-hint'));
    assert.ok(draw(TravelPage).includes('is-mine'), 'the Maliki card is marked as the person\'s school');

    const app = draw(App);
    assert.ok(app.includes('class="tabs five"'));
  });
}

test('the reader: names by language, a page from the text, and its states', () => {
  onboarded('en');
  assert.deepEqual(surahName(2), { name: 'Al-Baqara', meaning: 'The Cow', arabic: 'البَقَرَة' });
  setLang('fr');
  assert.equal(surahName(2).meaning, 'La vache');
  setLang('ar');
  assert.deepEqual(surahName(2), { name: 'البَقَرَة', meaning: '', arabic: 'البَقَرَة' });
  setLang('en');
  const last = draw(MushafPage, { page: { name: 'mushaf', page: 604, focus: [113, 1] } });
  assert.equal((last.match(/class="surah-head"/g) || []).length, 3, 'three surahs begin on the last page');
  assert.equal((last.match(/class="basmala"/g) || []).length, 3);
  assert.equal((last.match(/class="ayah-text/g) || []).length, 15);
  assert.ok(last.includes('is-focus'));
  assert.ok(last.includes('\u06DD\u0661'), 'ayah numbers in Arabic-Indic digits');
  assert.ok(last.includes('Layout test text'), 'the stand-in text is flagged on the page');
  assert.ok(last.includes('Page 604 of 604'));
  // Without a text the page says so instead of showing anything.
  _setQuranText(null);
  const waiting = draw(MushafPage, { page: { name: 'mushaf', page: 1, focus: null } });
  assert.ok(waiting.includes('Opening the mushaf') && !waiting.includes('ayah-text'));
  _setQuranText(parseTanzil(standInText()));
  assert.equal(quranText.standIn, true);
});

test('compass points', () => {
  assert.deepEqual([0, 44, 93.7, 180, 271, 359].map(compassPoint), ['n', 'ne', 'e', 's', 'w', 'n']);
});
