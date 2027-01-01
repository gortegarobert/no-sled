// Two blocks with the same start, exercises, distance, weight and effort, and other times. Hevy holds
// nothing that tells them apart except the end and the marker of each one. Hevy is simulated. Each
// test failed on commit ef828c2, except those marked "guard".
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkout, type SavedWorkout } from '../src/core/hevy.ts';
import { workoutEvidence } from '../src/core/reconcile.ts';
import { Browser } from './browser.ts';
import { MAPPING, session } from './helpers.ts';

const FIRST = session({ id: 'aaaaaaaaaa', block2: [12, 78, 12, 152] }), SECOND = session({ id: 'bbbbbbbbbb', block2: [12, 86, 12, 152] });
const look = async (b: Browser, s: any) => (await b.post('/api/workouts/check', s, { account: s.account, confirmed: true, performed: true, record: SECOND, mapping: MAPPING })).body;
/** The first block is in Hevy. The second one was sent and its answer was lost, 121 seconds ago. */
async function secondLost(fault: 'drop_after' | 'drop_before') {
  const b = new Browser(), s = await b.connect();
  assert.equal((await b.save(s, { record: FIRST })).body.id, 'workout-1');
  b.mock.fault = fault;
  assert.equal((await b.save(s, { record: SECOND })).body.error, 'unknown_outcome');
  b.mock.fault = null; b.time += 121_000;
  return { b, s };
}

test('guard: in Hevy the two blocks differ only in their end and their marker', () => {
  const [a, b] = [FIRST, SECOND].map((r) => buildWorkout(r, MAPPING).workout) as [any, any];
  assert.deepEqual([a.start_time, a.exercises, a.title], [b.start_time, b.exercises, b.title]);
  assert.notEqual(a.end_time, b.end_time); assert.notEqual(a.description, b.description);
});
test('same start: a second block that never arrived is not taken for the first one', async () => {
  const { b, s } = await secondLost('drop_before');
  const r = await look(b, s);
  assert.deepEqual([r.state, r.id], ['not_found', undefined]);
  const again = await b.save(s, { record: SECOND });
  assert.deepEqual([again.res.status, again.body.id, b.mock.workouts.length], [201, 'workout-2', 2]);
});
test('same start: a second block that did arrive is found as itself, whatever the order of the list', async () => {
  for (const reversed of [false, true]) {
    const { b, s } = await secondLost('drop_after');
    if (reversed) b.mock.workouts.reverse();
    const r = await look(b, s);
    assert.deepEqual([r.state, r.id], ['saved', 'workout-2'], `reversed: ${reversed}`);
    assert.equal(b.mock.posts().length, 2);
  }
});
test('same start: if the first one lost its marker, it is a doubt and never a success nor a free retry', async () => {
  const { b, s } = await secondLost('drop_before');
  b.mock.workouts[0].description = 'My block';
  const r = await look(b, s);
  assert.deepEqual([r.state, r.why, r.candidate?.id], ['pending', 'possible_match', 'workout-1']);
  assert.deepEqual([(await b.save(s, { record: SECOND })).res.status, b.mock.workouts.length], [409, 1]);
});
test('same start: the evidence, piece by piece', () => {
  const sent = buildWorkout(SECOND, MAPPING), first = buildWorkout(FIRST, MAPPING).workout;
  const e = (w: Partial<SavedWorkout>) => workoutEvidence(SECOND.id, sent, { id: 'w', ...first, ...w });
  assert.equal(e({}), null, 'the marker of another block, with other times');
  assert.equal(e({ description: first.description.slice(0, -4) }), 'maybe', 'a cut marker of another id cannot say which times it had');
  assert.equal(e({ description: null }), 'maybe', 'no marker, and another length');
  assert.equal(e({ description: null, end_time: '' }), 'maybe', 'no marker, and no end to compare');
});
test('guard, same start: the same block is still recognised without its own id', () => {
  const sent = buildWorkout(SECOND, MAPPING);
  const e = (w: Partial<SavedWorkout>) => workoutEvidence(SECOND.id, sent, { id: 'w', ...sent.workout, ...w });
  assert.equal(e({ description: null }), 'same', 'same start, work and length, and no marker');
  assert.equal(e({ description: buildWorkout({ ...SECOND, id: 'cccccccccc' }, MAPPING).workout.description }), 'same', 'the same record saved from another tab');
  assert.equal(e({ description: 'x', start_time: new Date(Date.parse(sent.workout.start_time) + 1000).toISOString(), end_time: new Date(Date.parse(sent.workout.end_time) + 1000).toISOString() }), 'same', 'a second of rounding');
});
