// The admin side: sign-in with a cookie, the numbers of the overview, the account list, one account's
// page, and the audit log. It can show who has an account and when it was last used (to the day).
// What a person prays or reads reaches the server only as the daily numbers of an account that agreed
// to share them; for everyone else there is nothing here to show. Opening one account leaves a trace.
import { HttpError, bad } from './http.js';
import * as v from './validate.js';
import { makeHash, checkHash, fakeCheck, passwordBytes, newToken, hashToken } from './auth.js';
import { eraseAccount } from './accounts.js';
import { addDays, lastDays } from './days.js';

export const ADMIN_COOKIE = '__Secure-wirdi_admin';
export const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;
// Even a dashboard that is used every hour asks for the password again after a week.
export const ADMIN_SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;
export const PAGE_SIZE = 50;
// A day's worship totals are shown only when at least this many phones reported. With fewer, the
// "total" would be close to one person's own day.
export const PULSE_MIN_REPORTS = 5;
// How far back the list sums up a sharing account, and how many days its own page shows.
export const LIST_DAYS = 7;
export const DETAIL_DAYS = 60;
export const MIN_PASSWORD = 12;

const denied = () => new HttpError(401, 'unauthorized', 'Sign in first.');

const cookieLine = (token, maxAgeSeconds) =>
  `${ADMIN_COOKIE}=${token}; Max-Age=${maxAgeSeconds}; Path=/admin/api; HttpOnly; Secure; SameSite=Strict`;

function cookieToken(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const cut = part.indexOf('=');
    if (cut > 0 && part.slice(0, cut).trim() === ADMIN_COOKIE) {
      const value = part.slice(cut + 1).trim();
      return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
    }
  }
  return null;
}

/** Makes an admin. Used by the command line only: the server never creates one by itself. */
export async function addAdmin(store, emailText, password, now = Date.now()) {
  const email = v.email(emailText);
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) throw bad(`The password needs at least ${MIN_PASSWORD} characters.`);
  if (password.length > 1024) throw bad('The password is too long.');
  if (store.q.adminByEmail.get(email)) throw new HttpError(409, 'conflict', 'This admin exists already.');
  const { salt, hash } = await makeHash(passwordBytes(password));
  store.tx(() => {
    store.q.addAdmin.run(email, salt, hash, now);
    store.q.addAudit.run(now, email, 'admin.create', null);
  });
  return email;
}

/** Removes an admin and ends their sessions. Gives false when there was none. */
export function removeAdmin(store, emailText, now = Date.now()) {
  const email = v.email(emailText);
  return store.tx(() => {
    const gone = store.q.dropAdmin.run(email).changes > 0;
    if (gone) store.q.addAudit.run(now, email, 'admin.remove', null);
    return gone;
  });
}

/** The signed-in admin of this request, or a 401. Each use moves the end of the session 12 hours on. */
export function requireAdmin(ctx) {
  const token = cookieToken(ctx.req);
  if (!token) throw denied();
  const tokenHash = hashToken(token);
  const row = ctx.q.adminSession.get(tokenHash);
  const now = ctx.now();
  if (!row || row.expires_at <= now) {
    if (row) ctx.q.dropAdminSession.run(tokenHash);
    throw denied();
  }
  const end = Math.min(now + ADMIN_SESSION_MS, row.created_at + ADMIN_SESSION_MAX_MS);
  // Written at most once a minute, so reading a page does not write on every call.
  if (end - row.expires_at > 60000) {
    ctx.q.slideAdminSession.run(end, tokenHash);
    ctx.res.setHeader('Set-Cookie', cookieLine(token, Math.ceil((end - now) / 1000)));
  }
  return { email: row.admin_email, tokenHash };
}

async function login(ctx) {
  const body = await ctx.json();
  const email = v.email(body.email);
  if (typeof body.password !== 'string' || !body.password.length || body.password.length > 1024) throw bad('password is needed.');
  ctx.countTry('admin', email);

  const admin = ctx.q.adminByEmail.get(email);
  const secret = passwordBytes(body.password);
  const ok = admin ? await checkHash(secret, admin.pass_salt, admin.pass_hash) : await fakeCheck(secret);
  const now = ctx.now();
  if (!ok) {
    // Only for a real admin: a row for every mistyped address would fill the log with strangers' text.
    if (admin) ctx.q.addAudit.run(now, email, 'login.failed', null);
    throw new HttpError(401, 'unauthorized', 'The email or the password is not right.');
  }
  const { token, hash } = newToken();
  ctx.tx(() => {
    if (!ctx.q.adminByEmail.get(email)) throw denied();
    ctx.q.addAdminSession.run(hash, email, now, now + ADMIN_SESSION_MS);
    ctx.q.addAudit.run(now, email, 'login', null);
  });
  return { status: 204, headers: { 'Set-Cookie': cookieLine(token, ADMIN_SESSION_MS / 1000) } };
}

function logout(ctx) {
  const admin = requireAdmin(ctx);
  ctx.tx(() => {
    ctx.q.dropAdminSession.run(admin.tokenHash);
    ctx.q.addAudit.run(ctx.now(), admin.email, 'logout', null);
  });
  return { status: 204, headers: { 'Set-Cookie': cookieLine('', 0) } };
}

function me(ctx) {
  return { body: { email: requireAdmin(ctx).email } };
}

const tally = (rows, key, names) => {
  const out = Object.fromEntries(names.map((name) => [name, 0]));
  for (const row of rows) if (row[key] in out) out[row[key]] = row.n;
  return out;
};

function overview(ctx) {
  requireAdmin(ctx);
  const today = ctx.today();
  const days = lastDays(today, 30);
  const byStatus = tally(ctx.q.countByStatus.all(), 'status', ['active', 'disabled']);
  const created = new Map(ctx.q.newByDay.all(days[0]).map((row) => [row.day, row.n]));
  const reported = new Map(ctx.q.pulseByDay.all(days[0], today).map((row) => [row.day, row]));
  const backups = ctx.q.backupTotals.get();
  return {
    body: {
      today,
      accounts: { total: byStatus.active + byStatus.disabled, active: byStatus.active, disabled: byStatus.disabled },
      newPerDay: days.map((day) => ({ day, count: created.get(day) || 0 })),
      seen: { last7: ctx.q.seenSince.get(addDays(today, -6)).n, last30: ctx.q.seenSince.get(days[0]).n },
      byLang: tally(ctx.q.countByLang.all(), 'lang', v.LANGS),
      byPlatform: tally(ctx.q.countByPlatform.all(), 'platform', v.PLATFORMS),
      backups: { count: backups.n, bytes: backups.bytes },
      // Whether phones may share progress at all (ALLOW_SHARING), so the dashboard can say when they may not.
      sharing: !!ctx.config.allowSharing,
      pulseMinReports: PULSE_MIN_REPORTS,
      pulse: days.map((day) => {
        const row = reported.get(day);
        if (!row) return { day, reports: 0, prayers: 0, pages: 0, adhkar: 0 };
        if (row.reports < PULSE_MIN_REPORTS) return { day, reports: row.reports, prayers: null, pages: null, adhkar: null };
        return { day, reports: row.reports, prayers: row.prayers, pages: row.pages, adhkar: row.adhkar };
      }),
    },
  };
}

/**
 * One account as the list shows it. The streak and the sums of the last 7 days are added only for an
 * account that shares; for any other the progress table is not even asked.
 */
function accountLine(ctx, row) {
  const line = {
    id: row.id,
    email: row.email,
    createdDay: row.created_day,
    lastSeenDay: row.last_seen_day,
    lang: row.lang,
    platform: row.platform,
    status: row.status,
    hasBackup: !!row.has_backup,
    sharing: !!row.share_progress,
  };
  if (line.sharing) {
    const today = ctx.today();
    const sums = ctx.q.progressSums.get({ id: row.id, from: addDays(today, -(LIST_DAYS - 1)), to: today });
    line.streak = row.streak;
    line.last7 = { prayers: sums.prayers, onTime: sums.on_time, pages: sums.pages, adhkar: sums.adhkar, days: sums.days };
  }
  return line;
}

/** What a sharing account sent for the last 60 days, oldest first. Null for an account that does not share. */
function progressOf(ctx, row) {
  if (!row.share_progress) return null;
  const today = ctx.today();
  const days = ctx.q.progressDays.all({ id: row.id, from: addDays(today, -(DETAIL_DAYS - 1)), to: today });
  return {
    consentDay: row.share_consent_day,
    streak: row.streak,
    updatedDay: ctx.q.progressUpdated.get(row.id).day,
    days: days.map((d) => ({ day: d.day, prayers: d.prayers, onTime: d.on_time, pages: d.pages, adhkar: d.adhkar, tasbih: d.tasbih })),
  };
}

export function pageNumber(query) {
  const text = query.get('page') || '1';
  if (!/^\d{1,6}$/.test(text) || Number(text) < 1) throw bad('page must be a whole number from 1.');
  return Number(text);
}

function listAccounts(ctx) {
  requireAdmin(ctx);
  const q = (ctx.query.get('q') || '').trim().toLowerCase();
  if (q.length > 254) throw bad('q is too long.');
  const status = ctx.query.get('status') || '';
  if (status !== '' && status !== 'active' && status !== 'disabled') throw bad('status must be active or disabled.');
  const page = pageNumber(ctx.query);
  // The search text is matched as written: its % and _ are not wildcards.
  const filter = { q, like: `%${q.replace(/[\\%_]/g, '\\$&')}%`, status };
  const total = ctx.q.accountCount.get(filter).n;
  const items = ctx.q.accountPage.all({ ...filter, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }).map((row) => accountLine(ctx, row));
  return { body: { items, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), total, pageSize: PAGE_SIZE } };
}

const noAccount = () => new HttpError(404, 'not_found', 'There is no such account.');
const accountId = (ctx) => {
  if (!/^[0-9a-f]{24}$/.test(ctx.params.id)) throw noAccount();
  return ctx.params.id;
};

/** One account with what it shares. Every look is written to the audit log, also when there is nothing shared. */
function viewAccount(ctx) {
  const admin = requireAdmin(ctx);
  const id = accountId(ctx);
  const body = ctx.tx(() => {
    const row = ctx.q.accountRow.get(id);
    if (!row) throw noAccount();
    // Written in the same change as the read: if the trace cannot be kept, nothing is shown.
    ctx.q.addAudit.run(ctx.now(), admin.email, 'account.view', id);
    return { account: accountLine(ctx, row), progress: progressOf(ctx, row) };
  });
  return { body };
}

async function patchAccount(ctx) {
  const admin = requireAdmin(ctx);
  const id = accountId(ctx);
  const body = await ctx.json();
  const status = v.oneOf(body.status, ['active', 'disabled'], 'status');
  ctx.tx(() => {
    const account = ctx.q.accountById.get(id);
    if (!account) throw noAccount();
    if (account.status === status) return;
    ctx.q.setStatus.run(status, id);
    // A disabled account is signed out everywhere at once.
    if (status === 'disabled') ctx.q.dropSessionsOf.run(id);
    ctx.q.addAudit.run(ctx.now(), admin.email, status === 'disabled' ? 'account.disable' : 'account.enable', id);
  });
  return { body: accountLine(ctx, ctx.q.accountRow.get(id)) };
}

function deleteAccount(ctx) {
  const admin = requireAdmin(ctx);
  const id = accountId(ctx);
  ctx.tx(() => {
    if (!eraseAccount(ctx, id)) throw noAccount();
    // The log keeps the id only. The email is gone with the account, and so is any shared progress.
    ctx.q.addAudit.run(ctx.now(), admin.email, 'account.delete', id);
  });
  ctx.settle();
  return { status: 204 };
}

function audit(ctx) {
  requireAdmin(ctx);
  const page = pageNumber(ctx.query);
  const total = ctx.q.auditCount.get().n;
  const items = ctx.q.auditPage.all(PAGE_SIZE, (page - 1) * PAGE_SIZE).map((row) => ({
    id: row.id,
    at: new Date(row.at).toISOString(),
    admin: row.admin_email,
    action: row.action,
    targetId: row.target_id,
  }));
  return { body: { items, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), total, pageSize: PAGE_SIZE } };
}

export const adminRoutes = [
  ['POST', '/admin/api/login', login],
  ['POST', '/admin/api/logout', logout],
  ['GET', '/admin/api/me', me],
  ['GET', '/admin/api/overview', overview],
  ['GET', '/admin/api/accounts', listAccounts],
  ['GET', '/admin/api/accounts/:id', viewAccount],
  ['PATCH', '/admin/api/accounts/:id', patchAccount],
  ['DELETE', '/admin/api/accounts/:id', deleteAccount],
  ['GET', '/admin/api/audit', audit],
];
