import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFINITE_REFUSALS, reduceSave, type SaveState } from '../src/core/save.ts';
import { KEEP_MS, keyOf, leave, load, nothing, save, sweep, type Kept } from '../src/web/keep.ts';
import { KEEP_MS as REGISTER_MS } from '../src/worker/ledger.ts';
import { WORDS, notComparable, unsettled } from '../src/web/words.ts';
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
  form: { values: { machine: 'GYM-A' }, run: null, station: null, id: 'aaaaaaaaaa' }, op: { state, record: session(), mapping: MAPPING }, proof: { hevyId: 'w1', mark: 'abc', at: NOW },
});

test('disconnecting keeps the result of each step, what step 6 needs and nothing else', () => {
  const k = leave(full({ s: 'saved', kind: 'workout', id: 'a', hevyId: 'w1' }), NOW);
  assert.deepEqual(k, { v: 2, at: 0, left: NOW, report: { s3: 'PASS', s4: 'FAIL' }, form: null, op: null, proof: { hevyId: 'w1', mark: 'abc', at: NOW } });
  for (const s of ['sending', 'pending'] as const) assert.ok(leave(full({ s, kind: 'workout', id: 'a', at: 1, checked: 0 } as SaveState), NOW).op, 'an unverified save is kept');
  assert.equal(leave({ ...full({ s: 'idle' }), op: null }, NOW).op, null);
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
  for (const code of ['server', 'unknown_outcome', 'hevy_down', 'pending'] as const) assert.ok(!(DEFINITE_REFUSALS as readonly string[]).includes(code), code);
  assert.doesNotMatch(WORDS.server!, /nothing was sent/i);
  // Hevy has a 5 minute window and a 24 hour one, and does not say which was reached.
  assert.match(WORDS.rate_limited!, /5 minutes.*24 hours/);
  assert.match(unsettled('too_soon', { waitS: 110 }), /2 min/);
  assert.equal(notComparable([]), '');
  assert.match(notComparable(['level_unknown', 'machine_unknown']), /the machine level and the machine name/);
});
test('the privacy page states the periods that the code applies', () => {
  const page = readFileSync('src/web/privacy.html', 'utf8');
  assert.match(page, new RegExp(`deleted ${REGISTER_MS / DAY} days after it last changed`));
  assert.match(page, new RegExp(`not used for ${KEEP_MS / DAY} days is deleted`));
});
