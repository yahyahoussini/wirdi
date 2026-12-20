import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { t, tn, setLang, dictionaries, LANGS, locale } from '../src/i18n/index.js';

const SRC = path.join(process.cwd(), 'src');
function sources(dir = SRC, out = []) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) sources(p, out);
    else if (p.endsWith('.js') && !p.includes(`${path.sep}i18n${path.sep}`)) out.push(fs.readFileSync(p, 'utf8'));
  }
  return out;
}
const en = dictionaries.en;
const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');

test('every text key the screens use exists in English', () => {
  const missing = new Set();
  for (const src of sources()) {
    for (const m of src.matchAll(/\bt\(\s*'([^']+)'/g)) if (en[m[1]] === undefined) missing.add(m[1]);
    for (const m of src.matchAll(/\btn\(\s*'([^']+)'/g)) if (en[`${m[1]}.other`] === undefined) missing.add(`${m[1]}.other`);
    for (const m of src.matchAll(/'((?:prayer|time|tab|set|extra|item|method|school|compass)\.[A-Za-z0-9_.]+)'/g)) if (en[m[1]] === undefined) missing.add(m[1]);
  }
  assert.deepEqual([...missing], []);
});

test('keys built at run time are covered', () => {
  const need = [];
  for (const p of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) need.push(`prayer.${p}`);
  for (const x of ['duha', 'rawatib', 'witr', 'tahajjud']) need.push(`extra.${x}`, `extra.${x}.hint`);
  for (const s of ['maliki', 'hanafi', 'shafii', 'hanbali']) need.push(`school.${s}`, `travel.rule.status.${s}`, `travel.rule.stay.${s}`, `travel.rule.combine.${s}`);
  for (const m of ['morocco', 'mwl', 'egyptian', 'karachi', 'ummalqura', 'dubai', 'moonsighting', 'northamerica', 'kuwait', 'qatar', 'singapore', 'tehran', 'turkey']) need.push(`method.${m}`);
  for (const c of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw', 'north']) need.push(`compass.${c}`);
  for (const s of ['adhkar', 'prayer', 'cities', 'fonts', 'code', 'facts', 'quran']) need.push(`sources.${s}.title`, `sources.${s}.text`);
  for (const s of ['none', 'place', 'stays', 'backup', 'internet']) need.push(`privacy.${s}.title`, `privacy.${s}.text`);
  for (const s of ['morning', 'evening', 'sleep']) need.push(`set.${s}`);
  assert.deepEqual(need.filter((k) => en[k] === undefined), []);
});

for (const id of ['fr', 'ar']) {
  test(`${id}: every English line is translated, with the same placeholders`, () => {
    const d = dictionaries[id];
    const plural = (k) => /\.(zero|one|two|few|many|other)$/.test(k);
    const missing = Object.keys(en).filter((k) => !plural(k) && (typeof d[k] !== 'string' || !d[k].trim()));
    assert.deepEqual(missing, [], `${missing.length} missing`);
    const pluralBases = new Set(Object.keys(en).filter(plural).map((k) => k.replace(/\.\w+$/, '')));
    for (const base of pluralBases) assert.ok(typeof d[`${base}.other`] === 'string', `${base}.other`);
    const wrong = Object.keys(en).filter((k) => !plural(k) && d[k] && placeholders(d[k]) !== placeholders(en[k]));
    assert.deepEqual(wrong, []);
    const extra = Object.keys(d).filter((k) => en[k] === undefined && !plural(k));
    assert.deepEqual(extra, []);
  });
}

test('placeholders are filled, plurals chosen, and Arabic is right-to-left', () => {
  setLang('en');
  assert.equal(t('common.nOf', { n: 2, total: 5 }), '2 of 5');
  assert.equal(tn('adhkar.nDuas', 1), '1 dua');
  assert.equal(tn('adhkar.nDuas', 7), '7 duas');
  assert.equal(t('no.such.key'), 'no.such.key');
  assert.equal(LANGS.find((l) => l.id === 'ar').dir, 'rtl');
  setLang('ar');
  assert.match(locale(), /^ar/);
  assert.ok(tn('adhkar.nDuas', 3).includes('3'));
  setLang('en');
});
