// What can be read inside a reminder itself: the adhkar of a set, the day's Quran page, and the
// buttons that log them from there. Texts here are the app's own adhkar and the stand-in Quran text.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/state.js';
import { plan } from '../src/schedule.js';
import { setLang } from '../src/i18n/index.js';
import { fit, adhkarText, pageText, MAX_READABLE, nextPage } from '../src/lib/readable.js';
import { itemsOf } from '../src/content/index.js';
import { parseTanzil, PAGES } from '../src/lib/quran.js';
import { _setQuranText } from '../src/quran-text.js';
import { toReminders } from '../src/shell/capacitor.js';
import { dayKey } from '../src/lib/dates.js';
import { standInText } from '../tools/standin-quran.mjs';

const times = (n) => `${n} times`;
const more = (n) => `And ${n} more in the app.`;
const read = parseTanzil(standInText());

function ready() {
  S._reset('');
  S.setCity({ name: 'Casablanca', country: 'MA', lat: 33.5731, lon: -7.5898 });
  S.finishOnboarding();
  setLang('en');
}

test('fit keeps whole pieces and says how many are left', () => {
  const r = fit(['aaaa', 'bbbb', 'cccc'], (n) => `+${n}`, 13, '\n');
  assert.equal(r.text, 'aaaa\nbbbb\n+1');
  assert.equal(r.shown, 2);
  assert.equal(fit(['aa', 'bb'], (n) => `+${n}`, 100).text, 'aa\n\nbb');
});

test('an adhkar set reads in full in the reminder, each dhikr whole, with its count', () => {
  for (const [id, mode] of [['morning', 'short'], ['evening', 'short'], ['sleep', 'full'], ['morning', 'full'], ['evening', 'full']]) {
    const items = itemsOf(id, mode);
    const r = adhkarText(id, mode, times, more);
    assert.ok(r.text.length <= MAX_READABLE, `${id}/${mode} fits (${r.text.length})`);
    assert.ok(r.text.startsWith(items[0].ar), `${id}/${mode} starts with its first dhikr`);
    for (const it of items.slice(0, r.shown)) assert.ok(r.text.includes(it.ar), `${it.id} is whole`);
    if (r.shown < items.length) assert.ok(r.text.endsWith(more(items.length - r.shown)));
    const counted = items.slice(0, r.shown).find((it) => (it.count || 1) > 1);
    if (counted) assert.ok(r.text.includes(`(${counted.count} times)`));
  }
  // The short sets fit whole.
  assert.equal(adhkarText('morning', 'short', times, more).shown, itemsOf('morning', 'short').length);
  assert.equal(adhkarText('evening', 'short', times, more).shown, itemsOf('evening', 'short').length);
});

test('every mushaf page reads in the reminder, cut only at a whole ayah', () => {
  let longest = 0;
  for (let p = 1; p <= PAGES; p++) {
    const r = pageText(p, read.ayahs, (n) => `${n} more ayahs`);
    longest = Math.max(longest, r.text.length);
    assert.ok(r.text.length <= MAX_READABLE, `page ${p} fits`);
    assert.ok(/\u06DD[\u0660-\u0669]+/.test(r.text), `page ${p} has ayah numbers`);
  }
  const first = pageText(1, read.ayahs, (n) => `${n} more`).text;
  assert.ok(first.startsWith('سورة'), 'page 1 opens with the surah title');
  assert.ok(first.includes(`${read.ayahs[1]}`) || first.includes(read.ayahs[2]), 'the ayah text is there unchanged');
  assert.equal(nextPage(604), 1);
  assert.equal(nextPage(5), 6);
  assert.ok(longest > 200);
});

test('the plan carries the adhkar, the page and the buttons that log them', () => {
  ready();
  _setQuranText(read);
  const now = new Date(2026, 11, 21, 4, 0, 0);
  const items = plan(now, { days: 4 }).items;
  const morning = items.filter((i) => i.id === 'a:morning');
  assert.equal(morning.length, 4);
  assert.ok(morning[0].big.length > 100 && morning[0].big.length <= MAX_READABLE);
  assert.deepEqual({ ...morning[0].act, label: '' }, { label: '', type: 'set', key: 'morning', date: '2026-12-21' });
  assert.ok(items.find((i) => i.id === 'a:evening').big);
  assert.ok(items.find((i) => i.id === 'a:sleep').big);

  const pages = items.filter((i) => i.id === 'q:page');
  assert.equal(pages.length, 4);
  assert.deepEqual(pages.map((i) => i.act.page), [1, 2, 3, 4], 'one page further each day, as for someone who keeps up');
  assert.match(pages[0].title, /^Quran page 1 · /);
  assert.equal(pages[0].big, pageText(1, read.ayahs, (n) => `The page goes on: ${n} more ayahs in the app.`).text);
  assert.equal(pages[0].route, 'quran');

  // Read today: tomorrow's reminder starts at the page that is now next.
  S.readQuranPage(dayKey(now));
  const after = plan(now, { days: 3 }).items.filter((i) => i.id === 'q:page');
  assert.equal(after[0].act.page, 2);
  _setQuranText(null);
});

test('without the text, the Quran reminder stays a plain reminder', () => {
  ready();
  _setQuranText(null);
  const q = plan(new Date(2026, 11, 21, 4, 0, 0), { days: 2 }).items.find((i) => i.id === 'q:page');
  assert.equal(q.big, undefined);
  assert.equal(q.act.page, undefined);
  assert.match(q.body, /Read one page today/);
});

test('the buttons in a reminder log what was read, once', () => {
  ready();
  const today = dayKey();
  S.applyPending(JSON.stringify({ type: 'set', key: 'evening', date: today }));
  assert.ok(S.day(today).a.evening.done > 0);
  const first = S.day(today).a.evening.done;
  S.applyPending(JSON.stringify({ type: 'set', key: 'evening', date: today }));
  assert.equal(S.day(today).a.evening.done, first, 'a second press changes nothing');
  S.applyPending(JSON.stringify({ type: 'set', key: 'nope', date: today }));
  assert.equal(S.day(today).a.nope, undefined);

  // The page that the reminder showed is the page counted as read.
  S.setQuranPage(10);
  S.applyPending(JSON.stringify({ type: 'quran', key: 'page', date: today, page: 12 }));
  assert.deepEqual(S.day(today).q, [12]);
  assert.equal(S.getState().quran.page, 13);
});

test('a changed long text gives the reminder a new fingerprint, so the phone gets the new one', () => {
  const base = { t: 1, id: 'q:page', ch: 'wird', title: 'T', body: 'B' };
  const [a] = toReminders({ items: [{ ...base, big: 'page one' }] });
  const [b] = toReminders({ items: [{ ...base, big: 'page two' }] });
  const [c] = toReminders({ items: [{ ...base, big: 'page one' }] });
  assert.notEqual(a.sig, b.sig);
  assert.equal(a.sig, c.sig);
});
