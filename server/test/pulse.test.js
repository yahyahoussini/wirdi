// The anonymous daily numbers: checked, added to totals, and tied to nobody.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, freshAddress, DAY_MS } from './helpers.js';

describe('pulse', () => {
  let s;
  before(async () => {
    s = await startApp();
  });
  after(() => s.close());

  const good = { day: '2026-12-20', lang: 'ar', platform: 'android', appVersion: '2.0.0', prayers: 5, pages: 2, adhkar: 3 };
  const send = (change = {}, options = {}) => s.call('POST', '/api/v1/pulse', { ip: freshAddress(), body: { ...good, ...change }, ...options });
  const totals = (day, lang, platform) => s.db.prepare('SELECT reports, prayers, pages, adhkar FROM pulse_totals WHERE day = ? AND lang = ? AND platform = ?').get(day, lang, platform);

  it('adds reports to the totals of their day, language and platform', async () => {
    assert.equal((await send()).status, 204);
    assert.equal((await send({ prayers: 3, pages: 0, adhkar: 12 })).status, 204);
    assert.equal((await send({ lang: 'fr', platform: 'ios', prayers: 1, pages: 60, adhkar: 0 })).status, 204);
    assert.deepEqual({ ...totals('2026-12-20', 'ar', 'android') }, { reports: 2, prayers: 8, pages: 2, adhkar: 15 });
    assert.deepEqual({ ...totals('2026-12-20', 'fr', 'ios') }, { reports: 1, prayers: 1, pages: 60, adhkar: 0 });
  });

  it('checks every field and its range', async () => {
    const before = s.db.prepare('SELECT COALESCE(SUM(reports), 0) AS n FROM pulse_totals').get().n;
    const bads = [
      { day: '20-12-2026' }, { day: '2026-02-31' }, { day: 20261220 }, { day: undefined },
      { lang: 'de' }, { lang: undefined }, { platform: 'windows' },
      { appVersion: '' }, { appVersion: 'x'.repeat(40) }, { appVersion: '<script>' }, { appVersion: 2 }, { appVersion: undefined },
      { prayers: 6 }, { prayers: -1 }, { prayers: 2.5 }, { prayers: '5' }, { prayers: undefined },
      { pages: 61 }, { pages: -1 }, { pages: null },
      { adhkar: 13 }, { adhkar: -1 }, { adhkar: NaN },
    ];
    for (const change of bads) {
      const res = await send(change);
      assert.equal(res.status, 400, `accepted ${JSON.stringify(change)}`);
      assert.equal(res.json.error, 'bad_request');
    }
    assert.equal(s.db.prepare('SELECT COALESCE(SUM(reports), 0) AS n FROM pulse_totals').get().n, before);
  });

  it('takes a day within 2 days of the server day and no other', async () => {
    assert.equal((await send({ day: '2026-12-18', lang: 'en', platform: 'web' })).status, 204);
    assert.equal((await send({ day: '2026-12-22', lang: 'en', platform: 'web' })).status, 204);
    assert.equal((await send({ day: '2026-12-17', lang: 'en', platform: 'web' })).status, 400);
    assert.equal((await send({ day: '2026-12-23', lang: 'en', platform: 'web' })).status, 400);
    assert.equal((await send({ day: '2025-12-20', lang: 'en', platform: 'web' })).status, 400);
  });

  it('takes one report per address for a day and platform (429 after that)', async () => {
    const ip = freshAddress();
    const day = { day: '2026-12-19', lang: 'en' };
    assert.equal((await send({ ...day, platform: 'ios' }, { ip })).status, 204);
    const again = await send({ ...day, platform: 'ios', prayers: 1 }, { ip });
    assert.equal(again.status, 429);
    assert.equal(again.json.error, 'rate_limited');
    assert.ok(Number(again.headers['retry-after']) > 0 && Number(again.headers['retry-after']) <= 86400);
    assert.equal((await send({ ...day, platform: 'android' }, { ip })).status, 204, 'another platform on the same address');
    assert.equal((await send({ day: '2026-12-20', lang: 'en', platform: 'ios' }, { ip })).status, 204, 'another day');
    assert.equal(totals('2026-12-19', 'en', 'ios').reports, 1);

    // Still refused the next day: the same day cannot be reported twice by waiting.
    s.clock.t += DAY_MS;
    assert.equal((await send({ ...day, platform: 'ios' }, { ip })).status, 429);
    s.clock.t -= DAY_MS;
  });

  it('reads no token and stores nothing about the caller', async () => {
    const res = await send({ day: '2026-12-21', lang: 'fr', platform: 'web' }, { token: 'x'.repeat(43) });
    assert.equal(res.status, 204);
    assert.equal(res.text, '');
    const columns = s.db.prepare('PRAGMA table_info(pulse_totals)').all().map((c) => c.name);
    assert.deepEqual(columns, ['day', 'lang', 'platform', 'reports', 'prayers', 'pages', 'adhkar']);
    // The totals are the only place a report goes: no other table grew.
    for (const table of ['accounts', 'sessions', 'backups', 'audit']) {
      assert.equal(s.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
    }
  });
});
