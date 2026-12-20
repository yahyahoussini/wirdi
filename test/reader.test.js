// The reader appears without a new install: the Quran tab, the mushaf link on Today and the
// Insights row on More all follow one question, hasQuran(): does the build have the text, or is a
// checked text kept on the phone? (test/remote.test.js checks how a text gets there.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import * as S from '../src/state.js';
import { setLang, LANGS, t } from '../src/i18n/index.js';
import { nav } from '../src/ui/nav.js';
import { App } from '../src/ui/app.js';
import { QuranSheet } from '../src/ui/today.js';
import { MoreTab, SourcesPage } from '../src/ui/more.js';
import { MushafPage } from '../src/ui/quran.js';
import { BUILD } from '../src/build-info.js';
import { content } from '../src/content/remote.js';
import { hasQuran, quranText, _setQuranText } from '../src/quran-text.js';
import { parseTanzil } from '../src/lib/quran.js';
import { standInText } from '../tools/standin-quran.mjs';

const draw = (Comp, props = {}) => renderToString(h(Comp, props));
const KEPT = { version: 1, sha256: 'ab'.repeat(32), size: 1000 };

function ready(lang) {
  S._reset('');
  S.setSetting('lang', lang);
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
  S.finishOnboarding();
  setLang(lang);
  nav.tab = 'today';
  nav.page = null;
  nav.sheet = null;
}

/** The build has the text file or not; the phone keeps a text from the server or not. */
function situation({ build, kept }) {
  BUILD.hasQuran = build;
  content._set({ quran: kept ? KEPT : null });
  _setQuranText(null);
}

test.afterEach(() => {
  BUILD.hasQuran = true;
  BUILD.hasNetwork = true;
  content._set({ quran: null });
});

test('hasQuran is true when the build has the text or a checked text is kept on the phone', () => {
  situation({ build: false, kept: false });
  assert.equal(hasQuran(), false);
  situation({ build: true, kept: false });
  assert.equal(hasQuran(), true);
  situation({ build: false, kept: true });
  assert.equal(hasQuran(), true);
  situation({ build: true, kept: true });
  assert.equal(hasQuran(), true);
});

for (const { id } of LANGS) {
  test(`${id}: without a text there is no Quran tab; with one the tab, the mushaf link and the Insights row are there`, () => {
    ready(id);
    const tab = (label) => `<span>${t(label)}</span></button>`;
    const openAt = t('mushaf.openAt', { page: 1 });

    situation({ build: false, kept: false });
    let app = draw(App);
    assert.ok(!app.includes(tab('tab.quran')) && app.includes(tab('tab.insights')), 'Insights has the tab while the Quran is not there');
    assert.equal((app.split('<nav class="tabs five"')[1].match(/<button/g) || []).length, 5, 'five tabs either way');
    let more = draw(MoreTab);
    assert.ok(!more.includes(t('more.insightsDetail')), 'no Insights row: it is a tab');
    assert.ok(more.includes(t('more.quranComing')) && more.includes(t('more.coming')));
    assert.ok(!draw(QuranSheet).includes(openAt));
    // The tab cannot be opened by its name either.
    nav.tab = 'quran';
    assert.ok(!draw(App).includes(t('mushaf.lead')));
    assert.ok(draw(MushafPage, { page: { name: 'mushaf', page: 1, focus: null } }).includes(t('mushaf.missing')));
    nav.tab = 'today';
    // A preview build cannot take the text from the server, so it does not promise it.
    BUILD.hasNetwork = false;
    assert.ok(!draw(MoreTab).includes(t('more.quranComing')));
    BUILD.hasNetwork = true;

    for (const have of [{ build: false, kept: true }, { build: true, kept: false }]) {
      situation(have);
      app = draw(App);
      assert.ok(app.includes(tab('tab.quran')) && !app.includes(tab('tab.insights')), JSON.stringify(have));
      assert.equal((app.split('<nav class="tabs five"')[1].match(/<button/g) || []).length, 5);
      more = draw(MoreTab);
      assert.ok(more.includes(t('more.insightsDetail')) && !more.includes(t('more.quranComing')));
      assert.ok(draw(QuranSheet).includes(openAt));
      nav.tab = 'quran';
      assert.ok(draw(App).includes(t('mushaf.lead')));
      nav.tab = 'today';
    }
  });

  test(`${id}: the Sources page credits the Tanzil Project and shows the file's own notice when a text is present`, () => {
    ready(id);
    situation({ build: false, kept: false });
    const without = draw(SourcesPage);
    for (const key of ['sources.quran.title', 'sources.quran.text', 'sources.quran.notYet', 'sources.facts.title', 'sources.facts.text']) assert.ok(without.includes(t(key)), key);
    assert.ok(without.includes('tanzil.net') && without.includes('href="https://tanzil.net"'), 'with a link to the publisher');
    assert.ok(!without.includes('quran-notice') && !without.includes(t('sources.quran.noticeLead')));

    situation({ build: true, kept: false });
    _setQuranText(parseTanzil(standInText()));
    const withText = draw(SourcesPage);
    assert.ok(withText.includes(t('sources.quran.text')) && !withText.includes(t('sources.quran.notYet')));
    assert.ok(withText.includes(t('sources.quran.noticeLead')));
    assert.ok(withText.includes(`<pre class="quran-notice" lang="en" dir="ltr">${quranText.notice}</pre>`), 'the notice as it is in the file');
    assert.ok(withText.includes(t('mushaf.standIn')), 'a stand-in text is flagged here too');
    assert.ok(!/undefined|NaN|\[object/.test(withText));
  });
}

test('the Sources page says in English what the brief asks: from the Tanzil Project, shown unchanged', () => {
  setLang('en');
  assert.match(t('sources.quran.text'), /Tanzil Project \(tanzil\.net\)/);
  assert.match(t('sources.quran.text'), /exactly as published, with nothing changed/);
  assert.match(t('sources.fonts.text'), /Amiri Quran/);
});
