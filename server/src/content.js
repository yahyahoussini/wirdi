// What the owner manages himself and the app takes from the server: the Quran text file and the
// daily facts. The app's side is open (no sign-in, nothing about the caller is read or stored).
// The owner's side needs an admin session, and each change leaves a row in the audit log.
// The Quran file is checked, then stored and handed back byte for byte: its terms allow exact copies only.
import { createHash } from 'node:crypto';
import { HttpError, bad } from './http.js';
import * as v from './validate.js';
import { requireAdmin, pageNumber, PAGE_SIZE } from './admin.js';
import { checkQuranFile, noticeLines, QURAN_FILE_LIMIT } from './quran-file.js';
import { TOTAL_AYAHS } from './quran-counts.js';

export const FACT_STATUSES = ['draft', 'published'];
export const FACT_LANGS = ['ar', 'fr', 'en'];
export const FACT_TEXT_MAX = 700;
export const SOURCE_MIN = 3;
export const SOURCE_MAX = 300;
export const FACTS_MAX = 2000;
// A phone keeps the Quran text for a day before it asks again; the file changes very rarely.
const QURAN_CACHE = 'public, max-age=86400';

const versionOf = (ctx, name) => ctx.q.versionGet.get(name)?.version ?? 0;
/** The bytes of a stored blob as a Buffer over the same memory: nothing is copied or converted. */
const asBuffer = (data) => Buffer.from(data.buffer, data.byteOffset, data.byteLength);

/** True when the caller's If-None-Match names this tag: it already holds these very bytes. */
function sameTag(header, etag) {
  if (typeof header !== 'string') return false;
  return header.split(',').some((part) => {
    const tag = part.trim();
    return tag === '*' || tag === etag || tag === `W/${etag}`;
  });
}

// ---- for the app ----

/** Small and asked often: what there is to fetch, and what this server accepts. */
function contentInfo(ctx) {
  const quran = ctx.q.quranInfo.get();
  return {
    body: {
      quran: quran ? { version: quran.version, sha256: quran.sha256, bytes: quran.bytes } : null,
      facts: { version: versionOf(ctx, 'facts'), count: ctx.q.factCounts.get().published },
      signup: !!ctx.config.allowSignup,
      sharing: !!ctx.config.allowSharing,
    },
  };
}

/** The stored file, exactly the bytes that were uploaded. */
function getQuran(ctx) {
  const info = ctx.q.quranInfo.get();
  if (!info) throw new HttpError(404, 'not_found', 'No Quran text is stored on this server yet.');
  const headers = { ETag: `"${info.sha256}"`, 'Cache-Control': QURAN_CACHE };
  // Answered from the hash alone: the file is not even read for a phone that has it.
  if (sameTag(ctx.req.headers['if-none-match'], headers.ETag)) return { status: 304, headers };
  return { bytes: asBuffer(ctx.q.quranData.get().data), type: 'text/plain; charset=utf-8', headers };
}

// The published facts as the app gets them, built once for each version and kept until it changes.
const factsMemo = new WeakMap();

function publishedFacts(ctx) {
  const version = versionOf(ctx, 'facts');
  let made = factsMemo.get(ctx.q);
  if (!made || made.version !== version) {
    const facts = ctx.q.factsPublished.all().map((row) => ({ id: row.id, ar: row.ar, fr: row.fr, en: row.en, source: row.source }));
    const bytes = Buffer.from(JSON.stringify({ version, facts }), 'utf8');
    made = { version, bytes, etag: `"${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}"` };
    factsMemo.set(ctx.q, made);
  }
  return made;
}

function getFacts(ctx) {
  const made = publishedFacts(ctx);
  // A copy may be kept, but it is checked each time, so a fact that was taken back goes away at once.
  const headers = { ETag: made.etag, 'Cache-Control': 'no-cache' };
  if (sameTag(ctx.req.headers['if-none-match'], made.etag)) return { status: 304, headers };
  return { bytes: made.bytes, type: 'application/json; charset=utf-8', headers };
}

// ---- for the owner ----

function quranView(ctx) {
  const info = ctx.q.quranInfo.get();
  if (!info) return null;
  return {
    version: info.version,
    sha256: info.sha256,
    bytes: info.bytes,
    uploadedDay: info.uploaded_day,
    // Only a file with every ayah line is ever stored, so this is the full count.
    ayahs: TOTAL_AYAHS,
    // The file's own "#" lines, read from the stored bytes, so the owner sees what he uploaded.
    notice: noticeLines(ctx.q.quranData.get().data),
  };
}

function adminContent(ctx) {
  requireAdmin(ctx);
  const counts = ctx.q.factCounts.get();
  return {
    body: {
      quran: quranView(ctx),
      facts: { total: counts.total, published: counts.published, drafts: counts.total - counts.published, version: versionOf(ctx, 'facts') },
    },
  };
}

/** Takes the file itself as the body. It is stored only when the check finds nothing wrong, and then as it came. */
async function putQuran(ctx) {
  const admin = requireAdmin(ctx);
  let data;
  try {
    data = await ctx.body(QURAN_FILE_LIMIT);
  } catch (err) {
    if (err instanceof HttpError && err.status === 413) throw new HttpError(413, 'too_large', 'The file is larger than 4 MB.', { headers: err.headers });
    throw err;
  }
  const type = String(ctx.req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'text/plain') throw new HttpError(415, 'bad_request', 'Send the file itself as the body (Content-Type: text/plain).');
  const problem = checkQuranFile(data);
  if (problem) throw new HttpError(400, 'bad_quran_file', problem);

  const sha256 = createHash('sha256').update(data).digest('hex');
  ctx.tx(() => {
    // The number goes up with each upload and is never used twice, also not after a delete.
    ctx.q.versionBump.run('quran');
    ctx.q.quranPut.run({ version: versionOf(ctx, 'quran'), sha256, day: ctx.today(), data });
    ctx.q.addAudit.run(ctx.now(), admin.email, 'content.quran.upload', null);
  });
  return { body: quranView(ctx) };
}

function deleteQuran(ctx) {
  const admin = requireAdmin(ctx);
  ctx.tx(() => {
    if (!ctx.q.dropQuran.run().changes) throw new HttpError(404, 'not_found', 'No Quran text is stored.');
    ctx.q.addAudit.run(ctx.now(), admin.email, 'content.quran.delete', null);
  });
  return { status: 204 };
}

const factView = (row) => ({
  id: row.id,
  status: row.status,
  ar: row.ar,
  fr: row.fr,
  en: row.en,
  source: row.source,
  createdDay: row.created_day,
  updatedDay: row.updated_day,
});

const count = (text) => Array.from(text).length;
const noText = () => bad('A fact needs its text in at least one language (ar, fr or en).');
const noFact = () => new HttpError(404, 'not_found', 'There is no such fact.');
const factId = (ctx) => {
  if (!/^[1-9]\d{0,14}$/.test(ctx.params.id)) throw noFact();
  return Number(ctx.params.id);
};

/** One language's text of a fact: plain text, line breaks allowed, no other control character. */
function factText(value, name) {
  if (typeof value !== 'string' || !value.isWellFormed()) throw bad(`${name} must be text.`);
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (/[\0-\x08\x0b-\x1f\x7f]/.test(text)) throw bad(`${name} must be plain text.`);
  if (count(text) > FACT_TEXT_MAX) throw bad(`${name} is longer than ${FACT_TEXT_MAX} characters.`);
  return text;
}

/** Where the fact comes from. No fact is saved without it. */
function factSource(value) {
  if (typeof value !== 'string' || !value.isWellFormed()) throw bad('source is needed: say where the fact comes from.');
  const text = value.trim();
  if (/[\0-\x1f\x7f]/.test(text)) throw bad('source must be one line of plain text.');
  if (count(text) < SOURCE_MIN || count(text) > SOURCE_MAX) throw bad(`source must be ${SOURCE_MIN} to ${SOURCE_MAX} characters.`);
  return text;
}

function listFacts(ctx) {
  requireAdmin(ctx);
  const status = ctx.query.get('status') || '';
  if (status !== '' && !FACT_STATUSES.includes(status)) throw bad('status must be draft or published.');
  const page = pageNumber(ctx.query);
  const total = ctx.q.factCount.get({ status }).n;
  const items = ctx.q.factPage.all({ status, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }).map(factView);
  return { body: { items, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), total, pageSize: PAGE_SIZE } };
}

async function addFact(ctx) {
  const admin = requireAdmin(ctx);
  const body = await ctx.json();
  const fact = { source: factSource(body.source), status: v.oneOf(body.status, FACT_STATUSES, 'status') };
  for (const lang of FACT_LANGS) fact[lang] = body[lang] === undefined ? '' : factText(body[lang], lang);
  if (!FACT_LANGS.some((lang) => fact[lang])) throw noText();

  const id = ctx.tx(() => {
    if (ctx.q.factCounts.get().total >= FACTS_MAX) {
      throw new HttpError(409, 'conflict', `There are ${FACTS_MAX.toLocaleString('en')} facts already. Delete one before you add another.`);
    }
    const made = Number(ctx.q.factAdd.run({ ...fact, day: ctx.today() }).lastInsertRowid);
    // What the app shows changed only when the new fact is published.
    if (fact.status === 'published') ctx.q.versionBump.run('facts');
    // The log gets the id. The text stays in the facts table only.
    ctx.q.addAudit.run(ctx.now(), admin.email, 'content.fact.create', String(made));
    return made;
  });
  return { status: 201, body: factView(ctx.q.factById.get(id)) };
}

/** Changes any of a fact's fields; publishing and taking back are a change of `status`. */
async function patchFact(ctx) {
  const admin = requireAdmin(ctx);
  const id = factId(ctx);
  const body = await ctx.json();
  const change = {};
  for (const lang of FACT_LANGS) if (body[lang] !== undefined) change[lang] = factText(body[lang], lang);
  if (body.source !== undefined) change.source = factSource(body.source);
  if (body.status !== undefined) change.status = v.oneOf(body.status, FACT_STATUSES, 'status');
  if (!Object.keys(change).length) throw bad('Send ar, fr, en, source or status.');

  const row = ctx.tx(() => {
    const old = ctx.q.factById.get(id);
    if (!old) throw noFact();
    const next = { status: old.status, ar: old.ar, fr: old.fr, en: old.en, source: old.source, ...change };
    if (!FACT_LANGS.some((lang) => next[lang])) throw noText();
    // Saving a fact as it already is changes nothing and leaves no trace.
    if (!Object.keys(change).some((key) => change[key] !== old[key])) return old;
    ctx.q.factSet.run({ id, ...next, day: ctx.today() });
    // The app's list changed when the fact was published before, or is now.
    if (old.status === 'published' || next.status === 'published') ctx.q.versionBump.run('facts');
    ctx.q.addAudit.run(ctx.now(), admin.email, 'content.fact.update', String(id));
    return ctx.q.factById.get(id);
  });
  return { body: factView(row) };
}

function deleteFact(ctx) {
  const admin = requireAdmin(ctx);
  const id = factId(ctx);
  ctx.tx(() => {
    const old = ctx.q.factById.get(id);
    if (!old) throw noFact();
    ctx.q.dropFact.run(id);
    if (old.status === 'published') ctx.q.versionBump.run('facts');
    ctx.q.addAudit.run(ctx.now(), admin.email, 'content.fact.delete', String(id));
  });
  return { status: 204 };
}

export const contentRoutes = [
  ['GET', '/api/v1/content', contentInfo],
  ['GET', '/api/v1/content/quran', getQuran],
  ['GET', '/api/v1/content/facts', getFacts],
];

export const contentAdminRoutes = [
  ['GET', '/admin/api/content', adminContent],
  ['PUT', '/admin/api/content/quran', putQuran],
  ['DELETE', '/admin/api/content/quran', deleteQuran],
  ['GET', '/admin/api/content/facts', listFacts],
  ['POST', '/admin/api/content/facts', addFact],
  ['PATCH', '/admin/api/content/facts/:id', patchFact],
  ['DELETE', '/admin/api/content/facts/:id', deleteFact],
];
