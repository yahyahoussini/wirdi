// The dashboard's own code, run against the real admin API with a stand-in for the browser page.
// This cannot tell how a screen looks. It tells what a screen says, and that building it does not break.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, freshAddress, DAY_MS } from './helpers.js';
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
    s = await startApp({ now: Date.now });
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
});
