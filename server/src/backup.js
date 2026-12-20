// One backup per account. The bytes were encrypted on the phone with a key the server never sees,
// so they are stored and handed back as they came, unread.
import { HttpError, bad, BODY_LIMIT } from './http.js';
import * as v from './validate.js';
import { requireSession } from './auth.js';

export const BACKUP_LIMIT = 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function getBackup(ctx) {
  const { account } = requireSession(ctx);
  const row = ctx.q.backupGet.get(account.id);
  if (!row) throw new HttpError(404, 'not_found', 'There is no backup yet.');
  return { body: { version: row.version, at: row.day, data: Buffer.from(row.data).toString('base64') } };
}

/**
 * Stores a new backup only when the caller built it on the one stored now (`baseVersion`, 0 for none).
 * Otherwise another phone saved in between, and the caller is told the stored version to fetch first.
 */
async function putBackup(ctx) {
  const { account } = requireSession(ctx);
  // The one route that takes a large body, and only from a signed-in phone.
  const body = await ctx.json(BODY_LIMIT);
  const text = body.data;
  if (typeof text !== 'string' || !text.length || text.length % 4 !== 0) throw bad('data must be base64 text.');
  const tooLarge = () => new HttpError(413, 'too_large', 'The backup is larger than 1 MB.');
  if (text.length > Math.ceil(BACKUP_LIMIT / 3) * 4) throw tooLarge();
  if (!BASE64.test(text)) throw bad('data must be base64 text.');
  const data = Buffer.from(text, 'base64');
  if (!data.length) throw bad('data must be base64 text.');
  if (data.length > BACKUP_LIMIT) throw tooLarge();
  const baseVersion = v.whole(body.baseVersion, 0, Number.MAX_SAFE_INTEGER - 1, 'baseVersion');

  const day = ctx.today();
  const version = ctx.tx(() => {
    if (!ctx.q.accountById.get(account.id)) throw new HttpError(401, 'unauthorized', 'Sign in first.');
    const stored = ctx.q.backupInfo.get(account.id);
    const current = stored ? stored.version : 0;
    if (baseVersion !== current) {
      throw new HttpError(409, 'conflict', 'A newer backup is stored. Fetch it first.', { body: { version: current } });
    }
    ctx.q.backupPut.run({ id: account.id, version: current + 1, day, data });
    return current + 1;
  });
  return { body: { version, at: day } };
}

export const backupRoutes = [
  ['GET', '/api/v1/backup', getBackup],
  ['PUT', '/api/v1/backup', putBackup],
];
