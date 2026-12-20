// Shared by the tests: starts the server on a free port with its own data folder and a clock the test
// can move, and makes calls with a chosen Host header (Node's fetch will not send one).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createApp } from '../src/app.js';
import { AYAH_COUNTS } from '../src/quran-counts.js';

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

/**
 * Starts a server for one test. `options` go to the server as they are, on top of the test's own data
 * folder and clock: `allowSharing: true` for the tests of shared progress (it is off unless asked for,
 * as on a real server), `allowSignup: false`, `appDir`, `trustProxy`, `now`.
 */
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
          const bytes = Buffer.concat(chunks);
          const text = bytes.toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Not JSON: a page or an empty answer.
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json, bytes });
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

// Words for the stand-in file below. They are made up; none of it is Quran text, and no test holds any.
const FILLER = ['filler', 'stand-in', 'sample', 'made-up', 'words', 'only', 'ünïcode', 'remplissage', '✦'];

/**
 * The lines of a file shaped like the Tanzil "Text (with aya numbers)" download, with filler in the
 * place of every text: 6,236 "sura|aya|text" lines with the right numbers, and a "#" notice that names
 * Tanzil and says what this is. A test changes the lines it wants wrong before it joins them.
 */
export function fillerQuranLines() {
  const ayahs = [];
  AYAH_COUNTS.forEach((count, i) => {
    for (let aya = 1; aya <= count; aya++) {
      ayahs.push(`${i + 1}|${aya}|filler ${FILLER[(i + aya) % FILLER.length]} ${FILLER[(i * 7 + aya * 3) % FILLER.length]} ${i + 1}-${aya}`);
    }
  });
  const notice = [
    '# STAND-IN FILE FOR TESTS. THIS IS NOT THE QURAN TEXT.',
    '#====================================================================',
    '#',
    '#  Every line above is made-up filler in the shape of the Tanzil Project',
    '#  download "Text (with aya numbers)", so that the file check can be tried.',
    '#  The real file comes from tanzil.net and is uploaded unchanged.',
    '#',
    '#====================================================================',
  ];
  return { ayahs, notice };
}

/** The stand-in file as bytes: the ayah lines, two empty lines, the notice. `eol` is the line ending. */
export function fillerQuranFile({ ayahs, notice } = fillerQuranLines(), eol = '\n') {
  return Buffer.from([...ayahs, '', '', ...notice, ''].join(eol), 'utf8');
}
