// Password material and session tokens. The server keeps hashes only, so a stolen database
// opens no account and holds no usable token.
import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { HttpError } from './http.js';
import { addDays } from './days.js';

// scrypt needs about 32 MB with these numbers, just over Node's default ceiling, so the ceiling is raised.
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const FAKE_SALT = randomBytes(16);

export const SESSION_DAYS = 90;
// A person rarely has more phones than this; older sign-ins end when a new one would pass it.
export const MAX_SESSIONS = 10;

// Each check costs about a tenth of a second and 32 MB. When this many are already under way, new
// ones are turned away for a moment instead of piling up without end.
const MAX_AT_ONCE = 32;
let underWay = 0;

export function stretch(secret, salt) {
  if (underWay >= MAX_AT_ONCE) {
    return Promise.reject(new HttpError(503, 'busy', 'The server is busy. Try again in a moment.', { headers: { 'Retry-After': '2' } }));
  }
  underWay++;
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, 32, SCRYPT, (err, key) => {
      underWay--;
      if (err) reject(err);
      else resolve(key);
    });
  });
}

export async function makeHash(secret) {
  const salt = randomBytes(16);
  return { salt, hash: await stretch(secret, salt) };
}

export async function checkHash(secret, salt, hash) {
  const got = await stretch(secret, salt);
  return got.length === hash.length && timingSafeEqual(got, hash);
}

/** For an email nobody has: the same work as a real check, so the time taken says nothing. Always false. */
export async function fakeCheck(secret) {
  await stretch(secret, FAKE_SALT);
  return false;
}

/** The auth key arrives as 64 hex characters; its 32 bytes are what gets hashed. */
export const keyBytes = (authKey) => Buffer.from(authKey, 'hex');
/** An admin's typed password, in one Unicode form so the same password always gives the same bytes. */
export const passwordBytes = (password) => Buffer.from(password.normalize('NFC'), 'utf8');

export const hashToken = (token) => createHash('sha256').update(token).digest();

/** A new random token and the hash that is stored in its place. */
export function newToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

const BEARER = /^Bearer ([A-Za-z0-9_-]{43})$/;

/** Starts an app session for an account and gives the token. Call inside a transaction. */
export function openSession(ctx, accountId) {
  const { token, hash } = newToken();
  // The end is kept as a day, so the table does not record the hour someone signed in.
  ctx.q.addSession.run(hash, accountId, addDays(ctx.today(), SESSION_DAYS));
  ctx.q.keepNewestSessions.run({ id: accountId, keep: MAX_SESSIONS });
  return token;
}

/** The signed-in account of this request, or a 401. Also notes the day the account was last seen. */
export function requireSession(ctx) {
  const match = BEARER.exec(ctx.req.headers.authorization || '');
  const denied = () => new HttpError(401, 'unauthorized', 'Sign in first.');
  if (!match) throw denied();
  const tokenHash = hashToken(match[1]);
  const row = ctx.q.sessionByHash.get(tokenHash);
  if (!row) throw denied();
  const today = ctx.today();
  if (row.expires_day < today || row.status !== 'active') {
    ctx.q.dropSession.run(tokenHash);
    throw denied();
  }
  if (row.last_seen_day < today) {
    ctx.q.markSeen.run({ id: row.id, day: today });
    row.last_seen_day = today;
  }
  return { account: row, tokenHash };
}
