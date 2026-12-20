// Talks to the Wirdi server (server/README.md has the contract): the optional account, and what
// the server holds for every phone (the Quran text, the daily facts). Every failure comes back as
// an ApiError with a short code, so the screens can say it in plain words and never show a raw error.
import { BUILD } from '../build-info.js';

/** `code` is one of the server's error codes, or 'network' when no usable answer came. */
export class ApiError extends Error {
  constructor(code, { status = 0, version = 0, retryAfter = 0 } = {}) {
    super(code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    /** With 'conflict' on a backup: the version the server holds. */
    this.version = version;
    /** Seconds to wait, when the server said so. */
    this.retryAfter = retryAfter;
  }
}

const SERVER_CODES = new Set([
  'bad_request', 'unauthorized', 'disabled', 'signup_closed', 'sharing_closed', 'wrong_key', 'sharing_off', 'forbidden', 'not_found',
  'method_not_allowed', 'conflict', 'too_large', 'rate_limited', 'server_error', 'busy',
]);
// For an answer without a code we know (a proxy's own error page, say).
const BY_STATUS = { 400: 'bad_request', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 405: 'method_not_allowed', 409: 'conflict', 413: 'too_large', 415: 'bad_request', 429: 'rate_limited', 503: 'busy' };

const header = (res, name) => {
  try {
    return (res.headers && res.headers.get && res.headers.get(name)) || '';
  } catch {
    return '';
  }
};

// A body that is not JSON (a proxy's error page) or breaks off reads as no body.
async function readJson(res) {
  try {
    return typeof res.json === 'function' ? await res.json() : null;
  } catch {
    return null;
  }
}

/**
 * `base` is the server's address without a slash at the end. `fetch` can be replaced (the tests do).
 * A call that gets no answer in `timeoutMs` counts as a network failure.
 */
export function createApi({ base = BUILD.apiUrl, fetch: fetchFn = null, timeoutMs = 30000 } = {}) {
  async function call(method, path, { token = '', body, slow = false } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const stop = typeof AbortController === 'function' ? new AbortController() : null;
    // A whole backup on a weak connection gets twice the time.
    const timer = stop ? setTimeout(() => stop.abort(), slow ? timeoutMs * 2 : timeoutMs) : 0;
    let res;
    let data = null;
    try {
      const doFetch = fetchFn || globalThis.fetch;
      res = await doFetch(`${base}/api/v1/${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        // The token travels in the header only: no cookie is ever sent. (The server marks its answers "no-store".)
        credentials: 'omit',
        signal: stop ? stop.signal : undefined,
      });
      if (res.status !== 204) data = await readJson(res);
    } catch {
      throw new ApiError('network');
    } finally {
      clearTimeout(timer);
    }
    const status = Number(res && res.status) || 0;
    if (status >= 200 && status < 300) {
      if (status === 204) return null;
      // A page that is not ours answered (a Wi-Fi sign-in page, for one): the server was not reached.
      if (!data || typeof data !== 'object') throw new ApiError('network', { status });
      return data;
    }
    const named = data && typeof data.error === 'string' && SERVER_CODES.has(data.error) ? data.error : '';
    const code = named || BY_STATUS[status] || (status >= 500 ? 'server_error' : status ? 'bad_request' : 'network');
    throw new ApiError(code, {
      status,
      version: data && Number.isInteger(data.version) ? data.version : 0,
      retryAfter: Number(header(res, 'Retry-After')) || 0,
    });
  }

  /**
   * The stored Quran file, as the very bytes the server sent: its terms allow exact copies only,
   * so it is not read as text here. It is public and carries no token.
   */
  async function file(path) {
    const stop = typeof AbortController === 'function' ? new AbortController() : null;
    // More than a megabyte on a weak connection gets twice the time.
    const timer = stop ? setTimeout(() => stop.abort(), timeoutMs * 2) : 0;
    let status = 0;
    try {
      const doFetch = fetchFn || globalThis.fetch;
      // The browser may keep the file for a day; it is asked to check with the server first, so that
      // a copy from before the owner's last upload is never handed back as the new one.
      const res = await doFetch(`${base}/api/v1/${path}`, { method: 'GET', headers: { Accept: 'text/plain' }, credentials: 'omit', cache: 'no-cache', signal: stop ? stop.signal : undefined });
      status = Number(res && res.status) || 0;
      if (status >= 200 && status < 300 && typeof res.arrayBuffer === 'function') return await res.arrayBuffer();
    } catch {
      throw new ApiError('network');
    } finally {
      clearTimeout(timer);
    }
    throw new ApiError(BY_STATUS[status] || (status >= 500 ? 'server_error' : 'network'), { status });
  }

  return {
    base,
    // What the server has for every phone, and what it offers. These three carry no token and
    // nothing about the person, with or without an account.
    content: () => call('GET', 'content'),
    facts: () => call('GET', 'content/facts'),
    quranFile: () => file('content/quran'),
    /** The salt the keys of this email are derived with. Says nothing about whether the account exists. */
    salt: (email) => call('POST', 'accounts/salt', { body: { email } }),
    signUp: (fields) => call('POST', 'accounts', { body: fields }),
    signIn: (fields) => call('POST', 'sessions', { body: fields }),
    signOut: (token) => call('DELETE', 'sessions/current', { token }),
    account: (token) => call('GET', 'account', { token }),
    patchAccount: (token, fields) => call('PATCH', 'account', { token, body: fields }),
    deleteAccount: (token, authKey) => call('DELETE', 'account', { token, body: { authKey } }),
    getBackup: (token) => call('GET', 'backup', { token, slow: true }),
    putBackup: (token, data, baseVersion) => call('PUT', 'backup', { token, slow: true, body: { data, baseVersion } }),
    putProgress: (token, summary) => call('PUT', 'progress', { token, body: summary }),
  };
}
