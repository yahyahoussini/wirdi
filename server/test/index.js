// Node 24 takes `node --test server/test` as "run this folder as one file", which lands here.
// So this file loads every test file. (`node --test "server/test/*.test.js"` runs them one by one instead.)
import fs from 'node:fs';

for (const name of fs.readdirSync(import.meta.dirname).sort()) {
  if (name.endsWith('.test.js')) await import(`./${name}`);
}
