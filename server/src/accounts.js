// Accounts and sign-in for the app. The password itself never arrives here: the app sends an auth key
// it derived from it, and only a salted scrypt hash of that key is kept.
import { createHmac, randomBytes } from 'node:crypto';
import { HttpError, bad } from './http.js';
import * as v from './validate.js';
import { makeHash, checkHash, fakeCheck, keyBytes, openSession, requireSession } from './auth.js';
import { stopSharing, sharingClosed } from './progress.js';

const wrongPair = () => new HttpError(401, 'unauthorized', 'The email or the password is not right.');
// Not a 401: the token is still good, so the app must not sign the person out over a mistyped password.
const wrongKey = () => new HttpError(403, 'wrong_key', 'The password is not right.');
const disabled = () => new HttpError(403, 'disabled', 'This account is disabled.');

/** What the app is told about an account. The backup is described, never opened. */
export function accountView(ctx, account) {
  const backup = ctx.q.backupInfo.get(account.id);
  return {
    id: account.id,
    email: account.email,
    createdDay: account.created_day,
    lang: account.lang,
    platform: account.platform,
    shareProgress: !!account.share_progress,
    backup: backup ? { version: backup.version, bytes: backup.bytes, at: backup.day } : null,
  };
}

/** Erases an account with its backup, its shared progress and its sessions in one step. Call inside a transaction. */
export function eraseAccount(ctx, id) {
  ctx.q.dropBackup.run(id);
  ctx.q.dropProgressOf.run(id);
  ctx.q.dropSessionsOf.run(id);
  return ctx.q.dropAccount.run(id).changes > 0;
}

/**
 * What a body says about sharing progress: true, false, or null when it says nothing.
 * Switching it on needs its own plain yes (shareConsent: true). The consent to have an account is not that yes.
 * It also needs the server to take shared progress at all (ALLOW_SHARING); otherwise the answer is 403 sharing_closed.
 */
function shareWish(ctx, body) {
  if (body.shareProgress === undefined) return null;
  if (typeof body.shareProgress !== 'boolean') throw bad('shareProgress must be true or false.');
  // While the owner keeps sharing closed nobody can switch it on, whatever consent comes with it.
  // Switching it off stays possible, so a person can always erase what they shared.
  if (body.shareProgress && !ctx.config.allowSharing) throw sharingClosed();
  if (body.shareProgress && body.shareConsent !== true) throw bad('Sharing your progress needs its own consent (shareConsent: true).');
  return body.shareProgress;
}

/**
 * The salt the app needs before it can derive its keys. An email nobody has gets a salt too, the same
 * one every time, so this answer does not tell whether an account exists.
 */
async function salt(ctx) {
  const body = await ctx.json();
  const email = v.email(body.email);
  const fake = createHmac('sha256', ctx.fakeSaltKey).update(email).digest('hex').slice(0, 32);
  const account = ctx.q.accountByEmail.get(email);
  return { body: { salt: account ? account.kdf_salt : fake } };
}

async function signUp(ctx) {
  if (!ctx.config.allowSignup) throw new HttpError(403, 'signup_closed', 'New accounts are closed for now.');
  const body = await ctx.json();
  const email = v.email(body.email);
  const authKey = v.hex(body.authKey, 64, 'authKey');
  const kdfSalt = v.hex(body.salt, 32, 'salt');
  const lang = v.oneOf(body.lang, v.LANGS, 'lang');
  const platform = v.oneOf(body.platform, v.PLATFORMS, 'platform');
  if (body.consent !== true) throw bad('An account needs your consent (consent: true).');
  const share = shareWish(ctx, body) === true;
  ctx.countTry('app', email);

  const { salt: authSalt, hash: authHash } = await makeHash(keyBytes(authKey));
  const id = randomBytes(12).toString('hex');
  const token = ctx.tx(() => {
    if (ctx.q.accountByEmail.get(email)) throw new HttpError(409, 'conflict', 'An account with this email exists already.');
    const day = ctx.today();
    // Sharing starts off. It is on from the first day only for a person who said so in so many words.
    ctx.q.addAccount.run({ id, email, authSalt, authHash, kdfSalt, day, lang, platform, share: share ? 1 : 0, consentDay: share ? day : null });
    return openSession(ctx, id);
  });
  return { status: 201, body: { token, account: accountView(ctx, ctx.q.accountById.get(id)) } };
}

async function signIn(ctx) {
  const body = await ctx.json();
  const email = v.email(body.email);
  const authKey = v.hex(body.authKey, 64, 'authKey');
  const platform = v.oneOf(body.platform, v.PLATFORMS, 'platform');
  ctx.countTry('app', email);

  const found = ctx.q.accountByEmail.get(email);
  const ok = found ? await checkHash(keyBytes(authKey), found.auth_salt, found.auth_hash) : await fakeCheck(keyBytes(authKey));
  if (!ok) throw wrongPair();
  // "Disabled" is said only to someone who holds the right key, so it gives nothing away to others.
  const token = ctx.tx(() => {
    const account = ctx.q.accountById.get(found.id);
    if (!account) throw wrongPair();
    if (account.status !== 'active') throw disabled();
    ctx.q.setPlatform.run(platform, account.id);
    ctx.q.markSeen.run({ id: account.id, day: ctx.today() });
    return openSession(ctx, account.id);
  });
  return { body: { token, account: accountView(ctx, ctx.q.accountById.get(found.id)) } };
}

function signOut(ctx) {
  const { tokenHash } = requireSession(ctx);
  ctx.q.dropSession.run(tokenHash);
  return { status: 204 };
}

function getAccount(ctx) {
  const { account } = requireSession(ctx);
  return { body: { account: accountView(ctx, account) } };
}

/**
 * Changes the language, the password (old key, new key, new salt), or whether progress is shared.
 * They may come together; then all of it happens or none of it.
 */
async function patchAccount(ctx) {
  const { account, tokenHash } = requireSession(ctx);
  const body = await ctx.json();
  const changesKey = body.authKey !== undefined || body.newAuthKey !== undefined || body.newSalt !== undefined;
  if (!changesKey && body.lang === undefined && body.shareProgress === undefined) {
    throw bad('Send lang, or authKey with newAuthKey and newSalt, or shareProgress.');
  }
  const lang = body.lang === undefined ? null : v.oneOf(body.lang, v.LANGS, 'lang');
  const share = shareWish(ctx, body);

  let next = null;
  if (changesKey) {
    const authKey = v.hex(body.authKey, 64, 'authKey');
    const newAuthKey = v.hex(body.newAuthKey, 64, 'newAuthKey');
    const kdfSalt = v.hex(body.newSalt, 32, 'newSalt');
    // Counted like a sign-in, so a stolen token cannot be used to guess the password without end.
    ctx.countTry('app', account.email);
    if (!(await checkHash(keyBytes(authKey), account.auth_salt, account.auth_hash))) throw wrongKey();
    next = { ...(await makeHash(keyBytes(newAuthKey))), kdfSalt };
  }
  ctx.tx(() => {
    if (!ctx.q.accountById.get(account.id)) throw new HttpError(401, 'unauthorized', 'Sign in first.');
    if (lang) ctx.q.setLang.run(lang, account.id);
    if (next) {
      ctx.q.setAuth.run({ id: account.id, authSalt: next.salt, authHash: next.hash, kdfSalt: next.kdfSalt });
      // Every other phone has to sign in again with the new password. This one stays signed in.
      ctx.q.dropOtherSessions.run(account.id, tokenHash);
    }
    // The day of the consent is kept. An account that shares already keeps the day it first agreed.
    if (share === true) ctx.q.startSharing.run({ id: account.id, day: ctx.today() });
    // Stopping erases what was shared in this same change: no moment in which it is off but still stored.
    if (share === false) stopSharing(ctx, account.id);
  });
  if (share === false) ctx.settle();
  return { body: { account: accountView(ctx, ctx.q.accountById.get(account.id)) } };
}

async function deleteAccount(ctx) {
  const { account } = requireSession(ctx);
  const body = await ctx.json();
  const authKey = v.hex(body.authKey, 64, 'authKey');
  ctx.countTry('app', account.email);
  if (!(await checkHash(keyBytes(authKey), account.auth_salt, account.auth_hash))) throw wrongKey();
  ctx.tx(() => eraseAccount(ctx, account.id));
  ctx.settle();
  return { status: 204 };
}

export const accountRoutes = [
  ['POST', '/api/v1/accounts/salt', salt],
  ['POST', '/api/v1/accounts', signUp],
  ['POST', '/api/v1/sessions', signIn],
  ['DELETE', '/api/v1/sessions/current', signOut],
  ['GET', '/api/v1/account', getAccount],
  ['PATCH', '/api/v1/account', patchAccount],
  ['DELETE', '/api/v1/account', deleteAccount],
];
