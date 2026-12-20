// Serves files from one folder and never from outside it.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.map': 'application/json; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
};

// Files a browser should save, not show: the Android app package the site offers for download.
const DOWNLOADS = new Set(['.apk']);
// Files a worker can be started from. The caller may give these a policy of their own (see serveFile).
const SCRIPTS = new Set(['.js', '.mjs']);

// The server's own pages: everything from this host only, scripts from files only, no framing.
export const PAGE_CSP = "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";
// The built app keeps its fonts inside its style sheet as data: addresses, so its pages may also load
// fonts and pictures written that way. Scripts still come from files on this host only.
export const APP_PAGE_CSP = "default-src 'self'; font-src 'self' data:; img-src 'self' data:; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

/**
 * The parts of a request path, or null when it must not be served: a part that climbs out (".."),
 * a hidden file, a backslash, an empty part, or text that does not decode. `.well-known` is the one dot folder allowed,
 * because app links and store checks live there.
 */
export function cleanPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  // An empty part ("//") is no real file address either; refusing it keeps odd spellings from reaching the app's first page.
  if (/[\0\\]/.test(decoded) || decoded.includes('//')) return null;
  const parts = decoded.split('/').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].startsWith('.') && !(i === 0 && parts[i] === '.well-known')) return null;
  }
  return parts;
}

/**
 * Sends the file at `parts` inside `root`. Gives false when there is no such file there, so the caller
 * can try the next place. `pageHeaders` are added when the file is an HTML page, `scriptHeaders` when
 * it is a script (a worker started from a script file lives by the policy sent with that file).
 */
export async function serveFile(req, res, root, parts, pageHeaders = {}, scriptHeaders = {}) {
  const base = path.resolve(root);
  const wanted = path.join(base, ...parts);
  if (!wanted.startsWith(base + path.sep)) return false;
  let file;
  let info;
  try {
    // A link that points outside the folder is not followed.
    const realBase = await fsp.realpath(base);
    file = await fsp.realpath(wanted);
    if (!file.startsWith(realBase + path.sep)) return false;
    info = await fsp.stat(file);
  } catch {
    return false;
  }
  if (!info.isFile()) return false;

  const ext = path.extname(file).toLowerCase();
  const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
  res.setHeader('Content-Type', TYPES[ext] || 'application/octet-stream');
  res.setHeader('ETag', etag);
  // Browsers keep a copy but ask each time whether it changed, so a new build shows at once.
  res.setHeader('Cache-Control', 'no-cache');
  if (ext === '.html') for (const [name, value] of Object.entries(pageHeaders)) res.setHeader(name, value);
  if (SCRIPTS.has(ext)) for (const [name, value] of Object.entries(scriptHeaders)) res.setHeader(name, value);
  if (DOWNLOADS.has(ext)) res.setHeader('Content-Disposition', 'attachment');
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304);
    res.end();
    return true;
  }
  res.setHeader('Content-Length', info.size);
  res.writeHead(200);
  if (req.method === 'HEAD' || info.size === 0) {
    res.end();
    return true;
  }
  try {
    await pipeline(fs.createReadStream(file, { start: 0, end: info.size - 1 }), res);
  } catch {
    res.destroy();
  }
  return true;
}
