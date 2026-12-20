// Shared by the tests: starts the server on a free port with its own data folder and a clock the test
// can move, and makes calls with a chosen Host header (Node's fetch will not send one).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createApp } from '../src/app.js';

export const APP = 'app.wirdi.test';
export const ADMIN = 'admin.wirdi.test';
export const START = Date.UTC(2026, 11, 20, 10, 0, 0);
export const DAY_MS = 86400000;

export const randomKey = () => randomBytes(32).toString('hex');
export const randomSalt = () => randomBytes(16).toString('hex');

let addressCounter = 0;
/** A caller address nobody else in the test run has used, so the rate limits start clean. */
export const freshAddress = () => {
  addressCounter++;
  return `203.0.${Math.floor(addressCounter / 250)}.${(addressCounter % 250) + 1}`;
};

export async function startApp(options = {}) {
  const dataDir = options.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'wirdi-test-'));
  const clock = { t: START };
  const logs = [];
  const app = createApp({
    dataDir,
    appHost: APP,
    adminHost: ADMIN,
    appDir: path.join(dataDir, 'no-app-here'),
    now: () => clock.t,
    log: (line) => logs.push(line),
    ...options,
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;

  /** One HTTP call. `host` is "app", "admin" or any Host header text. A `body` object is sent as JSON. */
  function call(method, target, { host = 'app', body, raw, token, cookie, ip, headers = {} } = {}) {
    const send = { Host: host === 'app' ? APP : host === 'admin' ? ADMIN : host, ...headers };
    let payload = raw;
    if (body !== undefined) {
      payload = Buffer.from(JSON.stringify(body));
      send['Content-Type'] ??= 'application/json';
    }
    if (payload !== undefined) send['Content-Length'] = Buffer.byteLength(payload);
    if (token) send.Authorization = `Bearer ${token}`;
    if (cookie) send.Cookie = cookie;
    if (ip) send['X-Forwarded-For'] = ip;
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method, path: target, headers: send, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Not JSON: a page or an empty answer.
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      });
      req.on('error', reject);
      req.end(payload);
    });
  }

  /** Makes an account through the API and gives what a phone would hold afterwards. */
  async function signUp(email, extra = {}) {
    const authKey = randomKey();
    const salt = randomSalt();
    const res = await call('POST', '/api/v1/accounts', {
      ip: freshAddress(),
      body: { email, authKey, salt, lang: 'en', platform: 'android', consent: true, ...extra },
    });
    if (res.status !== 201) throw new Error(`sign-up gave ${res.status} ${res.text}`);
    return { email, authKey, salt, token: res.json.token, id: res.json.account.id };
  }

  async function close() {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  return { app, db: app.db, port, call, signUp, clock, logs, dataDir, close };
}
