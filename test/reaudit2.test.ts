// The findings of the re-audit of commit f64eaa5, written against the same endpoints that commit
// had. Each test failed there, except those marked "guard", which protect what was already right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoutine } from '../src/core/hevy.ts';
import { buildPlan } from '../src/core/plan.ts';
import { ALL_GEAR } from '../src/core/stations.ts';
import { Browser } from './browser.ts';
import type { Call } from './mock-hevy.ts';
import { addForeign, expectedFinding, gate, oldFindingDuringRetry, type Kind } from './races.ts';
import { MAPPING, session } from './helpers.ts';

const ID = 'k3f9abcd12', HOUR = 3_600_000;
const PLAN = { division: 'MO', format: 'H', minutes: 60, gear: ALL_GEAR.filter((g) => g !== 'sled'), runMode: 'treadmill' } as const;
const OP = {
  workout: (s: any, extra: object = {}) => ({ account: s.account, confirmed: true, performed: true, record: session(), mapping: MAPPING, ...extra }),
  routine: (s: any, extra: object = {}) => ({ account: s.account, confirmed: true, id: ID, plan: PLAN, mapping: MAPPING, ...extra }),
};
const PATH = { workout: '/api/workouts', routine: '/api/routines' };
const LIST = { workout: 'workouts', routine: 'routines' } as const;
const send = (b: Browser, s: any, kind: Kind, extra: object = {}) => b.post(PATH[kind], s, OP[kind](s, extra));
const look = async (b: Browser, s: any, kind: Kind, extra: object = {}) => (await b.post(`${PATH[kind]}/check`, s, OP[kind](s, extra))).body;

/** Connected, with a save that Hevy stored and whose answer was lost, 121 seconds later. */
async function lost(kind: Kind, setup: (b: Browser) => void = () => {}, extra: object = {}) {
  const b = new Browser(), s = await b.connect();
  setup(b);
  b.mock.fault = 'drop_after';
  assert.equal((await send(b, s, kind, extra)).body.error, 'unknown_outcome');
  b.mock.fault = null;
  b.time += 121_000;
  assert.equal(b.mock[LIST[kind]].length, 1, 'Hevy has it');
  return { b, s };
}
/** The check proves nothing, so the same save is still blocked and Hevy still has one. */
async function stillPending(b: Browser, s: any, kind: Kind, why: string[]) {
  const r = await look(b, s, kind), again = await send(b, s, kind);
  assert.deepEqual([r.state, again.res.status, again.body.error, b.mock.posts().length], ['pending', 409, 'pending', 1], JSON.stringify(r));
  assert.ok(why.includes(r.why), `the reason was "${r.why}"`);
  return r;
}
/** Once Hevy answers as usual, it is the one that was there. */
async function foundAgain(b: Browser, s: any, kind: Kind, id: string) {
  b.mock.read = null;
  const r = await look(b, s, kind), again = await send(b, s, kind);
  assert.deepEqual([r.state, r.id, again.res.status, again.body.id, b.mock.posts().length], ['saved', id, 200, id, 1]);
}

// ---------------------------------------------------------------- A1.1
for (const kind of ['workout', 'routine'] as const) for (const retry of ['on_its_way', 'lost'] as const) {
  test(`A1.1 ${kind}: an old check that had found a deleted one does not touch the retry (${retry})`, async () => {
    const b = new Browser(), s = await b.connect();
    const twin = kind === 'workout' ? OP.workout(s, { record: session({ id: 'bbbbbbbbbb' }) }) : undefined;
    const r = await oldFindingDuringRetry(b, s, kind, OP[kind](s), (ms) => { b.time += ms; }, retry, twin);
    assert.deepEqual(r, expectedFinding(kind, retry));
  });
}
test('A1.1 an old check that had found a deleted one is not a success after another check said "not there"', async () => {
  for (const kind of ['workout', 'routine'] as const) {
    const { b, s } = await lost(kind), old = gate();
    let reads = 0;
    b.mock.hold = (c) => (c.path === `/v1/${LIST[kind]}` && !reads++ ? old.wait() : undefined);
    const checkA = look(b, s, kind);
    await old.reached;
    b.mock[LIST[kind]] = [];
    addForeign(b, kind, session().startedAt);
    assert.equal((await look(b, s, kind)).state, 'not_found');
    old.open();
    assert.notEqual((await checkA).state, 'saved', `${kind}: nothing is there`);
    // The two checks disagree, so another one decides, and then the retry is possible.
    assert.equal((await look(b, s, kind)).state, 'not_found');
    assert.deepEqual([(await send(b, s, kind)).res.status, b.mock.posts().length], [201, 2]);
  }
});
test('A1.1 an old check does not invent a success when its save is no longer on record', async () => {
  const { b, s } = await lost('workout'), old = gate();
  let reads = 0;
  b.mock.hold = (c) => (c.path === '/v1/workouts' && !reads++ ? old.wait() : undefined);
  const checkA = look(b, s, 'workout');
  await old.reached;
  assert.equal((await look(b, s, 'workout')).id, 'workout-1');
  b.mock.workouts = [];
  addForeign(b, 'workout', session().startedAt);
  const twin = { record: session({ id: 'bbbbbbbbbb' }) };
  assert.deepEqual([(await send(b, s, 'workout', twin)).res.status, b.mock.workouts.length], [201, 2], 'really deleted, so it is saved again');
  old.open();
  const late = await checkA;
  assert.ok(late.state !== 'saved' || late.id === 'workout-2', JSON.stringify(late.id));
  assert.equal((await send(b, s, 'workout', twin)).body.id, 'workout-2');
  assert.equal(b.mock.posts().length, 2);
});
test('A1.1 guard: a workout that was really deleted can be saved again, also after all that', async () => {
  const b = new Browser(), s = await b.connect();
  await oldFindingDuringRetry(b, s, 'workout', OP.workout(s), (ms) => { b.time += ms; }, 'on_its_way');
  b.mock.workouts = b.mock.workouts.filter((w) => w.title === 'Chest day');
  const before = b.mock.posts().length;
  assert.equal((await send(b, s, 'workout', { record: session({ id: 'cccccccccc' }) })).res.status, 201);
  assert.equal(b.mock.posts().length, before + 1);
});

// ---------------------------------------------------------------- A1.2
const on = (path: string, f: (normal: any, c: Call) => unknown) => (c: Call, normal: any) => (c.path === path ? f(normal, c) : undefined);
/** Only the row of the save we are looking for changes. The list, its pages and the id stay. */
const row = (kind: Kind, f: (r: any) => unknown) => on(`/v1/${LIST[kind]}`, (x) => ({ ...x, [LIST[kind]]: x[LIST[kind]].map((r: any) => (r.id.startsWith(kind) ? f(r) : r)) }));
const later = (r: any, ms: number) => new Date(Date.parse(r.start_time) + ms).toISOString();
const OTHER = [{ exercise_template_id: 'MOCK-BENCH', sets: [] }];
const ROWS: Record<Kind, Record<string, (r: any) => unknown>> = {
  routine: {
    'only its id': (r) => ({ id: r.id, exercises: [] }),
    'no title': ({ title: _, ...r }) => ({ ...r, exercises: [] }),
    'a title that is null': (r) => ({ ...r, title: null, exercises: [] }),
    'a title that is a number': (r) => ({ ...r, title: 7, exercises: OTHER }),
    'no date': (r) => ({ id: r.id, title: 'Push day', exercises: OTHER }),
    'a date that cannot be read': (r) => ({ ...r, title: 'Push day', created_at: 'yesterday', exercises: OTHER }),
    'a date that is null': (r) => ({ ...r, title: 'Push day', created_at: null, exercises: OTHER }),
    'another title and no exercises': (r) => ({ ...r, title: 'Push day', exercises: [] }),
    'an exercise without its id': (r) => ({ ...r, title: 'Push day', exercises: [{ sets: [] }] }),
    'guard: no title, and its exercises': ({ title: _, ...r }) => r,
    'guard: exercises that are not a list': (r) => ({ ...r, exercises: null }),
  },
  workout: {
    'another start and nothing else': (r) => ({ id: r.id, start_time: later(r, HOUR), exercises: [] }),
    'two days later, without title nor description': (r) => ({ ...r, title: null, description: undefined, start_time: later(r, 48 * HOUR), exercises: OTHER }),
    'a description that is not text': (r) => ({ ...r, title: 'Chest', description: 7, start_time: later(r, HOUR), exercises: [] }),
    'an exercise without its id': (r) => ({ ...r, title: 'Chest', description: null, start_time: later(r, HOUR), exercises: [{ sets: [] }] }),
    'a set that is null': (r) => ({ ...r, title: 'Chest', description: null, start_time: later(r, HOUR), exercises: [{ exercise_template_id: 'MOCK-BENCH', sets: [null] }] }),
    'guard: only its id': (r) => ({ id: r.id, exercises: [] }),
    'guard: a start that cannot be read': (r) => ({ ...r, title: 'Chest', description: null, start_time: 'yesterday', exercises: OTHER }),
  },
};
for (const kind of ['routine', 'workout'] as const) for (const [name, change] of Object.entries(ROWS[kind])) {
  const guard = name.startsWith('guard: ');
  test(`A1.2${guard ? ' guard:' : ''} ${kind} listed with ${name.replace('guard: ', '')}: it does not prove that it is not there`, async () => {
    const { b, s } = await lost(kind, (x) => { x.mock.beforeNotes = true; });
    b.mock.read = row(kind, change);
    await stillPending(b, s, kind, ['unreadable', 'possible_match']);
    await foundAgain(b, s, kind, `${kind}-1`);
  });
}
test('A1.2 a possible match is accepted only if Hevy sends it in a form that can be read', async () => {
  const { b, s } = await lost('workout', (x) => { x.mock.descriptionLimit = 20; });
  b.mock.workouts[0].exercises.pop();
  assert.equal((await look(b, s, 'workout')).why, 'possible_match');
  b.mock.read = on('/v1/workouts/workout-1', () => ({ id: 'workout-1', exercises: [] }));
  const r = await look(b, s, 'workout', { accept: 'workout-1' });
  assert.deepEqual([r.state, b.ledger.rows()[0]!.state], ['pending', 'unknown']);
  b.mock.read = null;
  assert.equal((await look(b, s, 'workout', { accept: 'workout-1' })).state, 'saved');
});
test('A1.2 guard: a row that cannot be read does not hide the one we look for', async () => {
  for (const kind of ['routine', 'workout'] as const) {
    const { b, s } = await lost(kind);
    addForeign(b, kind, session().startedAt);
    b.mock.read = on(`/v1/${LIST[kind]}`, (x) => ({ ...x, [LIST[kind]]: x[LIST[kind]].map((r: any) => (r.id.startsWith('other') ? { id: r.id, exercises: [] } : r)) }));
    const r = await look(b, s, kind);
    assert.deepEqual([r.state, r.id], ['saved', `${kind}-1`]);
  }
});
test('A1.2 guard: lists that can be read, with other things in them, still allow one confirmed retry', async () => {
  for (const kind of ['routine', 'workout'] as const) {
    const { b, s } = await lost(kind);
    b.mock[LIST[kind]] = [];
    addForeign(b, kind, session().startedAt);
    assert.equal((await look(b, s, kind)).state, 'not_found');
    assert.deepEqual([(await send(b, s, kind)).res.status, (await send(b, s, kind)).res.status, b.mock.posts().length], [201, 200, 2]);
  }
});

// ---------------------------------------------------------------- A1.3, other codes in the title
/** Since audit 1 the id is in a note. Everything about titles is for the routines that were saved before. */
const titled = (b: Browser) => { b.mock.beforeNotes = true; };
for (const [title, want] of [
  [`No Sled Half #1 #${ID}`, 'saved'],
  ['No Sled Half #1 #k3f9', 'pending'],
  ['No Sled Half #1', 'pending'],
  ['No Sled Half #2027', 'pending'],
  [`No Sled Half #${ID}9`, 'pending'],
  [`No Sled Half #1 #${ID}-b`, 'pending'],
  [`No Sled Half #${ID}B`, 'pending'],
  [`guard: No Sled Half #${ID} #1`, 'saved'],
  [`guard: No Sled Half #${ID.toUpperCase()}`, 'pending'],
  ['guard: No Sled Half #k3f9', 'pending'],
  ['guard: No Sled Half', 'pending'],
] as const) {
  const guard = title.startsWith('guard: '), t = title.replace('guard: ', '');
  test(`A1.3${guard ? ' guard:' : ''} a routine whose title is now "${t}" is ${want === 'saved' ? 'recognised' : 'a doubt'}, and is not saved twice`, async () => {
    const { b, s } = await lost('routine', titled);
    b.mock.routines[0].title = t;
    if (want === 'saved') return foundAgain(b, s, 'routine', 'routine-1');
    const r = await stillPending(b, s, 'routine', ['possible_match']);
    assert.equal(r.candidate.id, 'routine-1');
  });
}
test('A1.3 guard: a routine with another whole code is another routine, with or without codes before it', async () => {
  for (const title of ['No Sled Half #k3f9bbbbbb', 'No Sled Half #1 #k3f9bbbbbb']) {
    const { b, s } = await lost('routine', titled);
    b.mock.routines[0].title = title;
    assert.equal((await look(b, s, 'routine')).state, 'not_found', title);
  }
});
test('A1.3 guard: new routines carry the ten characters, in a note and not in the title', () => {
  const { title, exercises } = buildRoutine(buildPlan(PLAN), MAPPING, ID).routine;
  assert.doesNotMatch(title, /#/); assert.ok(exercises.at(-1)!.pinned_notes.some((n) => n.content.includes(`#${ID}.`)));
});

// ---------------------------------------------------------------- A1.3, saves from the version before
/** What commit 5d07e2f, the version in production, stored for these same saves with this same key. */
const BEFORE = { routine: 'umvf7NhXrcjQDO3VHprVPw', workout: 'y4OOVSFl48Nqr4-Blw6FSA' };
for (const kind of ['routine', 'workout'] as const) test(`A1.3${kind === 'workout' ? ' guard:' : ''} the fingerprint of a ${kind} is the one that commit 5d07e2f stored`, async () => {
  const b = new Browser(), s = await b.connect();
  assert.equal((await send(b, s, kind)).res.status, 201);
  assert.equal(b.ledger.rows()[0]!.print, BEFORE[kind]);
});
test('A1.3 routines saved by the version before: the same save is recognised, and other content is still a conflict', async () => {
  for (const state of ['saved', 'unknown'] as const) {
    const b = new Browser(), s = await b.connect();
    titled(b);
    if (state === 'unknown') b.mock.fault = 'drop_after';
    await send(b, s, 'routine');
    b.mock.fault = null; b.time += 121_000;
    for (const o of b.ledger.objects.values()) o.store.sql.exec('UPDATE op SET print = ?', BEFORE.routine);
    b.mock.routines[0].title = 'No Sled Half #k3f9';

    const other = { plan: { ...PLAN, format: 'F' } };
    assert.deepEqual([(await look(b, s, 'routine', other)).error, (await send(b, s, 'routine', other)).body.error], ['conflict', 'conflict']);
    const r = await look(b, s, 'routine');
    if (state === 'unknown') {
      assert.deepEqual([r.state, r.why, r.candidate?.id], ['pending', 'possible_match', 'routine-1'], 'four characters are not proof');
      assert.equal((await send(b, s, 'routine')).body.error, 'pending');
      assert.equal((await look(b, s, 'routine', { accept: 'routine-1' })).id, 'routine-1');
    } else assert.deepEqual([r.state, r.id], ['saved', 'routine-1']);
    const again = await send(b, s, 'routine');
    assert.deepEqual([again.res.status, again.body.id, b.mock.posts().length], [200, 'routine-1', 1]);
  }
});
test('A1.3 guard: of two routines of the same plan, the one offered is the one whose code begins the same', async () => {
  const { b, s } = await lost('routine', (x) => { titled(x); x.mock.titleLimit = 18; }, { id: 'q7x2bbbbbb' });
  assert.equal((await send(b, s, 'routine')).res.status, 201);
  for (const reverse of [false, true]) {
    if (reverse) b.mock.routines.reverse();
    assert.deepEqual(b.mock.routines.map((r) => r.title).sort(), ['No Sled Half #k3f9', 'No Sled Half #q7x2']);
    const r = await look(b, s, 'routine', { id: 'q7x2bbbbbb' });
    assert.deepEqual([r.why, r.candidate.id], ['possible_match', 'routine-1']);
  }
});
