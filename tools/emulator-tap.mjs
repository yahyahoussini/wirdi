// Taps the screen element whose text is given, using the emulator's own description of the screen.
//   node tools/emulator-tap.mjs <ui.xml> <text>
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const [file, text] = process.argv.slice(2);
let xml = '';
try {
  xml = fs.readFileSync(file, 'utf8');
} catch {}
const nodes = [...xml.matchAll(/<node [^>]*>/g)].map((m) => m[0]);
const hit = nodes.find((n) => new RegExp(`(text|content-desc)="${text}"`).test(n)) || nodes.find((n) => new RegExp(`(text|content-desc)="[^"]*${text}[^"]*"`).test(n));
if (!hit) {
  console.log(`no element with the text "${text}" in ${file}`);
  process.exit(0);
}
const b = hit.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
if (!b) process.exit(0);
const x = Math.round((Number(b[1]) + Number(b[3])) / 2);
const y = Math.round((Number(b[2]) + Number(b[4])) / 2);
console.log(`tap "${text}" at ${x},${y}`);
execFileSync('adb', ['shell', 'input', 'tap', String(x), String(y)], { stdio: 'inherit' });
