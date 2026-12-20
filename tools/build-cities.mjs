// Builds src/content/cities.json: a compact offline list for the manual city search
// and for naming a GPS position. Source: all-the-cities (GeoNames data).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const all = require('all-the-cities');
const ma = JSON.parse(fs.readFileSync(new URL('../src/content/cities-ma.json', import.meta.url), 'utf8'));

const keep = all.filter((c) => c.population >= 100000 || (c.country === 'MA' && c.population >= 15000));
keep.sort((a, b) => b.population - a.population);
const r3 = (n) => Math.round(n * 1000) / 1000;
const out = keep.map((c) => [c.name, c.country, r3(c.loc.coordinates[1]), r3(c.loc.coordinates[0])]);

// Make sure every city the first Wirdi offered is still there.
const near = (a, b, c, d) => Math.abs(a - c) < 0.2 && Math.abs(b - d) < 0.2;
let added = 0;
for (const m of ma) {
  if (!out.some((c) => c[1] === 'MA' && near(c[2], c[3], m.lat, m.lon))) {
    out.push([m.name, 'MA', r3(m.lat), r3(m.lon)]);
    added += 1;
  }
}
fs.writeFileSync(new URL('../src/content/cities.json', import.meta.url), JSON.stringify(out) + '\n');
console.log(`cities: ${out.length} (added from Wirdi 1: ${added}), bytes: ${JSON.stringify(out).length}`);
