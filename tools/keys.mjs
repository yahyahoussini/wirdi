// Lists the text keys the source uses: fixed ones, plural ones, and the patterns built at run time.
import fs from 'node:fs';
import path from 'node:path';
const root = new URL('../src/', import.meta.url).pathname;
const files = [];
(function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.js') && !p.includes('/i18n/')) files.push(p);
  }
})(root);
export const fixed = new Set();
export const plural = new Set();
export const patterns = new Set();
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/\bt\(\s*'([^']+)'/g)) fixed.add(m[1]);
  for (const m of src.matchAll(/\btn\(\s*'([^']+)'/g)) plural.add(m[1]);
  for (const m of src.matchAll(/\bt\(\s*`([^`]+)`/g)) patterns.add(m[1]);
  // keys handed around as plain strings, e.g. in tables
  for (const m of src.matchAll(/'((?:prayer|time|tab|set|extra|item|method|school|compass)\.[A-Za-z0-9_.]+)'/g)) fixed.add(m[1]);
}
if (process.argv[1] && process.argv[1].endsWith('keys.mjs')) {
  console.log('fixed', fixed.size, 'plural', plural.size);
  console.log([...fixed].sort().join('\n'));
  console.log('--- plural\n' + [...plural].sort().join('\n'));
  console.log('--- patterns\n' + [...patterns].sort().join('\n'));
}
