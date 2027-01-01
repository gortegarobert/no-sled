// One test per finding of the second external audit, made on commit 5d07e2f, written against the
// same functions and endpoints that commit had. Each one failed there, except those marked
// "guard", which protect behaviour that was already right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkout, readWorkout, verifySaved, type SavedWorkout } from '../src/core/hevy.ts';
import { encodeMarker } from '../src/core/marker.ts';
import { ALL_GEAR } from '../src/core/stations.ts';
import { Browser } from './browser.ts';
import type { Call } from './mock-hevy.ts';
import { oldCheckDuringRetry, type Kind } from './races.ts';
import { MAPPING, session } from './helpers.ts';

const MIN = 60_000, DAY = 86_400_000;
const PLAN = { division: 'MO', format: 'H', minutes: 60, gear: ALL_GEAR.filter((g) => g !== 'sled'), runMode: 'treadmill' } as const;
const OP = {
  workout: (s: any, extra: object = {}) => ({ account: s.account, confirmed: true, performed: true, record: session(), mapping: MAPPING, ...extra }),
  routine: (s: any, extra: object = {}) => ({ account: s.account, confirmed: true, id: 'k3f9aaaaaa', plan: PLAN, mapping: MAPPING, ...extra }),
};
const PATH = { workout: '/api/workouts', routine: '/api/routines' };
const LIST = { workout: 'workouts', routine: 'routines' } as const;
const send = (b: Browser, s: any, kind: Kind, extra: object = {}) => b.post(PATH[kind], s, OP[kind](s, extra));
const look = async (b: Browser, s: any, kind: Kind, extra: object = {}) => (await b.post(`${PATH[kind]}/check`, s, OP[kind](s, extra))).body;

/** Connected, with a save that got no answer, 121 seconds later. */
async function lost(kind: Kind, stored: boolean, setup: (b: Browser) => void = () => {}) {
  const b = new Browser(), s = await b.connect();
  setup(b);
  b.mock.fault = stored ? 'drop_after' : 'drop_before';
  assert.equal((await send(b, s, kind)).body.error, 'unknown_outcome');
  b.mock.fault = null;
  b.time += 121_000;
  return { b, s };
}
/** No search result may allow another write, and nothing may be written again. */
async function stillPending(b: Browser, s: any, kind: Kind, name: string) {
  const posts = b.mock.posts().length, r = await look(b, s, kind);
  assert.equal(r.state, 'pending', `${name}: ${JSON.stringify(r)}`);
  assert.equal((await send(b, s, kind)).body.error, 'pending', name);
  assert.equal(b.mock.posts().length, posts, `${name}: it was sent again`);
  return r;
}

// ---------------------------------------------------------------- A1.1
for (const kind of ['workout', 'routine'] as const) for (const retry of ['on_its_way', 'lost'] as const) {
  test(`A1.1 ${kind}: an old check that ends during a retry (${retry}) does not allow a third request`, async () => {
    const b = new Browser(), s = await b.connect();
    b.mock.addLater(1, session().startedAt);
    const r = await oldCheckDuringRetry(b, s, kind, OP[kind](s), b.time, retry);
    assert.equal(r.created, 1, 'created in Hevy');
    assert.notEqual(r.late.state, 'not_found', 'the old check says it is not there');
    assert.deepEqual([r.third.res.status, r.third.body.error], [409, 'pending']);
    const end = await look(b, s, kind);
    assert.deepEqual([end.state, b.mock[LIST[kind]].at(-1).id], ['saved', end.id]);
    assert.equal((await send(b, s, kind)).body.id, end.id);
    assert.equal(b.mock.posts().length, 1);
  });
}

// ---------------------------------------------------------------- A1.2
const on = (path: string, f: (normal: any, c: Call) => unknown) => (c: Call, normal: any) => (c.path === path ? f(normal, c) : undefined);
const COUNT = '/v1/workouts/count', WORKOUTS = '/v1/workouts', ROUTINES = '/v1/routines';

test('A1.2 the count says zero and the workout is there: it is found, not sent again', async () => {
  const { b, s } = await lost('workout', true);
  b.mock.read = on(COUNT, () => ({ workout_count: 0 }));
  const r = await look(b, s, 'workout');
  assert.deepEqual([r.state, r.id], ['saved', 'workout-1']);
  await send(b, s, 'workout');
  assert.equal(b.mock.workouts.length, 1);
  assert.ok(b.mock.calls.some((c) => c.path === WORKOUTS && c.method === 'GET'), 'the list was read');
});
test('A1.2 the count says zero and the list has other workouts, or cannot be read: nothing is proven', async () => {
  const pages: Record<string, (x: any) => unknown> = {
    'other workouts': (x) => x,
    'no collection': ({ workouts: _, ...x }) => x,
    'collection is null': (x) => ({ ...x, workouts: null }),
    'collection is an object': (x) => ({ ...x, workouts: {} }),
    'another page': (x) => ({ ...x, page: 2, workouts: [] }),
    'no number of pages': ({ page_count: _, ...x }) => ({ ...x, workouts: [] }),
    'more pages than workouts': (x) => ({ ...x, page_count: 3, workouts: [] }),
    'an item without id': (x) => ({ ...x, workouts: [{ title: 'x' }] }),
    'an item that is not one': (x) => ({ ...x, workouts: [null] }),
    'null': () => null,
    'not JSON': () => '<html>',
  };
  for (const [name, change] of Object.entries(pages)) {
    const { b, s } = await lost('workout', false);
    b.mock.addLater(3, session().startedAt);
    b.mock.read = (c, normal) => (c.path === COUNT ? { workout_count: 0 } : c.path === WORKOUTS ? change(normal) : undefined);
    await stillPending(b, s, 'workout', name);
  }
});
test('A1.2 a count that cannot be read never allows a retry, and does not hide a workout that is there', async () => {
  for (const count of [{ workout_count: '0' }, { workout_count: -1 }, { workout_count: 0.5 }, {}, null, [], 'not JSON']) {
    const there = await lost('workout', true);
    there.b.mock.read = on(COUNT, () => count);
    assert.equal((await look(there.b, there.s, 'workout')).state, 'saved', JSON.stringify(count));
    const gone = await lost('workout', false);
    gone.b.mock.read = on(COUNT, () => count);
    await stillPending(gone.b, gone.s, 'workout', JSON.stringify(count));
  }
});
test('A1.2 routines: an answer that is not a list is not an empty list', async () => {
  const pages: Record<string, (x: any) => unknown> = {
    'no collection': ({ routines: _, ...x }) => x,
    'collection is null': (x) => ({ ...x, routines: null }),
    'another page': (x) => ({ ...x, page: 2, routines: [] }),
    'an item without id': (x) => ({ ...x, routines: [{ title: 'x' }] }),
    'null': () => null,
    'not JSON': () => '<html>',
  };
  for (const [name, change] of Object.entries(pages)) {
    const { b, s } = await lost('routine', true);
    b.mock.read = on(ROUTINES, change);
    await stillPending(b, s, 'routine', name);
    b.mock.read = null;
    assert.equal((await look(b, s, 'routine')).state, 'saved', name);
    assert.equal(b.mock.routines.length, 1, name);
  }
});
test('A1.2 guard: a page that cannot be read in the middle of a long list proves nothing, and the search can go on later', async () => {
  const { b, s } = await lost('workout', false);
  b.mock.addLater(35, session().startedAt);
  b.mock.read = on(WORKOUTS, (x, c) => (c.page === 3 ? { page: 3, page_count: 4 } : x));
  await stillPending(b, s, 'workout', 'page 3');
  b.mock.read = null;
  assert.equal((await look(b, s, 'workout')).state, 'not_found');
});
test('A1.2 guard: an empty list that can be read, with a count of zero, allows one confirmed retry', async () => {
  for (const kind of ['workout', 'routine'] as const) for (const page_count of [0, 1]) {
    const { b, s } = await lost(kind, false);
    b.mock.read = (c, x) => (c.path === WORKOUTS || c.path === ROUTINES ? { ...x, page_count } : undefined);
    assert.equal((await look(b, s, kind)).state, 'not_found', `${kind} ${page_count}`);
    assert.deepEqual([(await send(b, s, kind)).res.status, (await send(b, s, kind)).res.status, b.mock[LIST[kind]].length], [201, 200, 1]);
  }
});
test('A1.2 a candidate that cannot be read is not taken as the workout', async () => {
  const { b, s } = await lost('workout', true, (x) => { x.mock.descriptionLimit = 20; });
  b.mock.workouts[0].exercises.pop();
  assert.equal((await look(b, s, 'workout')).why, 'possible_match');
  b.mock.read = on(`${WORKOUTS}/workout-1`, () => ({}));
  const r = await b.post('/api/workouts/check', s, OP.workout(s, { accept: 'workout-1' }));
  assert.notEqual(r.body.state, 'saved');
  assert.equal(b.ledger.rows()[0]!.state, 'unknown');
  b.mock.read = null;
  assert.equal((await look(b, s, 'workout', { accept: 'workout-1' })).state, 'saved');
});

// ---------------------------------------------------------------- A3
test('A3 guard: two machines with the same first 24 characters are refused by the server and the marker', async () => {
  const b = new Browser(), s = await b.connect();
  for (const machine of ['TREADMILL-SPORT-FLOOR-01-A', 'TREADMILL-SPORT-FLOOR-01-B']) {
    assert.equal(machine.length, 26);
    assert.equal((await b.save(s, { record: session({ machine }) })).res.status, 422);
    assert.throws(() => encodeMarker(session({ machine }), 'abc'), /machine/);
  }
  assert.equal(b.mock.posts().length, 0);
});

// ---------------------------------------------------------------- duration and weight
const sent = buildWorkout(session(), MAPPING);
const edit = (f: (w: SavedWorkout) => void) => { const w: SavedWorkout = structuredClone({ id: 'w1', ...sent.workout }); f(w); return { read: readWorkout(w).ok, problems: verifySaved(sent, w) }; };
const move = (w: SavedWorkout, start: number, end: number) => {
  w.start_time = new Date(Date.parse(w.start_time) + start * 1000).toISOString(); w.end_time = new Date(Date.parse(w.end_time) + end * 1000).toISOString();
};
test('duration: a start one second earlier and an end one second later are two seconds more, not the same workout', () => {
  for (const [start, end] of [[-1, 1], [1, -1]] as const) {
    const r = edit((w) => move(w, start, end));
    assert.equal(r.read, false, `${start}, ${end}`);
    assert.ok(r.problems.includes('duration'), r.problems.join());
  }
});
test('duration guard: one second of tolerance for the start, the end and the length', () => {
  for (const [start, end] of [[1, 1], [-1, -1], [0, 1], [-1, 0], [0.4, -0.4]] as const) assert.deepEqual(edit((w) => move(w, start, end)), { read: true, problems: [] }, `${start}, ${end}`);
  for (const [start, end] of [[2, 2], [0, 2], [-2, 0]] as const) assert.equal(edit((w) => move(w, start, end)).read, false, `${start}, ${end}`);
});
test('weight: 4 g are not an edit, and are not reported as identical either', () => {
  const load = (grams: number) => edit((w) => { w.exercises[11]!.sets[0]!.weight_kg! += grams / 1000; });
  for (const g of [4, -4]) assert.deepEqual(load(g), { read: true, problems: ['exercise_11_weight_kg'] }, `${g} g`);
  for (const g of [6, -6, 10, 100]) assert.equal(load(g).read, false, `${g} g`);
  assert.deepEqual(load(1e-6), { read: true, problems: [] }, 'noise of a decimal number');
});

// ---------------------------------------------------------------- routines
test('a routine of someone else with the same short code is a doubt: never ours, and never a retry', async () => {
  const other = { user: 'user-a', title: 'No Sled Half #k3f9', exercises: [{ exercise_template_id: 'MOCK-BENCH', sets: [] }] };
  for (const age of [-30 * DAY, 30_000]) {
    const { b, s } = await lost('routine', false);
    b.mock.routines.push({ ...other, id: 'foreign', created_at: new Date(b.time - 121_000 + age).toISOString() });
    const r = await stillPending(b, s, 'routine', `${age} ms`);
    assert.deepEqual([r.why, r.candidate.id], ['possible_match', 'foreign']);
  }
});
test('two routines of the same plan whose codes begin the same are not confused', async () => {
  const { b, s } = await lost('routine', false);
  assert.equal((await send(b, s, 'routine', { id: 'k3f9bbbbbb' })).res.status, 201);
  const r = await look(b, s, 'routine');
  assert.notEqual(r.state, 'saved', 'the routine saved afterwards was taken as this one');
});

// ---------------------------------------------------------------- 30 days
test('30 days limit new saves only: one accepted just before can still be checked, and is not "never sent"', async () => {
  const b = new Browser(), s = await b.connect();
  b.time = session().startedAt * 1000 + 30 * DAY; b.mock.used.clear();
  const t = await b.connect();
  b.mock.fault = 'drop_after';
  assert.equal((await send(b, t, 'workout')).body.error, 'unknown_outcome');
  b.mock.fault = null;
  b.time += 2000;
  assert.deepEqual((await send(b, t, 'workout')).body, { error: 'pending', op: session().id });
  const r = await look(b, t, 'workout');
  assert.deepEqual([r.state, r.id], ['saved', 'workout-1']);
  assert.equal((await send(b, t, 'workout')).body.id, 'workout-1');
  assert.equal(b.mock.workouts.length, 1);
  assert.equal(s.account, t.account);
});
test('30 days: a check may say that an old save is not in Hevy, and it still cannot be written', async () => {
  const b = new Browser();
  b.time = session().startedAt * 1000 + 30 * DAY;
  const s = await b.connect();
  b.mock.fault = 'drop_before'; await send(b, s, 'workout'); b.mock.fault = null;
  b.time += 3 * MIN;
  assert.equal((await look(b, s, 'workout')).state, 'not_found');
  assert.deepEqual((await send(b, s, 'workout')).body, { error: 'too_old' });
  assert.equal(b.mock.workouts.length, 0);
});

// ---------------------------------------------------------------- one account at a time
test('M1 a read asked for one account is not answered with the data of another', async () => {
  const b = new Browser(), first = await b.connect();
  await b.save(first);
  b.jar.clear();
  const other = await b.connect('code-b');
  for (const path of ['/api/workouts?page=1', '/api/templates?page=1', '/api/history/MOCK-CROW']) {
    assert.deepEqual((await b.go(path, { headers: { 'x-ns-account': first.account } })).body, { error: 'other_account' }, path);
    assert.equal((await b.go(path, { headers: { 'x-ns-account': other.account } })).res.status, 200, path);
  }
});
