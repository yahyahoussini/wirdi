// The anonymous daily numbers a phone may send when its owner opted in. No token is read here and
// nothing about the caller is stored: the numbers are added to that day's totals and that is all.
import { HttpError, bad } from './http.js';
import * as v from './validate.js';
import { dayToMs, daysBetween } from './days.js';

// A phone's day can be a little ahead of or behind the server's, and a report can come late.
export const PULSE_DAY_SLACK = 2;
const DAY_MS = 86400000;

async function pulse(ctx) {
  const body = await ctx.json();
  const day = v.day(body.day, 'day');
  const lang = v.oneOf(body.lang, v.LANGS, 'lang');
  const platform = v.oneOf(body.platform, v.PLATFORMS, 'platform');
  // Checked so that junk is refused, but not kept: the totals have no place for it.
  if (typeof body.appVersion !== 'string' || !/^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/.test(body.appVersion)) {
    throw bad('appVersion must be a short version text.');
  }
  const prayers = v.whole(body.prayers, 0, 5, 'prayers');
  const pages = v.whole(body.pages, 0, 60, 'pages');
  const adhkar = v.whole(body.adhkar, 0, 12, 'adhkar');
  const today = ctx.today();
  if (Math.abs(daysBetween(today, day)) > PULSE_DAY_SLACK) throw bad('day is too far from today.');

  // One report per address for each day and platform. The count lives in memory until that day can no
  // longer be reported, so the same day cannot be sent twice.
  const now = ctx.now();
  const open = dayToMs(day) + (PULSE_DAY_SLACK + 1) * DAY_MS - now;
  if (ctx.limiter.hit('pulse', `${ctx.address()}|${day}|${platform}`, 1, open)) {
    const untilTomorrow = Math.ceil((dayToMs(today) + DAY_MS - now) / 1000);
    throw new HttpError(429, 'rate_limited', 'This day was already reported.', { headers: { 'Retry-After': String(Math.max(1, untilTomorrow)) } });
  }
  ctx.q.pulseAdd.run({ day, lang, platform, prayers, pages, adhkar });
  return { status: 204 };
}

export const pulseRoutes = [['POST', '/api/v1/pulse', pulse]];
