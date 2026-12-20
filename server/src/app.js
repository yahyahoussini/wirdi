// Puts the pieces together: one HTTP server that answers on the app host and on the admin host, each
// with its own paths, and on nothing else. Tests start it on port 0 with their own data folder and clock.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './db.js';
import { createLimiter } from './ratelimit.js';
import { HttpError, sendJson, sendText, readJson, readBody, pathOf, queryOf, callerAddress } from './http.js';
import { dayOf, addDays } from './days.js';
import { accountRoutes } from './accounts.js';
import { backupRoutes } from './backup.js';
import { pulseRoutes } from './pulse.js';
import { progressRoutes, PROGRESS_KEEP_DAYS } from './progress.js';
import { adminRoutes } from './admin.js';
import { contentRoutes, contentAdminRoutes } from './content.js';
import { cleanPath, serveFile, PAGE_CSP, APP_PAGE_CSP } from './static.js';

const here = import.meta.dirname;
const TEN_MINUTES = 10 * 60 * 1000;
export const TRIES_PER_ADDRESS = 10;
export const TRIES_PER_EMAIL = 5;

// The delete page and the dashboard ask for no device features and open no other window.
const LOCKED_PAGE = {
  'Content-Security-Policy': PAGE_CSP,
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
const PLACEHOLDER = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Wirdi</title><p>The Wirdi server is running. The web app is not installed here yet.</p></html>';

function readVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8')).version || '0';
  } catch {
    return '0';
  }
}

/** Turns [method, path, handler] rows into a lookup by path. A path may hold one ":id" part. */
function routeTable(rows) {
  const fixed = new Map();
  const withParts = [];
  for (const [method, routePath, handler] of rows) {
    if (routePath.includes(':')) {
      let entry = withParts.find((e) => e.path === routePath);
      if (!entry) {
        const names = [...routePath.matchAll(/:([a-z]+)/g)].map((m) => m[1]);
        entry = { path: routePath, test: new RegExp(`^${routePath.replace(/:[a-z]+/g, '([^/]+)')}$`), names, methods: {} };
        withParts.push(entry);
      }
      entry.methods[method] = handler;
    } else {
      if (!fixed.has(routePath)) fixed.set(routePath, { path: routePath, methods: {} });
      fixed.get(routePath).methods[method] = handler;
    }
  }
  return (pathname) => {
    const exact = fixed.get(pathname);
    if (exact) return { ...exact, params: {} };
    for (const entry of withParts) {
      const match = entry.test.exec(pathname);
      if (match) return { ...entry, params: Object.fromEntries(entry.names.map((name, i) => [name, match[i + 1]])) };
    }
    return null;
  };
}

const under = (pathname, prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/**
 * Options: dataDir, appHost, adminHost, appDir, trustProxy, allowSignup, allowSharing (the settings of the README),
 * now (a clock, for tests), log (a function for the request lines, or false for none),
 * publicDir and adminDir (where the server's own pages are).
 */
export function createApp(options = {}) {
  const config = {
    dataDir: options.dataDir ?? path.resolve('data'),
    appHost: String(options.appHost ?? 'wirdi.brandhubos.cloud').toLowerCase(),
    adminHost: String(options.adminHost ?? 'admin.wirdi.brandhubos.cloud').toLowerCase(),
    appDir: options.appDir ?? path.resolve('dist/web'),
    trustProxy: options.trustProxy ?? true,
    allowSignup: options.allowSignup ?? true,
    // Closed unless the owner opens it: shared progress is sensitive data.
    allowSharing: options.allowSharing ?? false,
    publicDir: options.publicDir ?? path.join(here, '..', 'public'),
    adminDir: options.adminDir ?? path.join(here, '..', 'public-admin'),
    version: readVersion(),
  };
  if (config.appHost === config.adminHost) throw new Error('APP_HOST and ADMIN_HOST must be two different names.');
  const now = options.now ?? Date.now;
  const log = options.log === false ? () => {} : options.log ?? ((line) => console.log(line));

  const store = openDb(config.dataDir);
  const limiter = createLimiter({ now });
  const fakeSaltKey = store.secret('fake_salt_key');
  const today = () => dayOf(now());

  const health = () => ({ body: { ok: true, version: config.version } });
  const findAppRoute = routeTable([['GET', '/api/v1/health', health], ...accountRoutes, ...backupRoutes, ...progressRoutes, ...pulseRoutes, ...contentRoutes]);
  const findAdminRoute = routeTable([...adminRoutes, ...contentAdminRoutes]);
  // The phone app runs on its own origin; these three and no other may call the API from a browser.
  const allowedOrigins = new Set([`https://${config.appHost}`, 'https://localhost', 'capacitor://localhost']);

  function hostKind(header) {
    if (typeof header !== 'string') return 'other';
    const host = header.toLowerCase();
    const bare = host.replace(/:\d+$/, '');
    if (host === config.appHost || bare === config.appHost) return 'app';
    if (host === config.adminHost || bare === config.adminHost) return 'admin';
    return 'other';
  }

  // Sessions that ran out are removed when the day changes (and at start). So are shared progress rows
  // past their keeping time, also those of a person who no longer opens the app.
  let sweptDay = '';
  function sweep() {
    const day = today();
    if (day === sweptDay) return;
    sweptDay = day;
    store.q.dropOldSessions.run(day);
    store.q.dropOldAdminSessions.run(now());
    store.q.dropOldProgress.run(addDays(day, -PROGRESS_KEEP_DAYS));
  }

  function baseHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    // Data answers and errors may load nothing at all; pages replace this with their own policy.
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    // Behind the proxy every visit is HTTPS; tell browsers to keep it that way.
    if (config.trustProxy) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }

  function contextFor(req, res, params) {
    const ctx = {
      req,
      res,
      params,
      config,
      q: store.q,
      tx: store.tx,
      settle: store.settle,
      limiter,
      fakeSaltKey,
      now,
      today,
      query: queryOf(req.url),
      json: (limit) => readJson(req, limit),
      /** The body as the bytes that were sent, for the one route that takes a file. */
      body: (limit) => readBody(req, limit),
      address: () => callerAddress(req, config.trustProxy),
      /** One sign-in, sign-up or password try: counted per address and per email. */
      countTry(scope, email) {
        const wait = limiter.hit(`${scope}:address`, ctx.address(), TRIES_PER_ADDRESS, TEN_MINUTES)
          || limiter.hit(`${scope}:email`, email, TRIES_PER_EMAIL, TEN_MINUTES);
        if (wait) throw new HttpError(429, 'rate_limited', 'Too many tries. Wait a little, then try again.', { headers: { 'Retry-After': String(wait) } });
      },
    };
    return ctx;
  }

  async function runRoute(req, res, route, info) {
    info.label = route ? route.path : '(no route)';
    if (!route) throw new HttpError(404, 'not_found', 'There is nothing at this address.');
    const handler = route.methods[req.method];
    if (!handler) {
      throw new HttpError(405, 'method_not_allowed', 'This method is not allowed here.', { headers: { Allow: Object.keys(route.methods).join(', ') } });
    }
    const out = await handler(contextFor(req, res, route.params));
    if (out.status === 204 || out.status === 304) {
      res.writeHead(out.status, { 'Cache-Control': 'no-store', ...out.headers });
      res.end();
    } else if (out.bytes) {
      // Bytes that are sent as they are (the Quran text file): nothing here reads or re-encodes them.
      res.writeHead(out.status || 200, { 'Content-Type': out.type, 'Content-Length': out.bytes.length, 'Cache-Control': 'no-store', ...out.headers });
      res.end(out.bytes);
    } else {
      sendJson(res, out.status || 200, out.body, out.headers);
    }
  }

  async function appApi(req, res, pathname, info) {
    const origin = req.headers.origin;
    const allowed = typeof origin === 'string' && allowedOrigins.has(origin);
    res.setHeader('Vary', 'Origin');
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
    }
    if (req.method === 'OPTIONS') {
      info.label = '(preflight)';
      if (!allowed) throw new HttpError(403, 'forbidden', 'This origin may not call the API.');
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600',
      });
      res.end();
      return;
    }
    await runRoute(req, res, findAppRoute(pathname), info);
  }

  async function adminApi(req, res, pathname, info) {
    // The dashboard only ever calls from its own pages. A change asked for by another site is refused,
    // on top of the cookie being SameSite=Strict.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      const site = req.headers['sec-fetch-site'];
      const from = typeof origin === 'string' ? /^https?:\/\/([^/]+)$/i.exec(origin) : null;
      if ((origin !== undefined && (!from || hostKind(from[1]) !== 'admin')) || (site !== undefined && site !== 'same-origin' && site !== 'none')) {
        info.label = '(other site)';
        throw new HttpError(403, 'forbidden', 'This request did not come from the dashboard.');
      }
    }
    await runRoute(req, res, findAdminRoute(pathname), info);
  }

  /** A path is written to the log only when it is plain file-name text, so no email or token can land there. */
  const safeLabel = (pathname) => (/^[A-Za-z0-9/._-]{1,80}$/.test(pathname) && !/[A-Za-z0-9_-]{32,}/.test(pathname) ? pathname : '(other)');

  async function staticFiles(req, res, pathname, info, kind) {
    info.label = safeLabel(pathname);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
      return;
    }
    const parts = cleanPath(pathname);
    if (parts) {
      if (kind === 'admin') {
        res.setHeader('X-Robots-Tag', 'noindex');
        if (await serveFile(req, res, config.adminDir, parts.length ? parts : ['index.html'], LOCKED_PAGE)) return;
      } else {
        // The server's own small pages first, then the built app.
        const own = parts.length === 1 && parts[0] === 'delete-account' ? ['delete-account.html'] : parts;
        if (own.length && (await serveFile(req, res, config.publicDir, own, LOCKED_PAGE))) return;
        const appPage = { 'Content-Security-Policy': APP_PAGE_CSP };
        // A service worker takes its policy from its own script file, not from the page that registered
        // it. So the app's script files carry the page policy too; otherwise the worker could fetch nothing.
        if (await serveFile(req, res, config.appDir, parts.length ? parts : ['index.html'], appPage, appPage)) return;
        // The app draws its own screens for addresses like /today, so those get its first page.
        // A missing file with an extension (a script, a picture) stays a 404.
        const last = parts.length ? parts[parts.length - 1] : '';
        if (parts.length && !last.includes('.') && (await serveFile(req, res, config.appDir, ['index.html'], appPage))) return;
        if (!parts.length) {
          const body = PLACEHOLDER;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-cache', ...LOCKED_PAGE });
          res.end(req.method === 'HEAD' ? undefined : body);
          return;
        }
      }
    }
    sendText(res, 404, 'Not found');
  }

  async function handle(req, res) {
    const started = performance.now();
    const kind = hostKind(req.headers.host);
    const info = { label: '-' };
    // One line per request: which side, the method, the route, the status, the time taken.
    // Never a body, a token, an email or an address.
    res.once('close', () => {
      const status = res.writableFinished ? res.statusCode : 'cut';
      log(`${new Date().toISOString()} ${kind} ${req.method} ${info.label} ${status} ${Math.round(performance.now() - started)}ms`);
    });
    baseHeaders(res);
    const isApi = (pathname) => (kind === 'app' && under(pathname, '/api')) || (kind === 'admin' && under(pathname, '/admin/api'));
    const pathname = pathOf(req.url);
    try {
      sweep();
      if (pathname === null) throw new HttpError(400, 'bad_request', 'The address is not valid.');
      if (kind === 'app' && under(pathname, '/api')) await appApi(req, res, pathname, info);
      else if (kind === 'admin' && under(pathname, '/admin/api')) await adminApi(req, res, pathname, info);
      // Each side's API exists on its own host only. On the other host, and on any other name, there is nothing.
      else if (kind === 'other' || under(pathname, '/api') || under(pathname, '/admin/api')) sendText(res, 404, 'Not found');
      else await staticFiles(req, res, pathname, info, kind);
    } catch (err) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        if (pathname !== null && !isApi(pathname)) sendText(res, err.status, err.message, err.headers);
        else sendJson(res, err.status, { error: err.code, message: err.message, ...err.body }, err.headers);
        return;
      }
      // The caller learns only that it failed. The log gets where it failed, without the message,
      // because a message can carry a piece of what was sent.
      const where = String(err && err.stack ? err.stack : '').split('\n').filter((line) => line.trimStart().startsWith('at ')).slice(0, 3).map((line) => line.trim()).join(' | ');
      log(`${new Date().toISOString()} error ${info.label} ${err && err.name ? err.name : 'Error'} ${err && err.code ? err.code : ''} ${where}`);
      sendJson(res, 500, { error: 'server_error', message: 'Something went wrong on the server.' });
    }
  }

  // A slow phone gets a minute to send a backup; a caller that sends nothing is dropped sooner.
  const server = http.createServer({ requestTimeout: 60000, headersTimeout: 15000, keepAliveTimeout: 5000 }, (req, res) => {
    handle(req, res).catch(() => res.destroy());
  });

  let closing = null;
  return {
    server,
    db: store.db,
    store,
    config,
    /** Stops the server and closes the database. Safe to call twice. */
    close() {
      closing ??= new Promise((resolve) => {
        const done = () => {
          try {
            store.db.close();
          } catch {
            // Already closed.
          }
          resolve();
        };
        if (!server.listening) return done();
        server.close(done);
        server.closeAllConnections();
      });
      return closing;
    },
  };
}
