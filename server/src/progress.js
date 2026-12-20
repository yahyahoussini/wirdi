// Shared progress: a few numbers a day that a person may choose to share with the Wirdi team.
// It shows a person's religious practice, so it is kept only for an account that switched sharing on
// with its own yes, it holds numbers and no detail (not which prayer, not which page, no hour), and
// it is erased in the same step in which the person stops sharing or erases the account.
import { HttpError, bad } from './http.js';
import * as v from './validate.js';
import { requireSession } from './auth.js';
import { addDays } from './days.js';

// A phone sends the days that changed; two months at once covers a first sync after switching on.
export const PROGRESS_MAX_DAYS = 62;
// Rows older than this are refused and dropped. A little over a year is enough to show a streak.
export const PROGRESS_KEEP_DAYS = 400;
export const STREAK_MAX = 100000;

const sharingOff = () => new HttpError(403, 'sharing_off', 'This account does not share its progress.');
// The owner's switch (ALLOW_SHARING). While it is off nobody can start to share and nothing new is taken.
export const sharingClosed = () => new HttpError(403, 'sharing_closed', 'Sharing progress is switched off on this server.');

/** One day of a report: checked field by field. `name` says where it sits, for the message. */
function dayLine(item, name, oldest, newest) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw bad(`${name} must be an object.`);
  const day = v.day(item.day, `${name}.day`);
  // A phone's day can be a little ahead of the server's; nothing later than tomorrow is a real day yet.
  if (day > newest) throw bad(`${name}.day is after tomorrow.`);
  if (day < oldest) throw bad(`${name}.day is older than ${PROGRESS_KEEP_DAYS} days.`);
  const prayers = v.whole(item.prayers, 0, 5, `${name}.prayers`);
  const onTime = v.whole(item.onTime, 0, 5, `${name}.onTime`);
  if (onTime > prayers) throw bad(`${name}.onTime cannot be more than ${name}.prayers.`);
  return {
    day,
    prayers,
    onTime,
    pages: v.whole(item.pages, 0, 60, `${name}.pages`),
    adhkar: v.whole(item.adhkar, 0, 12, `${name}.adhkar`),
    tasbih: v.whole(item.tasbih, 0, 100000, `${name}.tasbih`),
  };
}

/**
 * Takes the streak and the days a phone sends. Each day sent replaces the stored row of that day;
 * days that are not sent stay as they are. Nothing is taken from an account that does not share.
 */
async function putProgress(ctx) {
  // Asked first of all: while the owner keeps sharing closed, neither the token nor the body is read.
  if (!ctx.config.allowSharing) throw sharingClosed();
  const { account } = requireSession(ctx);
  // Asked before the body is read: what a phone sends is not even looked at when sharing is off.
  if (!account.share_progress) throw sharingOff();
  const body = await ctx.json();
  const streak = v.whole(body.streak, 0, STREAK_MAX, 'streak');
  if (!Array.isArray(body.days)) throw bad('days must be a list.');
  if (body.days.length > PROGRESS_MAX_DAYS) throw bad(`days holds at most ${PROGRESS_MAX_DAYS} days.`);
  const today = ctx.today();
  const oldest = addDays(today, -PROGRESS_KEEP_DAYS);
  const days = body.days.map((item, i) => dayLine(item, `days[${i}]`, oldest, addDays(today, 1)));
  // The same day twice would leave it open which one counts.
  if (new Set(days.map((d) => d.day)).size !== days.length) throw bad('days holds the same day twice.');

  ctx.tx(() => {
    // Read again inside the change: the person may have stopped sharing, or erased the account, while
    // this body was on its way. Then nothing is written.
    const now = ctx.q.accountById.get(account.id);
    if (!now) throw new HttpError(401, 'unauthorized', 'Sign in first.');
    if (!now.share_progress) throw sharingOff();
    ctx.q.setStreak.run(streak, account.id);
    for (const d of days) ctx.q.progressPut.run({ id: account.id, today, ...d });
    ctx.q.dropOldProgressOf.run(account.id, oldest);
  });
  return { status: 204 };
}

/** Erases what an account shared (its rows and its streak) and marks it as not sharing. Call inside a transaction. */
export function stopSharing(ctx, id) {
  ctx.q.dropProgressOf.run(id);
  ctx.q.stopSharing.run(id);
}

export const progressRoutes = [['PUT', '/api/v1/progress', putProgress]];
