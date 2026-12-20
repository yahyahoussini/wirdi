// What the server answers to whom: the two host names, other web origins, the headers on every answer,
// and the files it serves (and refuses to serve).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { startApp, APP, ADMIN } from './helpers.js';
import { APP_PAGE_CSP, PAGE_CSP } from '../src/static.js';

describe('host separation', () => {
  let s;
  before(async () => {
    s = await startApp();
  });
  after(() => s.close());

  it('serves /api on the app host only', async () => {
    assert.equal((await s.call('GET', '/api/v1/health', { host: 'app' })).status, 200);
    assert.equal((await s.call('GET', '/api/v1/health', { host: `${APP}:8787` })).status, 200, 'the same host with a port');
    assert.equal((await s.call('GET', '/api/v1/health', { host: APP.toUpperCase() })).status, 200, 'host names have no case');
    const onAdmin = await s.call('GET', '/api/v1/health', { host: 'admin' });
    assert.equal(onAdmin.status, 404);
    assert.equal(onAdmin.text.includes('ok'), false);
    assert.equal((await s.call('POST', '/api/v1/sessions', { host: 'admin', body: { email: 'a@example.com', authKey: 'a'.repeat(64), platform: 'web' } })).status, 404);
    assert.equal((await s.call('POST', '/api/v1/pulse', { host: 'admin', body: {} })).status, 404);
  });

  it('serves /admin/api and the dashboard on the admin host only', async () => {
    assert.equal((await s.call('GET', '/admin/api/me', { host: 'admin' })).status, 401);
    const onApp = await s.call('GET', '/admin/api/me', { host: 'app' });
    assert.equal(onApp.status, 404);
    assert.equal((await s.call('POST', '/admin/api/login', { host: 'app', body: { email: 'a@example.com', password: 'x'.repeat(12) } })).status, 404);

    const dashboard = await s.call('GET', '/', { host: 'admin' });
    assert.equal(dashboard.status, 200);
    assert.match(dashboard.text, /<title>Wirdi admin<\/title>/);
    assert.equal((await s.call('GET', '/app.js', { host: 'admin' })).status, 200);
    assert.equal((await s.call('GET', '/style.css', { host: 'admin' })).status, 200);
    const appHome = await s.call('GET', '/', { host: 'app' });
    assert.equal(appHome.text.includes('Wirdi admin'), false);
    assert.equal((await s.call('GET', '/style.css', { host: 'app' })).status, 404);
  });

  it('keeps the app host pages off the admin host', async () => {
    assert.equal((await s.call('GET', '/delete-account', { host: 'app' })).status, 200);
    assert.equal((await s.call('GET', '/kdf.js', { host: 'app' })).status, 200);
    assert.equal((await s.call('GET', '/delete-account', { host: 'admin' })).status, 404);
    assert.equal((await s.call('GET', '/kdf.js', { host: 'admin' })).status, 404);
  });

  it('answers 404 to every other host name, and to no host name', async () => {
    for (const host of ['evil.example', `x.${APP}`, `${APP}.evil.example`, 'localhost', '127.0.0.1', `${ADMIN}x`, '']) {
      for (const target of ['/', '/api/v1/health', '/admin/api/me', '/delete-account', '/kdf.js']) {
        const res = await s.call('GET', target, { host });
        assert.equal(res.status, 404, `${host || '(empty)'} ${target}`);
        assert.equal(res.text, 'Not found');
      }
    }
  });

  it('answers 404 or 405 for unknown paths and methods, as JSON on the API', async () => {
    const missing = await s.call('GET', '/api/v1/nothing');
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error, 'not_found');
    assert.equal((await s.call('GET', '/api/v1/health/')).status, 404);
    assert.equal((await s.call('GET', '/api/v1/../v1/health')).status, 404);
    const method = await s.call('PUT', '/api/v1/health');
    assert.equal(method.status, 405);
    assert.equal(method.json.error, 'method_not_allowed');
    assert.equal(method.headers.allow, 'GET');
    assert.equal((await s.call('GET', '/admin/api/nothing', { host: 'admin' })).status, 404);
    assert.equal((await s.call('POST', '/delete-account', { body: {} })).status, 405);
  });
});

describe('request bodies', () => {
  let s;
  before(async () => {
    s = await startApp();
  });
  after(() => s.close());

  const post = (raw, type = 'application/json') => s.call('POST', '/api/v1/accounts/salt', { raw, headers: type ? { 'Content-Type': type } : {} });

  it('answers 400 to JSON that does not parse or is not an object', async () => {
    for (const raw of ['{', '{"email": }', 'email=a@example.com', '[1,2]', '"text"', 'null', '42', '['.repeat(60000)]) {
      const res = await post(raw);
      assert.equal(res.status, 400, raw.slice(0, 20));
      assert.equal(res.json.error, 'bad_request');
      // The message is ours: it repeats nothing of what was sent and nothing from inside the server.
      assert.equal(/Unexpected|token|position|SyntaxError|at /.test(res.json.message), false, res.json.message);
    }
    assert.equal((await post('')).status, 400);
  });

  it('wants bodies labelled as JSON', async () => {
    assert.equal((await post('{"email":"a@example.com"}', 'application/json; charset=utf-8')).status, 200);
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', '']) {
      const res = await post('{"email":"a@example.com"}', type);
      assert.equal(res.status, 415, type);
      assert.equal(res.json.error, 'bad_request');
    }
  });

  it('answers 413 to a body over 1.5 MB, and over 64 KB where no backup is sent', async () => {
    for (const size of [1.6 * 1024 * 1024, 5 * 1024 * 1024, 70 * 1024]) {
      const res = await post(JSON.stringify({ email: 'a@example.com', pad: 'x'.repeat(size) }));
      assert.equal(res.status, 413, `${size} bytes`);
      assert.equal(res.json.error, 'too_large');
    }
    const under = await post(JSON.stringify({ email: 'a@example.com', pad: 'x'.repeat(60 * 1024), other: [1, { a: 2 }] }));
    assert.equal(under.status, 200, 'unknown fields are ignored');
    assert.deepEqual(Object.keys(under.json), ['salt']);
  });

  it('turns new password checks away (503) while too many are under way, then takes them again', async () => {
    const tries = [];
    for (let i = 0; i < 40; i++) {
      tries.push(s.call('POST', '/api/v1/sessions', { ip: `198.51.${i}.9`, body: { email: `busy${i}@example.com`, authKey: 'c'.repeat(64), platform: 'web' } }));
    }
    const statuses = (await Promise.all(tries)).map((res) => res.status);
    // 32 may run at once. A slow machine may finish a few before the last ones arrive, so the split is not exact.
    assert.ok(statuses.every((status) => status === 401 || status === 503), String(statuses));
    assert.ok(statuses.filter((status) => status === 401).length >= 32);
    assert.ok(statuses.filter((status) => status === 503).length >= 1);
    const after = await s.call('POST', '/api/v1/sessions', { ip: '198.51.99.9', body: { email: 'busy-after@example.com', authKey: 'c'.repeat(64), platform: 'web' } });
    assert.equal(after.status, 401);
  });

  it('never shows a stack trace or an inside message', async () => {
    // A broken database makes a route fail in a way no route expects.
    const broken = await startApp();
    try {
      broken.db.exec('DROP TABLE backups');
      const a = await broken.call('POST', '/api/v1/accounts', {
        body: { email: 'boom@example.com', authKey: 'a'.repeat(64), salt: 'b'.repeat(32), lang: 'en', platform: 'web', consent: true },
      });
      assert.equal(a.status, 500);
      assert.deepEqual(a.json, { error: 'server_error', message: 'Something went wrong on the server.' });
      assert.equal(/backups|sqlite|SQLITE|\.js|at /.test(a.text), false);
      const errorLine = broken.logs.find((line) => / error /.test(line));
      assert.ok(errorLine, 'the failure should be in the log');
      assert.equal(errorLine.includes('boom@example.com'), false);
    } finally {
      await broken.close();
    }
  });
});

describe('other web origins (CORS)', () => {
  let s;
  before(async () => {
    s = await startApp();
  });
  after(() => s.close());

  const allowed = [`https://${APP}`, 'https://localhost', 'capacitor://localhost'];
  const refused = ['https://evil.example', `http://${APP}`, 'http://localhost', 'https://localhost:3000', `https://${ADMIN}`, `https://x.${APP}`, 'null', 'capacitor://evil', '*'];

  it('allows the app host over https, https://localhost and capacitor://localhost', async () => {
    for (const origin of allowed) {
      const res = await s.call('GET', '/api/v1/health', { headers: { Origin: origin } });
      assert.equal(res.status, 200);
      assert.equal(res.headers['access-control-allow-origin'], origin);
      assert.match(res.headers.vary, /Origin/);
      assert.equal(res.headers['access-control-allow-credentials'], undefined);
    }
  });

  it('gives no permission to any other origin, and never "*"', async () => {
    for (const origin of refused) {
      const res = await s.call('GET', '/api/v1/health', { headers: { Origin: origin } });
      assert.equal(res.headers['access-control-allow-origin'], undefined, origin);
      const post = await s.call('POST', '/api/v1/accounts/salt', { headers: { Origin: origin }, body: { email: 'a@example.com' } });
      assert.equal(post.headers['access-control-allow-origin'], undefined, origin);
    }
    const plain = await s.call('GET', '/api/v1/health');
    assert.equal(plain.headers['access-control-allow-origin'], undefined);
  });

  it('answers the preflight of an allowed origin', async () => {
    for (const origin of allowed) {
      const res = await s.call('OPTIONS', '/api/v1/account', { headers: { Origin: origin, 'Access-Control-Request-Method': 'PATCH', 'Access-Control-Request-Headers': 'authorization, content-type' } });
      assert.equal(res.status, 204);
      assert.equal(res.headers['access-control-allow-origin'], origin);
      for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) assert.ok(res.headers['access-control-allow-methods'].split(', ').includes(method), method);
      assert.deepEqual(res.headers['access-control-allow-headers'].toLowerCase().split(', ').sort(), ['authorization', 'content-type']);
      assert.ok(Number(res.headers['access-control-max-age']) > 0);
    }
  });

  it('refuses the preflight of any other origin', async () => {
    for (const origin of refused) {
      const res = await s.call('OPTIONS', '/api/v1/account', { headers: { Origin: origin, 'Access-Control-Request-Method': 'DELETE' } });
      assert.equal(res.status, 403, origin);
      assert.equal(res.headers['access-control-allow-origin'], undefined);
      assert.equal(res.headers['access-control-allow-methods'], undefined);
    }
    assert.equal((await s.call('OPTIONS', '/api/v1/account')).status, 403);
  });

  it('opens the admin API to no other origin at all', async () => {
    for (const origin of [...allowed, `https://${ADMIN}`]) {
      const res = await s.call('GET', '/admin/api/me', { host: 'admin', headers: { Origin: origin } });
      assert.equal(res.headers['access-control-allow-origin'], undefined);
      const pre = await s.call('OPTIONS', '/admin/api/me', { host: 'admin', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } });
      assert.equal(pre.headers['access-control-allow-origin'], undefined);
      assert.notEqual(pre.status, 204);
    }
  });
});

describe('security headers', () => {
  let s;
  before(async () => {
    s = await startApp();
  });
  after(() => s.close());

  it('puts them on every kind of answer', async () => {
    const answers = [
      await s.call('GET', '/api/v1/health'),
      await s.call('GET', '/api/v1/account'),
      await s.call('GET', '/api/v1/nothing'),
      await s.call('POST', '/api/v1/accounts/salt', { raw: '{', headers: { 'Content-Type': 'application/json' } }),
      await s.call('OPTIONS', '/api/v1/account', { headers: { Origin: 'https://localhost' } }),
      await s.call('GET', '/'),
      await s.call('GET', '/delete-account'),
      await s.call('GET', '/kdf.js'),
      await s.call('GET', '/missing.png'),
      await s.call('GET', '/', { host: 'admin' }),
      await s.call('GET', '/admin/api/me', { host: 'admin' }),
      await s.call('GET', '/', { host: 'evil.example' }),
    ];
    for (const res of answers) {
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
      assert.equal(res.headers['x-frame-options'], 'DENY');
      assert.match(res.headers['content-security-policy'], /frame-ancestors 'none'/);
      assert.match(res.headers['strict-transport-security'], /^max-age=\d{7,}/);
    }
  });

  it('gives pages a policy with no inline script', async () => {
    for (const res of [await s.call('GET', '/delete-account'), await s.call('GET', '/', { host: 'admin' }), await s.call('GET', '/')]) {
      assert.match(res.headers['content-type'], /^text\/html/);
      const policy = res.headers['content-security-policy'];
      assert.match(policy, /default-src 'self'/);
      assert.match(policy, /frame-ancestors 'none'/);
      assert.equal(/unsafe-inline|unsafe-eval|\*|https?:/.test(policy), false, policy);
      assert.equal(/script-src/.test(policy), false, 'scripts fall under default-src: this host only');
    }
    // Data answers may load nothing.
    assert.match((await s.call('GET', '/api/v1/health')).headers['content-security-policy'], /default-src 'none'/);
    assert.equal((await s.call('GET', '/api/v1/health')).headers['cache-control'], 'no-store');
  });

  it('keeps every script and style of its own pages in files', () => {
    const here = path.join(import.meta.dirname, '..');
    for (const file of ['public/delete-account.html', 'public-admin/index.html']) {
      const html = fs.readFileSync(path.join(here, file), 'utf8');
      for (const tag of html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g) || []) {
        assert.match(tag, /^<script [^>]*src="[^"]+"[^>]*><\/script>$/, `${file}: ${tag.slice(0, 60)}`);
      }
      assert.ok(/<script /.test(html));
      assert.equal(/<style\b|\sstyle=|\son[a-z]+=|javascript:/i.test(html), false, `${file} has inline code or style`);
      assert.equal(/https?:\/\//.test(html), false, `${file} loads from another site`);
    }
    // The dashboard never builds HTML from text.
    const js = fs.readFileSync(path.join(here, 'public-admin/app.js'), 'utf8') + fs.readFileSync(path.join(here, 'public/delete-account.js'), 'utf8');
    assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(js), false);
  });

  it('leaves Strict-Transport-Security off without a proxy in front', async () => {
    const direct = await startApp({ trustProxy: false });
    try {
      const res = await direct.call('GET', '/api/v1/health');
      assert.equal(res.headers['strict-transport-security'], undefined);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
    } finally {
      await direct.close();
    }
  });

  it('says on the dashboard that it cannot show what a person prays or reads', () => {
    const js = fs.readFileSync(path.join(import.meta.dirname, '..', 'public-admin/app.js'), 'utf8');
    assert.match(js, /cannot show what a person prays or reads/);
    assert.match(js, /the server does not hold them/);
  });
});

describe('static files', () => {
  let s;
  let appDir;
  let outside;
  before(async () => {
    outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wirdi-outside-'));
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP-SECRET-OUTSIDE');
    appDir = path.join(outside, 'web');
    fs.mkdirSync(path.join(appDir, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(appDir, '.well-known'));
    fs.writeFileSync(path.join(appDir, 'index.html'), '<!doctype html><title>Wirdi</title><div id="app"></div><script src="app.js"></script>');
    fs.writeFileSync(path.join(appDir, 'app.js'), 'console.log("app");');
    fs.writeFileSync(path.join(appDir, 'app.css'), 'body{}');
    fs.writeFileSync(path.join(appDir, 'assets', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    fs.writeFileSync(path.join(appDir, 'assets', 'data.json'), '{}');
    fs.writeFileSync(path.join(appDir, 'empty.txt'), '');
    fs.writeFileSync(path.join(appDir, '.env'), 'HIDDEN=1');
    fs.writeFileSync(path.join(appDir, '.well-known', 'assetlinks.json'), '[]');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(appDir, 'link.txt'));
    s = await startApp({ appDir });
  });
  after(async () => {
    await s.close();
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it('serves the built app with the right content types', async () => {
    const home = await s.call('GET', '/');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'], /^text\/html; charset=utf-8/);
    assert.match(home.text, /<div id="app">/);
    for (const [target, type] of [['/app.js', 'text/javascript; charset=utf-8'], ['/app.css', 'text/css; charset=utf-8'], ['/assets/icon.svg', 'image/svg+xml'],
      ['/assets/data.json', 'application/json; charset=utf-8'], ['/index.html', 'text/html; charset=utf-8'], ['/.well-known/assetlinks.json', 'application/json; charset=utf-8']]) {
      const res = await s.call('GET', target);
      assert.equal(res.status, 200, target);
      assert.equal(res.headers['content-type'], type);
    }
    assert.equal((await s.call('GET', '/empty.txt')).status, 200);
    assert.equal((await s.call('GET', '/app.js?v=3')).text, 'console.log("app");');
    const head = await s.call('HEAD', '/app.js');
    assert.equal(head.status, 200);
    assert.equal(head.text, '');
    assert.equal(head.headers['content-length'], '19');
  });

  it('lets the app pages use fonts kept as data: in its style sheet, and still no inline script', async () => {
    const policy = (await s.call('GET', '/')).headers['content-security-policy'];
    assert.match(policy, /default-src 'self'/);
    assert.match(policy, /font-src 'self' data:/);
    assert.equal(/unsafe-inline|unsafe-eval|script-src/.test(policy), false);
  });

  it('answers "not changed" when the browser already has the file', async () => {
    const first = await s.call('GET', '/app.js');
    assert.ok(first.headers.etag);
    assert.equal(first.headers['cache-control'], 'no-cache');
    const again = await s.call('GET', '/app.js', { headers: { 'If-None-Match': first.headers.etag } });
    assert.equal(again.status, 304);
    assert.equal(again.text, '');
  });

  it('gives the first page for app addresses without an extension, and 404 for missing files', async () => {
    for (const target of ['/today', '/settings/reminders', '/quran/12']) {
      const res = await s.call('GET', target);
      assert.equal(res.status, 200, target);
      assert.match(res.text, /<div id="app">/);
    }
    for (const target of ['/missing.js', '/assets/missing.png', '/app.js.map', '/favicon.ico']) {
      const res = await s.call('GET', target);
      assert.equal(res.status, 404, target);
      assert.equal(res.text.includes('<div id="app">'), false);
    }
  });

  it('refuses every way of climbing out of the folder', async () => {
    const tries = [
      '/../secret.txt', '/../../secret.txt', '/assets/../../secret.txt', '/%2e%2e/secret.txt', '/%2E%2E/%2E%2E/secret.txt',
      '/..%2fsecret.txt', '/assets/..%2f..%2fsecret.txt', '/..%5csecret.txt', '/assets/..\\..\\secret.txt', '/%2e%2e%2fsecret.txt',
      '/....//secret.txt', '/./../secret.txt', '/assets/%00/../../secret.txt', '/..', '/../', '/%2e%2e', '/../../../../../../etc/passwd',
      '/..%2f..%2f..%2f..%2fetc%2fpasswd', '//etc/passwd', '/%c0%ae%c0%ae/secret.txt', '/%', '/link.txt', '/.env', '/assets/../.env',
    ];
    for (const target of tries) {
      for (const host of ['app', 'admin']) {
        const res = await s.call('GET', target, { host });
        assert.equal(res.text.includes('TOP-SECRET-OUTSIDE'), false, `${host} ${target} leaked the file`);
        assert.equal(res.text.includes('root:'), false, `${host} ${target} leaked /etc/passwd`);
        assert.equal(res.text.includes('HIDDEN=1'), false, `${host} ${target} leaked a hidden file`);
        assert.ok([400, 404].includes(res.status), `${host} ${target} gave ${res.status}`);
      }
    }
  });

  it('refuses the same climbs out of its own page folders', async () => {
    for (const target of ['/../src/main.js', '/..%2fsrc%2fmain.js', '/../package.json', '/%2e%2e/package.json', '/../../README.md']) {
      for (const host of ['app', 'admin']) {
        const res = await s.call('GET', target, { host });
        assert.ok([400, 404].includes(res.status), `${host} ${target} gave ${res.status}`);
        assert.equal(/createApp|wirdi-server|# Wirdi/.test(res.text), false);
      }
    }
  });

  it('serves the delete-account page and its files next to the app', async () => {
    const page = await s.call('GET', '/delete-account');
    assert.equal(page.status, 200);
    assert.match(page.text, /Delete your Wirdi account/);
    assert.match(page.headers['content-type'], /^text\/html/);
    for (const target of ['/delete-account.js', '/delete-account.css', '/kdf.js']) assert.equal((await s.call('GET', target)).status, 200, target);
    assert.match((await s.call('GET', '/kdf.js')).text, /export async function deriveKeys/);
  });
});

describe('the installable app: the Android package, the manifest and the service worker', () => {
  let s;
  let appDir;
  // Random bytes behind a zip header: enough to tell whether they arrive untouched.
  const apk = Buffer.concat([Buffer.from('PK\u0003\u0004'), randomBytes(70000)]);
  before(async () => {
    appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wirdi-install-'));
    fs.mkdirSync(path.join(appDir, 'download'));
    fs.mkdirSync(path.join(appDir, 'assets'));
    fs.writeFileSync(path.join(appDir, 'index.html'), '<!doctype html><title>Wirdi</title><link rel="manifest" href="manifest.webmanifest"><div id="app"></div><script src="assets/app.js"></script>');
    fs.writeFileSync(path.join(appDir, 'assets', 'app.js'), 'navigator.serviceWorker.register("/sw.js");');
    fs.writeFileSync(path.join(appDir, 'sw.js'), 'self.addEventListener("fetch", () => {});');
    fs.writeFileSync(path.join(appDir, 'assets', 'worker.mjs'), 'export {};');
    fs.writeFileSync(path.join(appDir, 'manifest.webmanifest'), JSON.stringify({ name: 'Wirdi', start_url: '/', display: 'standalone' }));
    fs.writeFileSync(path.join(appDir, 'download', 'wirdi.apk'), apk);
    fs.writeFileSync(path.join(appDir, 'download', 'Wirdi-1.0.0.APK'), apk);
    s = await startApp({ appDir });
  });
  after(async () => {
    await s.close();
    fs.rmSync(appDir, { recursive: true, force: true });
  });

  it('serves an .apk as an Android package to save, with its bytes untouched', async () => {
    for (const target of ['/download/wirdi.apk', '/download/Wirdi-1.0.0.APK']) {
      const res = await s.call('GET', target);
      assert.equal(res.status, 200, target);
      assert.equal(res.headers['content-type'], 'application/vnd.android.package-archive');
      assert.equal(res.headers['content-disposition'], 'attachment');
      assert.equal(res.headers['content-length'], String(apk.length));
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.bytes.equals(apk), true, 'the package changed on the way');
    }
    const head = await s.call('HEAD', '/download/wirdi.apk');
    assert.equal(head.status, 200);
    assert.equal(head.headers['content-disposition'], 'attachment');
    assert.equal(head.headers['content-length'], String(apk.length));
    assert.equal(head.bytes.length, 0);
    const first = await s.call('GET', '/download/wirdi.apk');
    assert.equal((await s.call('GET', '/download/wirdi.apk', { headers: { 'If-None-Match': first.headers.etag } })).status, 304);
    // Only files of the app's folder: nothing is offered on the admin host, and a missing package is a 404.
    assert.equal((await s.call('GET', '/download/wirdi.apk', { host: 'admin' })).status, 404);
    assert.equal((await s.call('GET', '/download/other.apk')).status, 404);
    // No other kind of file is pushed as a download.
    for (const target of ['/', '/sw.js', '/manifest.webmanifest', '/assets/app.js']) assert.equal((await s.call('GET', target)).headers['content-disposition'], undefined, target);
  });

  it('serves a .webmanifest as application/manifest+json', async () => {
    const res = await s.call('GET', '/manifest.webmanifest');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'application/manifest+json');
    assert.equal(res.json.name, 'Wirdi');
  });

  it('sends the app page a policy that lets it register a service worker from its own origin and load its own manifest', async () => {
    const policy = (await s.call('GET', '/')).headers['content-security-policy'];
    assert.equal(policy, "default-src 'self'; font-src 'self' data:; img-src 'self' data:; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'");
    assert.equal(policy, APP_PAGE_CSP);
    const parts = Object.fromEntries(policy.split('; ').map((part) => [part.split(' ')[0], part.split(' ').slice(1)]));
    // A browser asks worker-src for a service worker and manifest-src for the manifest; with neither
    // written (and no child-src or script-src in between), both fall back to default-src.
    for (const name of ['worker-src', 'child-src', 'script-src', 'manifest-src', 'connect-src']) assert.equal(parts[name], undefined, `${name} would take the place of default-src`);
    assert.deepEqual(parts['default-src'], ["'self'"]);
    // The worker's file is a script of this host, served as a script.
    const worker = await s.call('GET', '/sw.js');
    assert.equal(worker.status, 200);
    assert.equal(worker.headers['content-type'], 'text/javascript; charset=utf-8');
    // A changed worker must be seen at once: the browser asks each time.
    assert.equal(worker.headers['cache-control'], 'no-cache');
  });

  it('sends the same policy with the app\'s script files, because a worker lives by the policy of its own file', async () => {
    // With "default-src 'none'" on sw.js the page could register the worker, but the worker itself
    // could fetch nothing: not the app's files to keep for offline use, not the API.
    for (const target of ['/sw.js', '/assets/app.js', '/assets/worker.mjs']) {
      const policy = (await s.call('GET', target)).headers['content-security-policy'];
      assert.equal(policy, APP_PAGE_CSP, target);
      assert.equal(/unsafe-inline|unsafe-eval|\*|https?:/.test(policy), false);
    }
    // Everything that is no page and no script of the app stays locked: it may load nothing.
    for (const target of ['/manifest.webmanifest', '/download/wirdi.apk', '/api/v1/health', '/missing.js']) {
      assert.match((await s.call('GET', target)).headers['content-security-policy'], /^default-src 'none'/, target);
    }
    // The server's own scripts (the delete page's, the dashboard's) start no worker and keep the locked policy.
    assert.match((await s.call('GET', '/kdf.js')).headers['content-security-policy'], /^default-src 'none'/);
    assert.match((await s.call('GET', '/app.js', { host: 'admin' })).headers['content-security-policy'], /^default-src 'none'/);
    // And the server's own pages keep theirs, which has no data: addresses at all.
    assert.equal((await s.call('GET', '/delete-account')).headers['content-security-policy'], PAGE_CSP);
    assert.equal((await s.call('GET', '/', { host: 'admin' })).headers['content-security-policy'], PAGE_CSP);
  });
});

describe('without a built web app', () => {
  it('still serves the API, the delete page and a one-line page at "/"', async () => {
    const s = await startApp();
    try {
      const home = await s.call('GET', '/');
      assert.equal(home.status, 200);
      assert.match(home.headers['content-type'], /^text\/html/);
      assert.match(home.text, /Wirdi server is running/);
      assert.equal(home.text.split('\n').length, 1);
      assert.equal((await s.call('GET', '/api/v1/health')).status, 200);
      assert.equal((await s.call('GET', '/delete-account')).status, 200);
      assert.equal((await s.call('GET', '/today')).status, 404);
      assert.equal((await s.call('GET', '/app.js')).status, 404);
    } finally {
      await s.close();
    }
  });
});
