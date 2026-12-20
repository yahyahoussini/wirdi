// Starts the real server (server/src/main.js) as its own process for the end-to-end tests, on a
// free port and with its own empty data folder. The server needs Node 24.
// (The name does not end in .test.js, so tools/test.mjs bundles it into the tests that import it.)
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

export const ROOT = process.cwd();
// On a machine whose own Node is older, one may sit beside the repository.
const NODE_24 = path.join(ROOT, '..', 'node24', 'node_modules', '.bin', 'node');
export const SERVER_NODE = fs.existsSync(NODE_24) ? NODE_24 : process.execPath;
export const CAN_RUN = SERVER_NODE !== process.execPath || Number(process.versions.node.split('.')[0]) >= 24;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/**
 * A server that is not started yet: register `stop` first, then `await start()`, so that it is
 * stopped also when it starts but never answers. `env` adds settings of the server README.
 * The server tells its two sides apart by the Host header: the app's side is `base` (127.0.0.1),
 * the owner's side is `admin` (localhost), both on the same port.
 */
export function realServer(env = {}) {
  let child = null;
  const server = {
    base: '',
    admin: '',
    dataDir: '',
    /** Everything the server wrote to its log so far. */
    output: '',
    async start() {
      const port = await freePort();
      server.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wirdi-e2e-'));
      server.base = `http://127.0.0.1:${port}`;
      server.admin = `http://localhost:${port}`;
      child = spawn(SERVER_NODE, ['server/src/main.js'], {
        cwd: ROOT,
        env: { ...process.env, PORT: String(port), BIND: '127.0.0.1', WIRDI_DATA: server.dataDir, TRUST_PROXY: '0', APP_HOST: '127.0.0.1', ADMIN_HOST: 'localhost', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout.on('data', (chunk) => { server.output += chunk; });
      child.stderr.on('data', (chunk) => { server.output += chunk; });
      const gone = new Promise((resolve) => child.once('exit', resolve));
      for (let i = 0; i < 100; i++) {
        if (child.exitCode !== null) break;
        try {
          const res = await fetch(`${server.base}/api/v1/health`);
          if (res.ok) return;
        } catch {}
        await Promise.race([gone, new Promise((r) => setTimeout(r, 100))]);
      }
      throw new Error(`The server did not start.\n${server.output}`);
    },
    /**
     * Makes an admin on the command line, as the server README says, and signs in on the owner's
     * side. Resolves a fetch for that side (`owner('/admin/api/…', init)`), or null when the
     * server has no such side yet.
     */
    async signInOwner(email = 'owner@example.com', password = 'an owner pass phrase 1') {
      const made = spawnSync(SERVER_NODE, ['server/src/cli.js', 'admin:create', email], {
        cwd: ROOT,
        env: { ...process.env, WIRDI_DATA: server.dataDir, WIRDI_ADMIN_PASSWORD: password },
        encoding: 'utf8',
      });
      if (made.status !== 0) return null;
      const login = await fetch(`${server.admin}/admin/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
      const cookie = (login.headers.getSetCookie ? login.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
      if (login.status !== 204 || !cookie) return null;
      return (route, init = {}) => fetch(`${server.admin}${route}`, { ...init, headers: { ...(init.headers || {}), Cookie: cookie } });
    },
    async stop() {
      if (child && child.exitCode === null && child.signalCode === null) {
        const gone = new Promise((resolve) => child.once('exit', resolve));
        child.kill('SIGTERM');
        const slow = setTimeout(() => child.kill('SIGKILL'), 5000);
        await gone;
        clearTimeout(slow);
      }
      if (server.dataDir) fs.rmSync(server.dataDir, { recursive: true, force: true });
    },
  };
  return server;
}
