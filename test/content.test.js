import test from 'node:test';
import assert from 'node:assert/strict';
import base from '../src/content/adhkar.json';
import fr from '../src/content/adhkar.fr.json';
import ar from '../src/content/adhkar.ar.json';
import { section, itemsOf, tasbihList, findPhrase } from '../src/content/index.js';
import { setLang } from '../src/i18n/index.js';

test('the adhkar of Wirdi 1.0 are all there', () => {
  const items = base.sections.flatMap((s) => s.items);
  assert.equal(base.sections.length, 9);
  assert.equal(items.length, 111);
  assert.equal(base.tasbih.length, 11);
  for (const it of items) {
    assert.ok(it.ar && it.ar.length > 3, it.id);
    assert.ok(it.ref, `${it.id} has a source`);
    if (it.flag) assert.ok(it.grade, `${it.id} is flagged, so it must say why`);
  }
});

test('the short set and the after-prayer filter work', () => {
  setLang('en');
  assert.ok(itemsOf('morning', 'short').length < itemsOf('morning', 'full').length);
  assert.ok(itemsOf('afterPrayer', 'full', 'dhuhr').length < itemsOf('afterPrayer', 'full', 'fajr').length);
  assert.equal(findPhrase('nope').key, tasbihList()[0].key);
});

function covers(over, fields, name) {
  const problems = [];
  for (const s of base.sections) {
    if (!over.sections[s.id] || !over.sections[s.id].title || !over.sections[s.id].when) problems.push(`section ${s.id}`);
    for (const it of s.items) {
      const o = over.items[it.id];
      if (!o) { problems.push(it.id); continue; }
      for (const f of fields) if (it[f] && !(o[f] && o[f].trim())) problems.push(`${it.id}.${f}`);
    }
  }
  for (const p of base.tasbih) {
    const o = over.tasbih[p.key];
    if (!o) { problems.push(p.key); continue; }
    for (const f of fields) if (p[f] && !(o[f] && o[f].trim())) problems.push(`${p.key}.${f}`);
  }
  assert.deepEqual(problems.slice(0, 20), [], `${name}: ${problems.length} gaps`);
}

test('French covers every title, meaning, note, virtue, grading and source', () => covers(fr, ['title', 'meaning', 'virtue', 'note', 'grade', 'ref'], 'fr'));
test('Arabic covers every title, note, virtue, grading and source', () => covers(ar, ['title', 'virtue', 'note', 'grade', 'ref'], 'ar'));

test('in Arabic the section takes its Arabic title and items carry no English meaning', () => {
  setLang('ar');
  assert.equal(section('morning').title, 'أذكار الصباح');
  assert.ok(itemsOf('morning', 'full').every((it) => it.meaning === ''));
  setLang('en');
  assert.equal(section('morning').title, 'Morning adhkar');
});
