import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestLoad, type HistorySet } from '../src/core/loads.ts';

const now = new Date('2027-01-08T12:00:00Z');
const set = (o: Partial<HistorySet>): HistorySet => ({ workout_id: 'w', workout_start_time: '2027-01-01T10:00:00Z', exercise_template_id: 'X', weight_kg: 50, reps: 12, set_type: 'normal', ...o });

test('a set of 12 or more wins, and the most recent one is used', () => {
  const s = suggestLoad([set({ weight_kg: 60, reps: 15, workout_start_time: '2026-12-10T10:00:00Z' }), set({ weight_kg: 52.5, reps: 12 }), set({ weight_kg: 90, reps: 8, workout_start_time: '2027-01-07T10:00:00Z' })], 'X', now)!;
  assert.deepEqual(s, { kg: 52.5, rule: 'same_load', from: { kg: 52.5, reps: 12, date: '2027-01-01T10:00:00Z' } });
});
test('6 to 11 reps: 60 percent, rounded down to 2.5 kg', () => {
  for (const [kg, want] of [[100, 60], [80, 47.5], [62.5, 37.5], [25, 15], [7, 2.5]]) assert.equal(suggestLoad([set({ weight_kg: kg, reps: 8 })], 'X', now)!.kg, want);
  assert.equal(suggestLoad([set({ weight_kg: 4, reps: 8 })], 'X', now), null);
});
test('invalid, old, warm-up, other-exercise and unloaded sets are ignored', () => {
  const bad = [set({ set_type: 'warmup' }), set({ set_type: 'dropset' }), set({ set_type: 'failure' }), set({ exercise_template_id: 'Y' }), set({ weight_kg: null }), set({ weight_kg: 0 }),
    set({ reps: null }), set({ reps: 5 }), set({ workout_start_time: '2026-11-12T11:59:00Z' }), set({ workout_start_time: 'nope' }), set({ workout_start_time: '2027-02-01T10:00:00Z' })];
  assert.equal(suggestLoad(bad, 'X', now), null);
  assert.equal(suggestLoad([], 'X', now), null);
});
test('within one workout the lighter qualifying set is used', () => {
  assert.equal(suggestLoad([set({ weight_kg: 60 }), set({ weight_kg: 50 })], 'X', now)!.kg, 50);
});
