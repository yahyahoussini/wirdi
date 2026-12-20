// Shared by the account tests: a stand-in for the Wirdi server that follows server/README.md,
// reached through a fake fetch, and a stand-in for the browser's localStorage.
// (The name does not end in .test.js, so tools/test.mjs bundles it into the tests that import it.)

/** A localStorage made of a Map. Installed as the global one, so the app code finds it. */
export function installStorage() {
  const map = new Map();
  const storage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
    keys: () => [...map.keys()],
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  return storage;
}

const HEX64 = /^[0-9a-f]{64}$/;
const HEX32 = /^[0-9a-f]{32}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const whole = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/**
 * `server.fetch` goes where the app expects fetch. `server.calls` lists every request as
 * { method, path, body, auth }. `server.next(status, body, headers)` prepares the answer to the
 * next request; `server.offline = true` makes every request fail like a dead connection.
 * `server.offers` is what it says it offers (ALLOW_SIGNUP and ALLOW_SHARING of the README); it holds
 * no Quran text and no facts (test/content-helpers.js has a stand-in for those).
 */
export function fakeServer({ today = '2026-12-20' } = {}) {
  const accounts = new Map();
  const tokens = new Map();
  const calls = [];
  let prepared = null;
  let count = 0;

  const err = (status, error, extra = {}, headers = {}) => ({ status, body: { error, message: 'A plain message.', ...extra }, headers });
  const view = (a) => ({
    id: a.id, email: a.email, createdDay: today, lang: a.lang, platform: a.platform, shareProgress: a.share,
    backup: a.backup ? { version: a.backup.version, bytes: a.backup.data.length, at: a.backup.at } : null,
  });
  const open = (a) => {
    const token = `token-${++count}-${'x'.repeat(30)}`;
    tokens.set(token, a.email);
    return token;
  };

  function route(method, path, body, auth) {
    const b = body || {};
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const me = tokens.has(token) ? accounts.get(tokens.get(token)) : null;
    const key = `${method} ${path}`;

    // Open to everyone: no token is read for these.
    if (key === 'GET content') return { status: 200, body: { quran: null, facts: { version: 0, count: 0 }, signup: server.offers.signup, sharing: server.offers.sharing } };
    if (key === 'GET content/facts') return { status: 200, body: { version: 0, facts: [] } };
    if (key === 'GET content/quran') return err(404, 'not_found');
    if (key === 'POST accounts/salt') return { status: 200, body: { salt: accounts.has(b.email) ? accounts.get(b.email).salt : 'f'.repeat(32) } };
    if (key === 'POST accounts') {
      if (!server.offers.signup) return err(403, 'signup_closed');
      if (!HEX64.test(b.authKey) || !HEX32.test(b.salt) || b.consent !== true) return err(400, 'bad_request');
      if (b.shareProgress === true && b.shareConsent !== true) return err(400, 'bad_request');
      if (b.shareProgress === true && !server.offers.sharing) return err(403, 'sharing_closed');
      if (accounts.has(b.email)) return err(409, 'conflict');
      const a = { id: `id${++count}`, email: b.email, authKey: b.authKey, salt: b.salt, lang: b.lang, platform: b.platform, status: 'active', share: b.shareProgress === true, backup: null, progress: new Map(), streak: 0 };
      accounts.set(a.email, a);
      return { status: 201, body: { token: open(a), account: view(a) } };
    }
    if (key === 'POST sessions') {
      const a = accounts.get(b.email);
      if (!a || a.authKey !== b.authKey) return err(401, 'unauthorized');
      if (a.status !== 'active') return err(403, 'disabled');
      a.platform = b.platform;
      return { status: 200, body: { token: open(a), account: view(a) } };
    }
    if (key === 'POST pulse') return { status: 204 };
    if (!['DELETE sessions/current', 'GET account', 'PATCH account', 'DELETE account', 'GET backup', 'PUT backup', 'PUT progress'].includes(key)) return err(404, 'not_found');
    if (!me) return err(401, 'unauthorized');

    if (key === 'DELETE sessions/current') {
      tokens.delete(token);
      return { status: 204 };
    }
    if (key === 'GET account') return { status: 200, body: { account: view(me) } };
    if (key === 'PATCH account') {
      if (b.shareProgress === true) {
        if (b.shareConsent !== true) return err(400, 'bad_request');
        if (!server.offers.sharing) return err(403, 'sharing_closed');
        me.share = true;
      } else if (b.shareProgress === false) {
        me.share = false;
        me.progress.clear();
        me.streak = 0;
      } else if (b.authKey !== undefined || b.newAuthKey !== undefined) {
        if (!HEX64.test(b.newAuthKey) || !HEX32.test(b.newSalt)) return err(400, 'bad_request');
        if (b.authKey !== me.authKey) return err(403, 'wrong_key');
        me.authKey = b.newAuthKey;
        me.salt = b.newSalt;
        // Every other sign-in of this account ends.
        for (const [other, email] of tokens) if (email === me.email && other !== token) tokens.delete(other);
      } else if (b.lang !== undefined) me.lang = b.lang;
      else return err(400, 'bad_request');
      return { status: 200, body: { account: view(me) } };
    }
    if (key === 'DELETE account') {
      if (b.authKey !== me.authKey) return err(403, 'wrong_key');
      accounts.delete(me.email);
      for (const [other, email] of tokens) if (email === me.email) tokens.delete(other);
      return { status: 204 };
    }
    if (key === 'GET backup') {
      if (!me.backup) return err(404, 'not_found');
      return { status: 200, body: { version: me.backup.version, at: me.backup.at, data: me.backup.data } };
    }
    if (key === 'PUT backup') {
      if (typeof b.data !== 'string' || !b.data || !Number.isInteger(b.baseVersion)) return err(400, 'bad_request');
      const current = me.backup ? me.backup.version : 0;
      if (b.baseVersion !== current) return err(409, 'conflict', { version: current });
      me.backup = { version: current + 1, at: today, data: b.data };
      return { status: 200, body: { version: current + 1, at: today } };
    }
    // PUT progress
    if (!server.offers.sharing) return err(403, 'sharing_closed');
    if (!me.share) return err(403, 'sharing_off');
    const fine = whole(b.streak, 0, 100000) && Array.isArray(b.days) && b.days.length <= 62 && b.days.every((d) =>
      DAY.test(d.day) && whole(d.prayers, 0, 5) && whole(d.onTime, 0, d.prayers) && whole(d.pages, 0, 60) && whole(d.adhkar, 0, 12) && whole(d.tasbih, 0, 100000));
    if (!fine) return err(400, 'bad_request');
    for (const d of b.days) me.progress.set(d.day, d);
    me.streak = b.streak;
    return { status: 204 };
  }

  const server = {
    accounts,
    tokens,
    calls,
    offline: false,
    offers: { signup: true, sharing: true },
    today,
    next(status, body, headers = {}) {
      prepared = { status, body, headers };
    },
    /** The requests made since the last time this was asked, as "METHOD path". */
    took() {
      return calls.splice(0).map((c) => `${c.method} ${c.path}`);
    },
    async fetch(url, init = {}) {
      const path = new URL(url).pathname.replace(/^\/api\/v1\//, '');
      const headers = init.headers || {};
      const body = init.body === undefined ? undefined : JSON.parse(init.body);
      calls.push({ method: init.method, path, body, auth: headers.Authorization || '', headers, url: String(url), text: init.body || '' });
      if (server.offline) throw new TypeError('fetch failed');
      const out = prepared || route(init.method, path, body, headers.Authorization || '');
      prepared = null;
      return {
        status: out.status,
        ok: out.status >= 200 && out.status < 300,
        headers: { get: (name) => (out.headers && out.headers[name]) || null },
        async json() {
          if (out.body === undefined || typeof out.body === 'string') throw new SyntaxError('not JSON');
          return JSON.parse(JSON.stringify(out.body));
        },
      };
    },
  };
  return server;
}
