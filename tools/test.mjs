// Bundles each test with esbuild (so JSON and app imports resolve as in the real build), then runs Node's test runner.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outdir = path.join(root, '.test-build');
fs.rmSync(outdir, { recursive: true, force: true });
const entries = fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.js')).map((f) => path.join(root, 'test', f));
await build({
  entryPoints: entries,
  bundle: true,
  platform: 'node',
  format: 'esm',
  outdir,
  outExtension: { '.js': '.mjs' },
  loader: { '.json': 'json' },
  alias: { '#shell': path.join(root, 'src/shell/none.js') },
  // jsdom (the simulated browser of test/account-dom.test.js) is loaded from node_modules, not bundled.
  external: ['node:*', 'jsdom'],
  // The tests that call the server give their own address or their own fetch; this one is never called.
  define: { __VERSION__: '"test"', __TARGET__: '"web"', __SUPPORT_URL__: '""', __ANDROID_FILE__: '""', __HAS_QURAN__: 'true', __API_URL__: '"https://wirdi.invalid"', __HAS_NETWORK__: 'true' },
  logLevel: 'warning',
});
const files = fs.readdirSync(outdir).filter((f) => f.endsWith('.mjs')).map((f) => path.join(outdir, f));
const run = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', env: { ...process.env, TZ: process.env.TZ || 'Africa/Casablanca' } });
process.exit(run.status ?? 1);
