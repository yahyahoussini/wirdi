import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numberFor, reconcile, toReminders, shell } from '../src/shell/capacitor.js';
import { plan } from '../src/schedule.js';
import { _reset, finishOnboarding } from '../src/state.js';
import { setLang } from '../src/i18n/index.js';

test('outside a phone the store shell is absent', () => {
  assert.equal(shell, null);
});

test('reminder numbers are stable, positive and fit a 32-bit signed integer', () => {
  const a = numberFor('p:fajr|1797750000000');
  assert.equal(a, numberFor('p:fajr|1797750000000'));
  assert.notEqual(a, numberFor('p:dhuhr|1797750000000'));
  for (const text of ['', 'x', 'p:isha|9999999999999', 'sys:renew|1']) {
    const n = numberFor(text);
    assert.ok(Number.isInteger(n) && n >= 1 && n <= 2147483647, `${text} -> ${n}`);
  }
});

test('a real two-week plan gets one distinct number per reminder', () => {
  _reset('');
  setLang('en');
  finishOnboarding();
  const planned = plan(new Date(2026, 11, 20, 12, 0), { days: 14 });
  const reminders = toReminders(planned);
  assert.ok(reminders.length > 60 && reminders.length < 400, `count ${reminders.length}`);
  assert.equal(new Set(reminders.map((r) => r.id)).size, reminders.length);
  assert.ok(planned.channels.prayer && planned.channels.wird);
});

test('reconcile leaves untouched reminders alone', () => {
  const wanted = [{ id: 1, sig: 'a' }, { id: 2, sig: 'b' }, { id: 3, sig: 'c' }];
  const same = reconcile(wanted, [{ id: 1, sig: 'a' }, { id: 2, sig: 'b' }, { id: 3, sig: 'c' }]);
  assert.deepEqual(same, { cancel: [], add: [] });
});

test('reconcile cancels what is gone or changed and adds what is new or changed', () => {
  const wanted = [{ id: 1, sig: 'a' }, { id: 2, sig: 'B' }, { id: 4, sig: 'd' }];
  const { cancel, add } = reconcile(wanted, [{ id: 1, sig: 'a' }, { id: 2, sig: 'b' }, { id: 3, sig: 'c' }]);
  assert.deepEqual(cancel.sort(), [2, 3]);
  assert.deepEqual(add.map((x) => x.id).sort(), [2, 4]);
});

test('a reminder the phone holds without a fingerprint is replaced', () => {
  const { cancel, add } = reconcile([{ id: 1, sig: 'a' }], [{ id: 1, sig: undefined }]);
  assert.deepEqual(cancel, [1]);
  assert.equal(add.length, 1);
});
