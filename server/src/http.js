// Small helpers every route uses: errors with a code, reading a JSON body under a size limit,
// and finding the caller's address for the rate limits.
import net from 'node:net';

// The largest body an app route takes (a backup as base64 text), and the much smaller ceiling for every
// other route: their bodies are a few fields, so nobody can make the server hold megabytes before signing in.
// One admin route takes more, with its own limit: the Quran text file (see quran-file.js), read only
// after the admin's session was checked.
export const BODY_LIMIT = 1.5 * 1024 * 1024;
export const SMALL_BODY_LIMIT = 64 * 1024;
// Past its limit a body is no longer kept, only read to its end so the caller gets a clear answer.
// A caller that keeps sending beyond this is cut off.
const READ_ON_LIMIT = 8 * 1024 * 1024;

/** An error that is safe to show: the status, a short code and a plain message. Nothing internal. */
export class HttpError extends Error {
  constructor(status, code, message, { headers, body } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
    this.body = body;
  }
}

export const bad = (message) => new HttpError(400, 'bad_request', message);

export function sendJson(res, status, body, headers) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    // Answers hold tokens and account details: no cache may keep them.
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(text);
}

export function sendText(res, status, text, headers) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(text);
}

/** The path of a request without its query, or null when the address is not a plain path. */
export function pathOf(url) {
  if (typeof url !== 'string' || !url.startsWith('/')) return null;
  const cut = url.search(/[?#]/);
  return cut < 0 ? url : url.slice(0, cut);
}

export function queryOf(url) {
  const cut = url.indexOf('?');
  return new URLSearchParams(cut < 0 ? '' : url.slice(cut + 1));
}

/**
 * Reads the whole body. Past the limit nothing more is kept, but the rest is still read (up to a few
 * megabytes) so the caller gets the "too large" answer instead of a broken connection.
 */
export function readBody(req, limit = SMALL_BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let chunks = [];
    let over = Number(req.headers['content-length']) > limit;
    let settled = false;
    const tooLarge = () => new HttpError(413, 'too_large', 'The request is too large.', { headers: { Connection: 'close' } });
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        over = true;
        chunks = [];
        if (size > READ_ON_LIMIT) {
          finish(reject, tooLarge());
          req.destroy();
        }
        return;
      }
      if (!over) chunks.push(chunk);
    });
    req.on('end', () => (over ? finish(reject, tooLarge()) : finish(resolve, Buffer.concat(chunks))));
    req.on('error', () => finish(reject, bad('The request could not be read.')));
    req.on('close', () => finish(reject, bad('The request was cut off.')));
  });
}

/** The body as a JSON object. An empty body reads as {} so each route says which field is missing. */
export async function readJson(req, limit = SMALL_BODY_LIMIT) {
  const raw = await readBody(req, limit);
  if (!raw.length) return {};
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  // Asking for JSON by name also keeps plain web forms on other sites from posting here.
  if (type !== 'application/json') throw new HttpError(415, 'bad_request', 'Send the body as JSON (Content-Type: application/json).');
  let value;
  try {
    value = JSON.parse(raw.toString('utf8'));
  } catch {
    throw bad('The body is not valid JSON.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw bad('The body must be a JSON object.');
  return value;
}

/**
 * The caller's address, used only as a key for the rate limits and never stored or logged.
 * Behind a proxy it is the last entry of X-Forwarded-For: the one the proxy wrote itself. Earlier
 * entries come from the caller and could be invented.
 */
export function callerAddress(req, trustProxy) {
  let address = req.socket.remoteAddress || '';
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string') {
      const last = forwarded.slice(forwarded.lastIndexOf(',') + 1).trim();
      if (net.isIP(last)) address = last;
    }
  }
  return addressGroup(address);
}

/** IPv4 stays whole. IPv6 is cut to its first 64 bits, because one line or phone often holds all of them. */
export function addressGroup(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (!net.isIPv6(address)) return address;
  const [head, tail] = address.split('%')[0].split('::');
  const first = head ? head.split(':') : [];
  const rest = tail ? tail.split(':') : [];
  const groups = tail === undefined ? first : [...first, ...Array(Math.max(0, 8 - first.length - rest.length)).fill('0'), ...rest];
  return `${groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':')}::/64`;
}
