// Saving once: the register, the search in Hevy after a lost answer, and when a retry is allowed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoutine, buildWorkout, verifySaved, type SavedWorkout } from '../src/core/hevy.ts';
import { buildPlan } from '../src/core/plan.ts';
import { routineEvidence, workoutEvidence, type SavedRoutine } from '../src/core/reconcile.ts';
import { ALL_GEAR } from '../src/core/stations.ts';
import { ABSENT_MS, KEEP_MS, Ledger, QUIET_MS, SENDING_MS, type Command } from '../src/worker/ledger.ts';
import { createApp } from '../src/worker/app.ts';
import { Browser } from './browser.ts';
import { LocalStorage } from './ledger.ts';
import type { Fault } from './mock-hevy.ts';
import { MAPPING, session } from './helpers.ts';

const PLAN = { division: 'MO', format: 'H', minutes: 60, gear: ALL_GEAR.filter((g) => g !== 'sled'), runMode: 'treadmill' } as const;
const body = (s: any, extra: object = {}) => ({ account: s.account, confirmed: true, performed: true, record: session(), mapping: MAPPING, ...extra });
const routine = (s: any, extra: object = {}) => ({ account: s.account, confirmed: true, id: 'k3f9aaaaaa', plan: PLAN, mapping: MAPPING, ...extra });
const look = async (b: Browser, s: any, extra: object = {}) => (await b.post('/api/workouts/check', s, body(s, extra))).body;
const lookRoutine = async (b: Browser, s: any, extra: object = {}) => (await b.post('/api/routines/check', s, routine(s, extra))).body;
/** Connected, and with one save whose answer was lost. */
async function lost(fault: Fault, setup: (b: Browser) => void = () => {}) {
  const b = new Browser(), s = await b.connect();
  setup(b); b.mock.fault = fault;
  assert.equal((await b.save(s)).body.error, 'unknown_outcome');
  b.mock.fault = null;
  return { b, s };
}
const MIN = 60_000;

// ---------------------------------------------------------------- register
test('register: one claim per operation, and only an explicit refusal or a complete search frees it', () => {
  const l = new Ledger(new LocalStorage());
  const run = (c: Partial<Command> & { do: Command['do'] }) => l.run({ kind: 'workout', id: 'a', print: 'P', now: 0, ...c } as Command) as any;
  assert.deepEqual(run({ do: 'claim' }), { go: true });
  assert.equal(run({ do: 'claim' }).op.state, 'sending');
  assert.deepEqual(run({ do: 'claim', print: 'Q' } as any), { go: false, conflict: true });
  assert.equal(run({ do: 'claim', id: 'b' } as any).op.id, 'a', 'same content under another id');
  assert.deepEqual(run({ do: 'claim', id: 'c', print: 'Q' } as any), { go: true }, 'another workout');
  assert.deepEqual(run({ do: 'claim', kind: 'routine', id: 'r1' } as any), { go: true });
  assert.deepEqual(run({ do: 'claim', kind: 'routine', id: 'r2' } as any), { go: true }, 'the same plan can be two routines');

  run({ do: 'settle', outcome: 'refused' } as any);
  assert.deepEqual(run({ do: 'claim' }), { go: true });
  run({ do: 'settle', outcome: 'unknown' } as any);
  run({ do: 'settle', outcome: 'refused' } as any);
  assert.equal(run({ do: 'claim', now: 1e9 }).op.state, 'unknown', 'a late refusal does not free an unknown result');
  run({ do: 'settle', outcome: 'absent', now: 1e9 } as any);
  assert.equal(run({ do: 'claim', now: 1e9 + ABSENT_MS + 1 }).op.state, 'unknown', 'an old search is no longer proof');
  run({ do: 'settle', outcome: 'absent', now: 2e9 } as any);
  assert.deepEqual(run({ do: 'claim', now: 2e9 + 5 }), { go: true });
  assert.equal(run({ do: 'claim', now: 2e9 + 6 + SENDING_MS }).op.state, 'unknown', 'a claim that nobody closed');
  run({ do: 'settle', outcome: { saved: 'w9' }, now: 3e9 } as any);
  assert.deepEqual([run({ do: 'claim', now: 4e9 }).op.state, run({ do: 'claim', now: 4e9 }).op.hevyId], ['saved', 'w9']);
});

test('register: old rows are removed, an empty one disappears, and it still works afterwards', async () => {
  const store = new LocalStorage(), l = new Ledger(store);
  const ask = async (c: object) => (await l.fetch(new Request('https://ledger/', { method: 'POST', body: JSON.stringify({ kind: 'workout', print: 'P', ...c }) }))).json();
  await ask({ do: 'claim', id: 'a', now: 1000 });
  await ask({ do: 'claim', id: 'b', print: 'Q', now: 5000 });
  assert.equal(store.alarmAt, 1000 + KEEP_MS);
  await l.alarm(1000 + KEEP_MS);
  assert.equal(store.sql.exec('SELECT * FROM op').toArray().length, 1);
  assert.equal(store.alarmAt, 5000 + KEEP_MS);
  await l.alarm(5000 + KEEP_MS);
  assert.throws(() => store.sql.exec('SELECT * FROM op'), /no such table/);
  assert.deepEqual(await ask({ do: 'claim', id: 'a', now: 9000 }), { go: true });
});

test('register: what it stores holds no training data, no name and no Hevy user id', async () => {
  const { b, s } = await lost('drop_after');
  b.mock.addLater(150, session().startedAt);
  assert.equal((await look(b, s)).why, 'searching');
  const all = JSON.stringify(b.ledger.rows()) + b.ledger.seen.join() + [...b.ledger.objects.keys()].join();
  for (const word of ['user-a', 'demo_a', s.account, 'GYM-A', 'Sled', 'MOCK', 'Half', String(session().startedAt), 'DO-NOT-LEAK']) assert.ok(!all.includes(word), word);
  assert.deepEqual(Object.keys(b.ledger.rows()[0]!), ['kind', 'id', 'print', 'state', 'hevy_id', 'at', 'touched', 'scan']);
});

// ---------------------------------------------------------------- saving
test('a repeated request gets the result of the first one, with the same Hevy id', async () => {
  const b = new Browser(), s = await b.connect();
  const first = await b.save(s), second = await b.save(s);
  assert.deepEqual([first.res.status, second.res.status, second.body.id, second.body.replayed], [201, 200, first.body.id, true]);
  assert.deepEqual(second.body.sent, first.body.sent);
});

test('the same workout from two tabs, with two ids, is written once and both learn which one', async () => {
  const b = new Browser(), s = await b.connect();
  b.mock.latency = 100;
  const other = { ...session(), id: 'bbbbbbbbbb' };
  const r = await Promise.all([b.save(s), b.save(s, { record: other })]);
  assert.equal(b.mock.workouts.length, 1);
  // Either of them can arrive first.
  const won = r.find((x) => x.res.status === 201)!.body.op, late = r.find((x) => x.res.status !== 201)!;
  assert.deepEqual([late.res.status, late.body], [409, { error: 'pending', op: won }]);
  const found = await look(b, s, { record: won === other.id ? session() : other });
  assert.deepEqual([found.state, found.op, found.id], ['saved', won, 'workout-1']);
  assert.deepEqual(verifySaved(found.sent, (await b.go('/api/workouts/workout-1')).body), []);
});

test('deleted in Hevy: a new confirmation saves it again, an old request does not', async () => {
  const b = new Browser(), s = await b.connect();
  await b.save(s);
  b.mock.workouts = [];
  assert.equal((await b.save(s)).res.status, 200);
  assert.equal(b.mock.workouts.length, 0);
  assert.equal((await b.save(s, { record: { ...session(), id: 'bbbbbbbbbb' } })).res.status, 201);
  assert.equal(b.mock.workouts.length, 1);
});

test('the same id with other content is refused, and so is a workout older than the register remembers', async () => {
  const b = new Browser(), s = await b.connect();
  await b.save(s);
  assert.deepEqual((await b.save(s, { record: session({ level: 9 }) })).body, { error: 'conflict' });
  assert.equal((await b.post('/api/workouts/check', s, body(s, { record: session({ level: 9 }) }))).res.status, 409);
  assert.deepEqual((await b.save(s, { record: session({ id: 'cccccccccc', day: -30 }) })).body, { error: 'too_old' });
  assert.equal(b.mock.posts().length, 1);
  assert.ok(KEEP_MS > 30 * 86_400_000);
});

test('without the register nothing is sent; if it fails after the save, a copy is still impossible', async () => {
  const b = new Browser(), s = await b.connect();
  b.ledger.down = true;
  const r = await b.save(s);
  assert.deepEqual([r.res.status, r.body, b.mock.posts().length], [503, { error: 'register_down' }, 0]);
  b.ledger.down = false;
  b.mock.latency = 100;
  const saving = b.save(s);
  while (!b.mock.posts().length) await new Promise((done) => setTimeout(done, 1));
  b.ledger.down = true;
  assert.equal((await saving).res.status, 201);
  b.ledger.down = false;
  assert.equal((await b.save(s)).body.error, 'pending');
  b.time += SENDING_MS + 1;
  assert.equal((await look(b, s)).state, 'saved');
  assert.equal(b.mock.posts().length, 1);
});

test('a save keeps running when the athlete closes the page', async () => {
  const b = new Browser(), s = await b.connect();
  const kept: Promise<unknown>[] = [];
  const app = createApp({ fetch: b.mock.fetch, now: () => b.time });
  const headers = { origin: 'https://no-sled.example', 'content-type': 'application/json', 'x-ns-csrf': s.csrf, cookie: [...b.jar].map(([k, v]) => `${k}=${v}`).join('; ') };
  await app(new Request('https://no-sled.example/api/workouts', { method: 'POST', headers, body: JSON.stringify(body(s)) }), b.env, { waitUntil: (w) => { kept.push(w); } });
  assert.equal(kept.length, 1);
  await kept[0];
  assert.equal(b.ledger.rows()[0]!.state, 'saved');
});

test('limits: a 429 for the address or for the account frees the id, so the same save can be sent later', async () => {
  for (const window of ['address', 'workouts'] as const) {
    const b = new Browser(), s = await b.connect();
    b.mock.quota[window] = 0;
    const r = await b.save(s);
    assert.deepEqual([r.res.status, r.body], [429, { error: 'rate_limited' }], window);
    b.mock.quota[window] = Infinity;
    assert.equal((await b.save(s)).res.status, 201, window);
  }
  const b = new Browser(), s = await b.connect();
  b.mock.quota.workouts = 0;
  assert.equal((await b.go('/api/workouts?page=1')).res.status, 200, 'the daily limit for saving does not stop reading');
  assert.equal((await b.post('/api/routines', s, routine(s))).res.status, 201);
});

// ---------------------------------------------------------------- searching after a lost answer
test('every useless answer is found afterwards, and no retry is possible before', async () => {
  for (const fault of ['drop_after', 'timeout', 'no_json', 'null_body', 'empty_object', 'no_id', 'bad_id'] as Fault[]) {
    const { b, s } = await lost(fault);
    assert.deepEqual((await b.save(s)).body, { error: 'pending', op: 'aaaaaaaaaa' });
    const r = await look(b, s);
    assert.deepEqual([r.state, r.id], ['saved', 'workout-1'], String(fault));
    assert.equal((await b.save(s)).body.id, 'workout-1');
    assert.equal(b.mock.posts().length, 1);
  }
});

test('a workout on page 4 is found; on page 26, in several requests within the free limits', async () => {
  const near = await lost('drop_after');
  near.b.mock.addLater(30, session().startedAt);
  assert.equal((await look(near.b, near.s)).state, 'saved');

  const { b, s } = await lost('drop_after');
  b.mock.addLater(250, session().startedAt);
  const answers = [];
  for (let i = 0; i < 5; i++) {
    const before = b.mock.calls.length, r = await look(b, s);
    assert.ok(b.mock.calls.length - before <= 13, 'outgoing requests per check');
    answers.push(r.why ?? r.state);
    if (r.state === 'saved') break;
  }
  assert.deepEqual(answers, ['searching', 'searching', 'saved']);
  assert.equal(b.ledger.rows()[0]!.scan, null, 'the progress of the search is not kept');
});

test('not in Hevy: a retry needs a complete search that began late enough, and it expires', async () => {
  const { b, s } = await lost('drop_before');
  b.mock.addLater(25, session().startedAt);
  const early = await look(b, s);
  assert.deepEqual([early.why, early.waitS], ['too_soon', QUIET_MS / 1000]);
  assert.equal((await b.save(s)).body.error, 'pending');
  b.time += 2 * MIN;
  const r = await look(b, s);
  assert.deepEqual([r.state, r.checked], ['not_found', 25]);
  b.time += ABSENT_MS + 1;
  assert.equal((await b.save(s)).body.error, 'pending', 'the search is too old');
  b.mock.addLater(100, session().startedAt + 1000);
  assert.equal((await look(b, s)).why, 'searching');
  assert.equal((await b.save(s)).body.error, 'pending', 'a new search that is not finished does not revive the old one');
  assert.equal((await look(b, s)).state, 'not_found');
  b.mock.latency = 100;
  const two = await Promise.all([b.save(s), b.save(s)]);
  assert.deepEqual(two.map((x) => x.res.status).sort(), [201, 409]);
  assert.equal(b.mock.workouts.filter((w) => w.title.startsWith('No Sled')).length, 1);
});

test('a list that changes during the search, or a count that does not add up, proves nothing', async () => {
  const { b, s } = await lost('drop_before');
  b.mock.addLater(150, session().startedAt);
  b.time += 3 * MIN;
  assert.equal((await look(b, s)).why, 'searching');
  b.mock.workouts.pop(); // deleted from a page that was already read: another one moved into it
  assert.equal((await look(b, s)).why, 'incomplete');
  assert.equal((await b.save(s)).body.error, 'pending');
  assert.equal((await look(b, s)).why, 'searching');
  assert.equal((await look(b, s)).state, 'not_found');
});

test('marker cut or gone: recognised by its start and exercises; if those changed too, the athlete decides', async () => {
  const cut = await lost('drop_after', (b) => { b.mock.descriptionLimit = 120; });
  assert.equal((await look(cut.b, cut.s)).state, 'saved');

  const { b, s } = await lost('drop_after', (x) => { x.mock.descriptionLimit = 120; });
  b.mock.workouts[0].exercises.pop();
  b.time += 3 * MIN;
  const r = await look(b, s);
  assert.deepEqual([r.why, r.candidate.id], ['possible_match', 'workout-1']);
  assert.equal((await b.save(s)).body.error, 'pending');
  b.mock.addLater(1, session().startedAt);
  assert.equal((await b.post('/api/workouts/check', s, body(s, { accept: 'other-2' }))).res.status, 422, 'not a candidate');
  assert.deepEqual([(await look(b, s, { accept: 'workout-1' })).state, (await b.save(s)).body.id], ['saved', 'workout-1']);
  assert.equal(b.mock.posts().length, 1);
});

test('a save this register never saw is searched for before it can be sent again', async () => {
  const b = new Browser(), s = await b.connect();
  const sentAt = b.time - 5 * MIN;
  assert.equal((await look(b, s, { sentAt })).state, 'not_found');
  assert.equal((await b.save(s)).res.status, 201);
  const c = new Browser(), t = await c.connect();
  assert.equal((await look(c, t)).why, 'too_soon', 'sent a moment ago, as far as anyone knows');
});

test('another account cannot look into a save, and has its own register', async () => {
  const { b, s } = await lost('drop_after');
  b.jar.clear();
  const other = await b.connect('code-b');
  assert.equal((await b.post('/api/workouts/check', other, body(s))).res.status, 409);
  assert.equal((await look(b, other, { sentAt: b.time - 5 * MIN })).state, 'not_found');
  assert.equal(b.ledger.objects.size, 2);
});

test('each new sign-in has its own time, so a reconnection can be told from a reload', async () => {
  const b = new Browser(), first = await b.connect();
  b.time += MIN;
  assert.equal((await b.go('/api/session')).body.since, first.since);
  const { body: done } = await b.save(first);
  b.time += MIN; b.mock.used.clear();
  assert.ok((await b.connect()).since > done.at && done.at > first.since);
});

// ---------------------------------------------------------------- routines
test('routines: found by their code, or by their exercises when the title was cut', async () => {
  for (const titleLimit of [Infinity, 7]) {
    const b = new Browser(), s = await b.connect();
    b.mock.titleLimit = titleLimit; b.mock.fault = 'drop_after';
    await b.post('/api/routines', s, routine(s));
    b.mock.fault = null;
    assert.equal((await b.post('/api/routines', s, routine(s))).body.error, 'pending');
    assert.deepEqual([(await lookRoutine(b, s)).state, b.mock.routines.length], ['saved', 1]);
    assert.equal((await b.post('/api/routines', s, routine(s))).body.id, 'routine-1');
  }
});
test('routines: a renamed and edited one is a doubt; one of the athlete with other exercises is not', async () => {
  const b = new Browser(), s = await b.connect();
  b.mock.fault = 'drop_after';
  await b.post('/api/routines', s, routine(s));
  b.mock.fault = null;
  Object.assign(b.mock.routines[0], { title: 'My race day', exercises: b.mock.routines[0].exercises.slice(1) });
  b.time += 3 * MIN;
  assert.equal((await lookRoutine(b, s)).why, 'possible_match');
  b.mock.routines[0].exercises = [{ exercise_template_id: 'MOCK-BENCH', sets: [] }];
  assert.equal((await lookRoutine(b, s)).state, 'not_found');
  assert.equal((await b.post('/api/routines', s, routine(s))).res.status, 201);
});

// ---------------------------------------------------------------- evidence, piece by piece
test('evidence for a workout', () => {
  const sent = buildWorkout(session(), MAPPING), id = session().id;
  const e = (f: (w: SavedWorkout) => void) => { const w: SavedWorkout = structuredClone({ id: 'w', ...sent.workout }); f(w); return workoutEvidence(id, sent, w); };
  const other = buildWorkout(session({ id: 'bbbbbbbbbb', day: 1 }), MAPPING).workout;
  assert.equal(e(() => {}), 'same');
  assert.equal(e((w) => { w.start_time = other.start_time; w.exercises = []; w.title = 'x'; }), 'same', 'the id is enough');
  assert.equal(e((w) => { w.description = null; }), 'same');
  assert.equal(e((w) => { w.description = null; w.exercises = []; w.title = 'x'; }), 'maybe', 'same start');
  assert.equal(e((w) => { w.description = null; w.start_time = '?'; }), 'maybe');
  assert.equal(e((w) => { w.description = ''; w.start_time = new Date(Date.parse(w.start_time) + 3_600_000).toISOString(); w.exercises = []; }), 'maybe', 'our title, an hour later');
  assert.equal(workoutEvidence(id, sent, { id: 'o', ...other }), null, 'another No Sled session');
  assert.equal(e((w) => { w.description = 'Chest'; w.title = 'Chest'; w.exercises = []; w.start_time = '2026-01-01T10:00:00Z'; }), null);
});
test('evidence for a routine', () => {
  const sent = buildRoutine(buildPlan(PLAN), MAPPING, 'k3f9aaaaaa'), at = Date.parse('2027-01-08T12:00:00Z');
  const r: SavedRoutine = { id: 'r', title: sent.routine.title, created_at: '2027-01-08T12:00:01Z', exercises: sent.routine.exercises };
  const e = (o: Partial<SavedRoutine>) => routineEvidence('k3f9aaaaaa', sent, at, { ...r, ...o });
  assert.equal(e({}), 'same');
  assert.equal(e({ title: 'Race' }), 'same');
  assert.equal(e({ title: 'Race', exercises: r.exercises.slice(1) }), 'maybe');
  assert.equal(e({ title: 'Race', created_at: 'undefined' }), 'maybe');
  assert.equal(e({ title: 'No Sled Half #zzzz' }), null);
  assert.equal(e({ title: 'Race', created_at: '2027-01-01T12:00:00Z' }), null, 'it was there before');
});
