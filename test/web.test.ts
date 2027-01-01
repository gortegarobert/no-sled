import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFINITE_REFUSALS, reduceSave, type SaveState } from '../src/core/save.ts';
import { KEEP_MS, keyOf, leave, load, nothing, save, startedAgain, sweep, type Kept } from '../src/web/keep.ts';
import { KEEP_MS as REGISTER_MS, MAX_ROWS } from '../src/worker/ledger.ts';
import { READING, WORDS, ended, notComparable, stillWaiting, unsettled, unverified } from '../src/web/words.ts';
import { MAPPING, session } from './helpers.ts';

class Memory implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
const NOW = 1_800_000_000_000, DAY = 86_400_000;
const full = (state: SaveState): Kept => ({
  ...nothing(), report: { s1: 'PASS Connected', s3: 'PASS 12 sets read', s4: 'FAIL Hevy did not accept this data', history_sets: 12, matches: { tsp: 'x' } },
  form: { values: { machine: 'GYM-A' }, run: null, station: null, id: 'aaaaaaaaaa' }, op: { state, record: session(), mapping: MAPPING }, proof: { hevyId: 'w1', mark: 'abc', at: NOW, left: null },
});

test('disconnecting keeps the result of each step, what step 6 needs and nothing else', () => {
  const k = leave(full({ s: 'saved', kind: 'workout', id: 'a', hevyId: 'w1' }), NOW, NOW + 5);
  assert.deepEqual(k, { v: 2, at: 0, left: NOW, report: { s3: 'PASS', s4: 'FAIL' }, form: null, op: null, proof: { hevyId: 'w1', mark: 'abc', at: NOW, left: NOW + 5 } });
  // If the server closed no connection of this account, there is no proof of a disconnection.
  assert.equal(leave(full({ s: 'idle' }), NOW, null).proof!.left, null);
  for (const s of ['sending', 'pending'] as const) assert.ok(leave(full({ s, kind: 'workout', id: 'a', at: 1, checked: 0 } as SaveState), NOW, NOW).op, 'an unverified save is kept');
  assert.equal(leave({ ...full({ s: 'idle' }), op: null }, NOW, NOW).op, null);
});
test('step 6 needs a save, then Disconnect, then a new sign-in, in that order', () => {
  const proof = (left: number | null) => ({ hevyId: 'w1', mark: 'abc', at: NOW, left });
  assert.equal(startedAgain(proof(NOW + 5), NOW + 9), true);
  assert.equal(startedAgain(proof(NOW + 5), NOW - 9), false, 'the connection is from before');
  assert.equal(startedAgain(proof(NOW + 5)), false, 'not connected');
  assert.equal(startedAgain(proof(NOW - 5), NOW + 9), false, 'it was disconnected before this save');
  assert.equal(startedAgain(proof(null), NOW + 9), false, 'never disconnected');
  assert.equal(startedAgain(null, NOW + 9), false, 'nothing was saved');
});
test('each account has its own entry, and damaged or blocked storage is not an error', () => {
  const s = new Memory();
  assert.equal(save(s, 'A', full({ s: 'idle' }), NOW), true);
  assert.deepEqual(load(s, 'B'), nothing());
  assert.equal(load(s, 'A').form!.id, 'aaaaaaaaaa');
  save(s, 'A', nothing(), NOW);
  assert.equal(s.length, 0, 'an empty entry is removed');
  s.setItem(keyOf('A'), '{"v":1}'); assert.deepEqual(load(s, 'A'), nothing());
  s.setItem(keyOf('A'), 'x'); assert.deepEqual(load(s, 'A'), nothing());
  const no = new Proxy(s, { get() { throw new Error('blocked'); } });
  assert.deepEqual([load(no, 'A'), save(no, 'A', full({ s: 'idle' }), NOW)], [nothing(), false]);
  sweep(no, NOW);
});
test('entries nobody came back for, and those of the first version, are removed', () => {
  const s = new Memory();
  for (const k of ['ns_check_report', 'ns_check_save', 'someone_else']) s.setItem(k, '{}');
  save(s, 'old', full({ s: 'idle' }), NOW - 31 * DAY); save(s, 'new', full({ s: 'idle' }), NOW - 29 * DAY);
  sweep(s, NOW);
  assert.deepEqual([...Array(s.length)].map((_, i) => s.key(i)).sort(), [keyOf('new'), 'someone_else'].sort());
});
test('a search that proves nothing takes the retry away, and proof of success always wins', () => {
  const pending: SaveState = { s: 'pending', kind: 'workout', id: 'a', at: 1, checked: 0 };
  const clear = reduceSave(pending, { e: 'not_found' });
  const doubt = reduceSave(clear, { e: 'inconclusive' });
  assert.equal(reduceSave(doubt, { e: 'retry_confirmed', at: 2 }), doubt);
  assert.equal(reduceSave(pending, { e: 'created', hevyId: 'w' }).s, 'saved');
});
test('every refusal has its own words, and none of them covers an unknown outcome', () => {
  for (const code of DEFINITE_REFUSALS) assert.ok(WORDS[code], code);
  assert.deepEqual(Object.keys(WORDS).filter((code) => !(DEFINITE_REFUSALS as readonly string[]).includes(code)), [], 'words of a refusal for something that is not one');
  for (const code of ['server', 'unknown_outcome', 'hevy_down', 'pending'] as const) assert.ok(!(DEFINITE_REFUSALS as readonly string[]).includes(code), code);
  // A read or a check that fails knows nothing about the save.
  const NOT_SAVED = /nothing was|not saved|nothing is lost/i;
  for (const [code, text] of Object.entries(READING)) assert.doesNotMatch(text, NOT_SAVED, code);
  for (const code of [...Object.keys(READING), ...DEFINITE_REFUSALS, 'something new']) {
    assert.doesNotMatch(unverified(code), NOT_SAVED, code);
    assert.match(unverified(code), /may already be in Hevy, so do not save it again until it has been checked/, code);
  }
  // Hevy has a 5 minute window and a 24 hour one, and does not say which was reached.
  assert.match(WORDS.rate_limited!, /5 minutes.*24 hours/);
  assert.match(unsettled('too_soon', { waitS: 110 }), /2 min/);
  assert.equal(notComparable([]), '');
  assert.match(notComparable(['level_unknown', 'machine_unknown']), /the machine level and the machine name/);
});
test('the privacy page states the periods that the code applies', () => {
  const page = readFileSync('src/web/privacy.html', 'utf8');
  assert.match(page, new RegExp(`deleted ${REGISTER_MS / DAY} days after it last changed`));
  assert.match(page, new RegExp(`up to ${MAX_ROWS} records for each account`));
  assert.match(page, new RegExp(`not used for ${KEEP_MS / DAY} days is deleted`));
});

test('words: an answer that came too late does not say how the save went, and nothing is said to be stored if it is not', () => {
  assert.match(unsettled('superseded', {}), /may be in Hevy/); assert.doesNotMatch(unsettled('superseded', {}), /not saved|not there|save it again/i);
  for (const f of [ended, stillWaiting]) { assert.doesNotMatch(f(false), /stays in this browser|when you connect the same account\./); assert.match(f(false), /only in this tab/); }
  assert.match(ended(true), /connection has ended/); assert.match(ended(false), /connection has ended/);
});
