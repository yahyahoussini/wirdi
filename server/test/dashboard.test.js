// The dashboard's own code, run against the real admin API with a stand-in for the browser page.
// This cannot tell how a screen looks. It tells what a screen says, and that building it does not break.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, freshAddress, fillerQuranLines, fillerQuranFile, DAY_MS } from './helpers.js';
import { addAdmin } from '../src/admin.js';
import { fakePage } from './fake-page.js';

const ADMIN_EMAIL = 'boss@example.com';
const ADMIN_PASSWORD = 'a very long admin password';

describe('dashboard', () => {
  let s;
  let page;
  let sharer;
  let quiet;
  const calls = [];
  const text = () => page.root.textContent;
  const tags = (tag) => page.root.all((el) => el.tagName === tag);
  const classed = (name) => page.root.all((el) => el.className.split(' ').includes(name));
  /** Waits until the screen has what `ready` looks for: the dashboard fills it in after its calls come back. */
  async function shown(ready) {
    for (let i = 0; i < 400; i++) {
      if (ready()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.fail(`the screen never showed it. It says: ${text().slice(0, 300)}`);
  }
  const views = (id) => s.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'account.view' AND target_id = ?").get(id).n;

  before(async () => {
    // The real clock here: the dashboard counts its 60 days from the day of the computer it runs on.
    s = await startApp({ now: Date.now, allowSharing: true });
    await addAdmin(s.app.store, ADMIN_EMAIL, ADMIN_PASSWORD);
    const day = (n) => new Date(Date.now() + n * DAY_MS).toISOString().slice(0, 10);
    sharer = await s.signUp('sharer@example.com', { shareProgress: true, shareConsent: true });
    quiet = await s.signUp('quiet@example.com');
    const put = await s.call('PUT', '/api/v1/progress', { token: sharer.token, body: { streak: 12, days: [
      { day: day(-1), prayers: 5, onTime: 4, pages: 20, adhkar: 3, tasbih: 4321 },
      { day: day(-3), prayers: 2, onTime: 2, pages: 0, adhkar: 1, tasbih: 0 },
      { day: day(-5), prayers: 0, onTime: 0, pages: 7, adhkar: 0, tasbih: 33 },
    ] } });
    assert.equal(put.status, 204);

    const signedIn = await s.call('POST', '/admin/api/login', { host: 'admin', ip: freshAddress(), body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
    const cookie = String(signedIn.headers['set-cookie'][0]).split(';')[0];
    // The dashboard's calls go to the server of this test, with the admin's cookie, as a browser would send them.
    page = fakePage(async (url, { method, headers, body }) => {
      calls.push(`${method} ${url}`);
      const res = await s.call(method, url, { host: 'admin', cookie, raw: body, headers });
      return { status: res.status, ok: res.status >= 200 && res.status < 300, json: async () => JSON.parse(res.text) };
    });
    page.go(`#/accounts/${sharer.id}`);
    await import('../public-admin/app.js');
  });
  after(async () => {
    page.restore();
    await s.close();
  });

  it('shows what a person shares: the day they agreed, the streak, two bar charts and a table of 60 days', async () => {
    await shown(() => text().includes('Shared progress'));
    assert.ok(calls.includes(`GET /admin/api/accounts/${sharer.id}`));
    assert.equal(views(sharer.id), 1);
    const said = text();
    assert.match(said, /sharer@example\.com/);
    assert.match(said, /This person agreed to share their progress on \w{3}, \w{3} \d{1,2}, \d{4}\./);
    assert.match(said, /Their phone last sent numbers on /);
    assert.match(said, /Streak12days in a row/);
    assert.match(said, /Prayers, last 7 days7 of 356 on time/);
    assert.match(said, /Days sent, last 73 of 7/);
    assert.match(said, /Opening this page was written to the audit log/);
    assert.equal(said.includes('does not share'), false);
    assert.equal(page.document.title, 'Account · Wirdi admin', 'the title names no person');

    // Two charts, drawn as SVG inside the page: one bar for each day with a number above zero.
    const charts = tags('svg');
    assert.equal(charts.length, 2);
    assert.match(charts[0].attributes['aria-label'], /^Prayers per day, last 60 days\. Total 7 prayers/);
    assert.match(charts[1].attributes['aria-label'], /^Quran pages per day, last 60 days\. Total 27 pages/);
    assert.equal(charts[0].all((el) => el.className === 'bar').length, 2);
    assert.equal(charts[1].all((el) => el.className === 'bar').length, 2);
    // The prayers axis ends at five, the most a day can hold; the pages axis follows the numbers.
    const axisOf = (chart) => chart.all((el) => el.className === 'axis-text').map((el) => el.textContent).slice(0, -3);
    assert.deepEqual(axisOf(charts[0]), ['0', '1', '2', '3', '4', '5']);
    assert.deepEqual(axisOf(charts[1]), ['0', '5', '10', '15', '20']);

    // The table: 60 days, newest first, the days without a row said as such.
    const rows = classed('days')[0].all((el) => el.tagName === 'tr');
    assert.equal(rows.length, 61, 'a heading line and 60 days');
    assert.equal(rows[0].textContent, 'DayPrayersOn timePagesAdhkarCounter');
    const gaps = classed('gap');
    assert.equal(gaps.length, 57);
    for (const gap of gaps) assert.match(gap.textContent, /^\w{3}, \w{3} \d{1,2}nothing sent$/);
    const sent = rows.slice(1).filter((row) => !gaps.includes(row)).map((row) => row.textContent.replace(/^\w{3}, \w{3} \d{1,2}/, ''));
    assert.deepEqual(sent, ['542034,321', '22010', '007033']);
  });

  it('says in plain words when a person does not share, and shows no number, chart or table', async () => {
    page.go(`#/accounts/${quiet.id}`);
    await shown(() => text().includes('quiet@example.com') && !text().includes('Loading'));
    const said = text();
    assert.match(said, /This person does not share their progress/);
    assert.match(said, /the server holds no prayer, page or adhkar numbers for this account/);
    assert.equal(/Streak|last 7 days|agreed to share/.test(said), false);
    assert.equal(tags('svg').length, 0);
    assert.equal(classed('days').length, 0);
    assert.equal(views(quiet.id), 1);
  });

  it('lists who shares with the streak and the last 7 days, and opens an account from its email', async () => {
    page.go('#/accounts');
    await shown(() => text().includes('quiet@example.com') && text().includes('Page 1 of 1'));
    const rows = tags('tbody')[0].all((el) => el.tagName === 'tr');
    const of = (email) => rows.find((row) => row.textContent.includes(email));
    assert.match(of(sharer.email).textContent, /sharesstreak 127 days: 7\/35 prayers · 27 pages · 4 adhkar/);
    assert.match(of(quiet.email).textContent, /^quiet@example\.com.*androidnonoactive/, 'no backup, not sharing, active');
    assert.equal(of(quiet.email).textContent.includes('streak'), false);
    const link = of(sharer.email).all((el) => el.tagName === 'a')[0];
    assert.equal(link.href, `#/accounts/${sharer.id}`);
    assert.equal(link.textContent, sharer.email);
    // Looking at the list opened nobody's page.
    assert.equal(views(sharer.id), 1);
  });

  it('still draws the overview, which now says what is held for a person who shares', async () => {
    page.go('#/overview');
    await shown(() => text().includes('Adhkar sets per day'));
    assert.match(text(), /cannot show what a person prays or reads/);
    assert.match(text(), /A person who switched sharing on, with a separate yes, sends one line a day/);
    assert.equal(tags('svg').length, 5);
    assert.equal(classed('table-view').length, 5, 'each overview chart keeps its own table');
    assert.equal(page.document.title, 'Overview · Wirdi admin');
  });

  it('says so when the account is not there', async () => {
    page.go('#/accounts/ffffffffffffffffffffffff');
    await shown(() => text().includes('There is no such account.'));
    assert.match(text(), /All accounts/);
  });

  // ---- the Content page ----
  // A press and a filled-in form, as a person would do them: the stand-in page keeps each element's listeners.
  const fire = async (el, type, event = {}) => {
    for (const fn of el.listeners[type] || []) await fn({ target: el, preventDefault() {}, ...event });
  };
  const press = (el) => fire(el, 'click');
  const withId = (id, within = page.root) => within.all((el) => el.attributes.id === id)[0];
  const buttons = (label, within = page.root) => within.all((el) => el.tagName === 'button' && el.textContent === label);
  const dialogs = () => page.document.body.all((el) => el.tagName === 'dialog');
  const confirm = (dialog) => fire(dialog.querySelector('form'), 'submit');
  const quranCard = () => classed('content-card')[0];
  const factRows = () => (tags('tbody')[0] ? tags('tbody')[0].all((el) => el.tagName === 'tr') : []);
  const appSees = async () => (await s.call('GET', '/api/v1/content/facts')).json.facts;
  const good = fillerQuranFile();
  // A made-up sentence, as an owner might type one. It is no religious text.
  const ARABIC = 'نص تجريبي للاختبار';

  it('has a Content page: nothing stored yet, the two plain lines, and a form whose Arabic box is right-to-left', async () => {
    page.go('#/content');
    await shown(() => text().includes('No Quran text is stored yet') && text().includes('No fact yet.'));
    const said = text();
    assert.equal(page.document.title, 'Content · Wirdi admin');
    assert.deepEqual(tags('nav')[0].all((el) => el.tagName === 'a').map((a) => [a.textContent, a.href, a.attributes['aria-current']]), [
      ['Overview', '#/overview', undefined], ['Accounts', '#/accounts', undefined], ['Content', '#/content', 'page'], ['Audit log', '#/audit', undefined]]);
    assert.ok(said.includes('Upload the file from the Tanzil Project unchanged. Its terms allow exact copies only and ask for a credit, which the app shows.'));
    assert.ok(said.includes('Each fact needs its source. Have someone qualified check a religious text before you publish it.'));
    assert.ok(said.includes('0 facts: 0 published, 0 drafts. The app shows one published fact a day.'));
    assert.ok(calls.includes('GET /admin/api/content') && calls.includes('GET /admin/api/content/facts?status=&page=1'));

    // The Quran card: a file chooser and an Upload button; nothing to delete yet.
    assert.equal(withId('quran-file').tagName, 'input');
    assert.equal(withId('quran-file').attributes.type, 'file');
    assert.equal(buttons('Upload', quranCard()).length, 1);
    assert.equal(buttons('Delete', quranCard()).length, 0);
    assert.equal(tags('pre').length, 0);

    // The form: three boxes for the text, Arabic written from the right, a source that is needed, a status.
    const boxes = tags('textarea');
    assert.deepEqual(boxes.map((box) => [box.attributes.id, box.attributes.lang, box.attributes.dir]), [['fact-ar', 'ar', 'rtl'], ['fact-fr', 'fr', 'ltr'], ['fact-en', 'en', 'ltr']]);
    const labels = tags('label').map((label) => label.textContent);
    for (const label of ['Arabic', 'French', 'English', 'Source (needed): where this comes from', 'Status']) assert.ok(labels.includes(label), label);
    assert.equal(withId('fact-source').attributes.required, '');
    assert.deepEqual(withId('fact-status').all((el) => el.tagName === 'option').map((o) => [o.value, o.textContent]), [['draft', 'Draft'], ['published', 'Published']]);
    assert.equal(withId('fact-status').value, 'draft', 'a new fact starts as a draft');
    assert.equal(tags('form')[0].querySelector('h2').textContent, 'Add a fact');
  });

  it('shows the server\'s own sentence when the file is refused, and stores nothing', async () => {
    await press(buttons('Upload', quranCard())[0]);
    assert.match(quranCard().textContent, /Choose the file first\./);
    assert.equal(calls.some((call) => call.startsWith('PUT ')), false, 'nothing is sent without a file');

    // A file with one ayah line missing.
    const parts = fillerQuranLines();
    parts.ayahs.splice(100, 1);
    withId('quran-file').files = [fillerQuranFile(parts)];
    await press(buttons('Upload', quranCard())[0]);
    await shown(() => text().includes('Line 101 should be sura 2, aya 94'));
    const problem = quranCard().all((el) => el.attributes.role === 'alert')[0];
    assert.equal(problem.hidden, false);
    assert.equal(problem.textContent, 'Line 101 should be sura 2, aya 94, but it starts with "2|95|". An ayah is missing, doubled or out of order.');
    assert.ok(calls.includes('PUT /admin/api/content/quran'));
    assert.ok(text().includes('No Quran text is stored yet'));
    assert.equal(buttons('Upload', quranCard())[0].disabled, false, 'another file can be tried');
    assert.equal((await s.call('GET', '/api/v1/content')).json.quran, null);
  });

  it('uploads the file as it is and shows what is stored: the day, the size, 6,236 ayahs and the file\'s own notice as text', async () => {
    withId('quran-file').files = [good];
    await press(buttons('Upload', quranCard())[0]);
    await shown(() => text().includes('Stored since'));
    const said = quranCard().textContent;
    assert.match(said, /The file was checked and stored\./);
    assert.match(said, /Stored since\w{3}, \w{3} \d{1,2}, \d{4}/);
    assert.match(said, /Size206 KB/);
    assert.match(said, /Ayahs6,236/);
    assert.match(said, /Version1/);
    assert.match(said, /SHA-256 of the file[0-9a-f]{64}/);
    assert.equal(said.includes('No Quran text is stored yet'), false);
    // The notice: the file's own "#" lines, one text in one <pre>, nothing built from it.
    const notice = tags('pre');
    assert.equal(notice.length, 1);
    assert.equal(notice[0].textContent, fillerQuranLines().notice.join('\n'));
    assert.equal(notice[0].all(() => true).length, 0, 'the notice is text, with no element inside');
    assert.match(notice[0].textContent, /NOT THE QURAN TEXT/);
    assert.equal(buttons('Upload and replace', quranCard()).length, 1);
    // What the server holds is byte for byte what the dashboard was handed.
    const stored = await s.call('GET', '/api/v1/content/quran');
    assert.equal(stored.bytes.equals(good), true);
  });

  it('deletes the Quran text only after the word "delete" was typed', async () => {
    await press(buttons('Delete', quranCard())[0]);
    assert.equal(dialogs().length, 1);
    let box = dialogs()[0];
    assert.match(box.textContent, /^Delete the Quran text\?/);
    assert.match(box.textContent, /Type the word delete to confirm/);
    // Cancel closes it and changes nothing.
    await press(buttons('Cancel', box)[0]);
    assert.equal(dialogs().length, 0);
    assert.notEqual((await s.call('GET', '/api/v1/content')).json.quran, null);

    await press(buttons('Delete', quranCard())[0]);
    box = dialogs()[0];
    const yes = buttons('Delete', box)[0];
    const typed = box.querySelector('input');
    assert.equal(yes.disabled, true, 'the button waits for the typed word');
    for (const [value, open] of [['del', false], ['delete it', false], ['delete', true]]) {
      typed.value = value;
      await fire(typed, 'input');
      assert.equal(yes.disabled, !open, value);
    }
    await confirm(box);
    await shown(() => text().includes('No Quran text is stored yet'));
    assert.equal(dialogs().length, 0);
    assert.match(quranCard().textContent, /The Quran text was deleted\./);
    assert.ok(calls.includes('DELETE /admin/api/content/quran'));
    assert.equal((await s.call('GET', '/api/v1/content')).json.quran, null);
    assert.equal((await s.call('GET', '/api/v1/content/quran')).status, 404);
  });

  it('adds a fact from the form, and shows a text with HTML in it as text', async () => {
    const form = tags('form')[0];
    // Without a source the server refuses it, and its sentence is shown next to the form.
    withId('fact-en').value = 'A fact without a source.';
    await fire(form, 'submit');
    await shown(() => text().includes('source must be 3 to 300 characters.'));
    assert.equal(factRows().length, 0);
    assert.equal(withId('fact-en').value, 'A fact without a source.', 'what was typed is kept');

    withId('fact-ar').value = ARABIC;
    withId('fact-en').value = '<b>Bold</b> <img src=x onerror=alert(1)> stays text';
    withId('fact-source').value = 'A book, page 12';
    await fire(form, 'submit');
    await shown(() => text().includes('Saved as a draft. The app does not show it.'));
    assert.ok(calls.includes('POST /admin/api/content/facts'));
    assert.ok(text().includes('1 fact: 0 published, 1 draft.'));
    assert.equal(dialogs().length, 0, 'a draft needs no confirmation');

    // The list: status, a short preview, the languages it has, the source, the day.
    const rows = factRows();
    assert.equal(rows.length, 1);
    assert.match(rows[0].textContent, /^draft<b>Bold<\/b> <img src=x onerror=alert\(1\)> stays textArabic · EnglishA book, page 12\w{3} \d{1,2}ChangePublishDelete$/);
    assert.deepEqual(tags('thead')[0].all((el) => el.tagName === 'th').map((th) => th.textContent), ['Status', 'Fact', 'Source', 'Changed', '']);
    // No element was made from the text: no <b>, no <img>, no <script> anywhere on the page.
    assert.equal(page.root.all((el) => ['b', 'img', 'script'].includes(el.tagName)).length, 0);
    // The form is empty again, ready for the next fact.
    assert.deepEqual(tags('textarea').map((box) => box.value), ['', '', '']);
    assert.equal(withId('fact-source').value, '');
    // A draft is not for the app.
    assert.deepEqual(await appSees(), []);
  });

  it('publishes, unpublishes and deletes a fact, each only after a confirmation', async () => {
    // Publish: asked first, with the reminder to have it checked.
    await press(buttons('Publish', factRows()[0])[0]);
    assert.equal(dialogs().length, 1);
    assert.match(dialogs()[0].textContent, /^Publish this fact\?The app will show it to everyone, with its source \(A book, page 12\)\. Have someone qualified check a religious text before you publish it\./);
    assert.deepEqual(await appSees(), [], 'nothing happens before the yes');
    await confirm(dialogs()[0]);
    await shown(() => factRows()[0] && factRows()[0].textContent.startsWith('published'));
    assert.equal(dialogs().length, 0);
    assert.ok(text().includes('1 fact: 1 published, 0 drafts.'));
    const seen = await appSees();
    assert.equal(seen.length, 1);
    assert.deepEqual([seen[0].ar, seen[0].source], [ARABIC, 'A book, page 12']);
    assert.equal(buttons('Publish', factRows()[0]).length, 0);

    // Unpublish: asked first; a "no" leaves it published.
    await press(buttons('Unpublish', factRows()[0])[0]);
    assert.match(dialogs()[0].textContent, /^Unpublish this fact\?/);
    await press(buttons('Cancel', dialogs()[0])[0]);
    assert.equal((await appSees()).length, 1);
    await press(buttons('Unpublish', factRows()[0])[0]);
    await confirm(dialogs()[0]);
    await shown(() => factRows()[0].textContent.startsWith('draft'));
    assert.deepEqual(await appSees(), []);

    // Change: the fact goes into the form; saving it as published asks first, like the list does.
    await press(buttons('Change', factRows()[0])[0]);
    const form = tags('form')[0];
    assert.equal(form.querySelector('h2').textContent, `Change fact ${seen[0].id}`);
    assert.equal(buttons('Save the changes', form).length, 1);
    assert.equal(buttons('Cancel', form)[0].hidden, false);
    assert.deepEqual([withId('fact-ar').value, withId('fact-source').value, withId('fact-status').value], [ARABIC, 'A book, page 12', 'draft']);
    withId('fact-fr').value = 'Une phrase d’essai.';
    withId('fact-status').value = 'published';
    await fire(form, 'submit');
    assert.equal(dialogs().length, 1);
    assert.match(dialogs()[0].textContent, /^Publish this fact\?/);
    assert.equal((await appSees()).length, 0);
    await confirm(dialogs()[0]);
    await shown(() => text().includes('Saved. The app shows this fact.'));
    assert.ok(calls.includes(`PATCH /admin/api/content/facts/${seen[0].id}`));
    assert.equal((await appSees())[0].fr, 'Une phrase d’essai.');
    assert.match(factRows()[0].textContent, /Arabic · French · English/);
    assert.equal(form.querySelector('h2').textContent, 'Add a fact');

    // Delete: asked first.
    await press(buttons('Delete', factRows()[0])[0]);
    assert.match(dialogs()[0].textContent, /^Delete this fact\?Fact \d+ \(“<b>Bold<\/b>.*”\) is erased from the server for good\. The app stops showing it\./);
    assert.equal((await appSees()).length, 1);
    await confirm(dialogs()[0]);
    await shown(() => text().includes('No fact yet.'));
    assert.ok(calls.includes(`DELETE /admin/api/content/facts/${seen[0].id}`));
    assert.deepEqual(await appSees(), []);
    assert.ok(text().includes('0 facts: 0 published, 0 drafts.'));
  });

  it('goes back a page when the last fact of the last page is deleted', async () => {
    const insert = s.db.prepare("INSERT INTO facts (status, ar, fr, en, source, created_day, updated_day) VALUES ('draft', '', '', ?, 'Made for the paging test', '2026-12-01', '2026-12-01')");
    for (let i = 1; i <= 51; i++) insert.run(`Paging fact ${i}`);
    page.go('#/content');
    await shown(() => text().includes('Page 1 of 2 · 51 facts'));
    assert.equal(factRows().length, 50);
    await press(buttons('Next')[0]);
    await shown(() => text().includes('Page 2 of 2 · 51 facts'));
    assert.equal(factRows().length, 1);
    assert.match(factRows()[0].textContent, /^draftPaging fact 1English/, 'the oldest fact is the last one');
    await press(buttons('Delete', factRows()[0])[0]);
    await confirm(dialogs()[0]);
    await shown(() => text().includes('Page 1 of 1 · 50 facts'));
    assert.equal(factRows().length, 50);
    assert.equal(text().includes('No fact yet.'), false);
  });

  it('names the content changes in the audit log, by the number of the fact and never its text', async () => {
    page.go('#/audit');
    await shown(() => text().includes('Deleted a fact'));
    const said = text();
    for (const words of ['Uploaded the Quran text', 'Deleted the Quran text', 'Added a fact', 'Changed a fact', 'Deleted a fact', 'fact 1', 'Account or fact']) assert.ok(said.includes(words), words);
    assert.equal(/Bold|stays text|A book|essai/.test(said) || said.includes(ARABIC), false);
  });

  it('does not say that sharing is switched off on a server that takes shared progress', async () => {
    page.go('#/overview');
    await shown(() => text().includes('Adhkar sets per day'));
    assert.equal(/switched off/.test(text()), false);
  });
});

describe('dashboard on a server that takes no shared progress (the default)', () => {
  let s;
  let page;
  const text = () => page.root.textContent;

  before(async () => {
    s = await startApp({ now: Date.now });
    await addAdmin(s.app.store, ADMIN_EMAIL, ADMIN_PASSWORD);
    const signedIn = await s.call('POST', '/admin/api/login', { host: 'admin', ip: freshAddress(), body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
    const cookie = String(signedIn.headers['set-cookie'][0]).split(';')[0];
    page = fakePage(async (url, { method, headers, body }) => {
      const res = await s.call(method, url, { host: 'admin', cookie, raw: body, headers });
      return { status: res.status, ok: res.status >= 200 && res.status < 300, json: async () => JSON.parse(res.text) };
    });
    page.go('#/overview');
    // The dashboard's script again, as a page of its own: the one above belongs to the other server.
    await import('../public-admin/app.js?sharing-off');
  });
  after(async () => {
    page.restore();
    await s.close();
  });

  it('says on the overview that sharing is switched off', async () => {
    for (let i = 0; i < 400 && !text().includes('Adhkar sets per day'); i++) await new Promise((resolve) => setTimeout(resolve, 5));
    const said = text();
    assert.match(said, /Sharing is switched off on this server\. No phone can switch it on and no new progress is taken \(the setting ALLOW_SHARING is 0\)\./);
    assert.match(said, /What a person shared before stays until they erase it, which they can still do at any time\./);
    // The rest of the overview is as usual.
    assert.match(said, /cannot show what a person prays or reads/);
    assert.equal(page.root.all((el) => el.tagName === 'svg').length, 5);
    assert.equal(page.document.title, 'Overview · Wirdi admin');
  });
});
