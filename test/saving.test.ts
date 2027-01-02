// Saving once: the register, the search in Hevy after a lost answer, and when a retry is allowed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoutine, buildWorkout, verifySaved, type SavedWorkout } from '../src/core/hevy.ts';
import { buildPlan } from '../src/core/plan.ts';
import { routineEvidence, workoutEvidence, type SavedRoutine } from '../src/core/reconcile.ts';
import { ALL_GEAR } from '../src/core/stations.ts';
import { ABSENT_MS, KEEP_MS, Ledger, MAX_ROWS, QUIET_MS, SENDING_MS, type Command } from '../src/worker/ledger.ts';
import { MAX_SCAN, createApp } from '../src/worker/app.ts';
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
const register = (store = new LocalStorage()) => {
  const l = new Ledger(store);
  return (c: { do: Command['do'] } & Record<string, unknown>) => l.run({ kind: 'workout', id: 'a', print: 'P', now: 0, old: false, sentAt: 0, ...c } as unknown as Command) as any;
};
test('register: one claim per operation, and only an explicit refusal or a complete search frees it', () => {
  const run = register();
  let { go, gen } = run({ do: 'claim' });
  assert.equal(go, true);
  assert.equal(run({ do: 'claim' }).op.state, 'sending');
  assert.deepEqual(run({ do: 'claim', print: 'Q' }), { go: false, no: 'conflict' });
  assert.equal(run({ do: 'claim', id: 'b' }).op.id, 'a', 'same content under another id');
  assert.equal(run({ do: 'claim', id: 'c', print: 'Q' }).go, true, 'another workout');
  assert.equal(run({ do: 'claim', kind: 'routine', id: 'r1' }).go, true);
  assert.equal(run({ do: 'claim', kind: 'routine', id: 'r2' }).go, true, 'the same plan can be two routines');

  run({ do: 'settle', gen, outcome: 'refused' });
  ({ go, gen } = run({ do: 'claim' }));
  assert.equal(go, true);
  run({ do: 'settle', gen, outcome: 'unknown' });
  run({ do: 'settle', gen, outcome: 'refused' });
  assert.equal(run({ do: 'claim', now: 1e9 }).op.state, 'unknown', 'a late refusal does not free an unknown result');
  run({ do: 'settle', gen, outcome: 'absent', now: 1e9 });
  const expired = run({ do: 'claim', now: 1e9 + ABSENT_MS + 1 }).op;
  assert.equal(expired.state, 'unknown', 'an old search is no longer proof');
  assert.equal(run({ do: 'settle', gen, outcome: 'absent', now: 2e9 }).state, 'unknown', 'nor is one that began before it expired');
  run({ do: 'settle', gen: expired.gen, outcome: 'absent', now: 2e9 });
  ({ go, gen } = run({ do: 'claim', now: 2e9 + 5 }));
  assert.equal(go, true);
  assert.equal(run({ do: 'claim', now: 2e9 + 6 + SENDING_MS }).op.state, 'unknown', 'a claim that nobody closed');
  run({ do: 'settle', gen, outcome: { saved: 'w9' }, now: 3e9 });
  assert.deepEqual([run({ do: 'claim', now: 4e9 }).op.state, run({ do: 'claim', now: 4e9 }).op.hevyId], ['saved', 'w9']);
});

// Until commit f64eaa5 this test also asked that "it is in Hevy" were accepted from any attempt, because
// it only ever blocks a write. The re-audit showed why that is wrong: what an old search found may
// have been deleted since. Its id then took the place of the one the retry created, and sending the
// same workout again made a copy.
test('register: what was learned about one attempt, good or bad, does not change the next one', () => {
  for (const kind of ['workout', 'routine'] as const) {
    const run = register(), now = QUIET_MS, c = { kind, now };
    const first = run({ ...c, do: 'look' }).gen;
    run({ ...c, do: 'settle', gen: first, outcome: 'absent' });
    const second = run({ ...c, do: 'claim' }).gen;
    assert.notEqual(second, first);
    const late = () => [run({ ...c, do: 'settle', gen: first, outcome: { saved: 'w1' } }), run({ ...c, do: 'settle', gen: first, outcome: 'absent' }), run({ ...c, do: 'settle', gen: first, outcome: 'refused' }), run({ ...c, do: 'settle', gen: first, outcome: 'unknown' }), run({ ...c, do: 'scan', gen: first, scan: '{}' })];
    for (const r of late()) assert.deepEqual([r.state, r.gen, r.scan], ['sending', second, null], kind);
    run({ ...c, do: 'settle', gen: second, outcome: 'unknown' });
    for (const r of late()) assert.deepEqual([r.state, r.gen, r.scan], ['unknown', second, null], kind);
    assert.deepEqual([run({ ...c, do: 'settle', gen: second, outcome: { saved: 'w2' } }).state, run({ ...c, do: 'claim' }).op.hevyId], ['saved', 'w2']);
    // The result that arrived first stays, and nothing else about this attempt or an older one can free the row.
    for (const r of late()) assert.deepEqual([r.state, r.hevyId], ['saved', 'w2'], kind);
    run({ ...c, do: 'settle', gen: second, outcome: 'refused' }); run({ ...c, do: 'settle', gen: second, outcome: { saved: 'w3' } });
    assert.equal(run({ ...c, do: 'claim' }).op.hevyId, 'w2');
    // "It was deleted in Hevy" was said of one result. A newer attempt is not removed by it.
    run({ ...c, do: 'forget', gen: first }); assert.equal(run({ ...c, do: 'claim' }).go, false);
    run({ ...c, do: 'forget', gen: second }); assert.equal(run({ ...c, do: 'claim' }).go, true);
  }
});

test('register: two searches of one attempt that disagree leave it unknown, for a new one', () => {
  const run = register(), now = QUIET_MS, first = run({ do: 'look', now }).gen;
  run({ do: 'settle', now, gen: first, outcome: 'absent' });
  const after = run({ do: 'settle', now, gen: first, outcome: { saved: 'w1' } });
  assert.deepEqual([after.state, after.hevyId], ['unknown', null]); assert.notEqual(after.gen, first);
  assert.equal(run({ do: 'claim', now }).go, false, 'nothing is sent until they agree');
  // Neither of the two can speak again.
  for (const outcome of ['absent', { saved: 'w1' }]) assert.equal(run({ do: 'settle', now, gen: first, outcome }).state, 'unknown');
  assert.equal(run({ do: 'settle', now, gen: after.gen, outcome: { saved: 'w2' } }).hevyId, 'w2');
});

test('register: the age limit and the room only stop new writes', () => {
  const run = register();
  assert.deepEqual(run({ do: 'claim', old: true }), { go: false, no: 'too_old' });
  const { gen } = run({ do: 'claim' });
  assert.equal(run({ do: 'claim', old: true }).op.state, 'sending', 'it is on its way, so it is not "never sent"');
  run({ do: 'settle', gen, outcome: 'unknown' });
  for (let i = 1; i < MAX_ROWS; i++) assert.equal(run({ do: 'claim', id: `r${i}`, print: `P${i}` }).go, true);
  assert.deepEqual(run({ do: 'claim', id: 'x', print: 'X' }), { go: false, no: 'register_full' });
  assert.deepEqual(run({ do: 'look', id: 'x', print: 'X' }), { no: 'register_full' });
  assert.equal(run({ do: 'look' }).state, 'unknown', 'what is on record can still be checked');
  run({ do: 'settle', gen, outcome: 'absent' });
  assert.equal(run({ do: 'claim' }).go, true, 'and sent again, because it takes no more room');
});

test('register: a table from before the attempts had a code is completed, and keeps its rows', () => {
  const store = new LocalStorage();
  store.sql.exec(`CREATE TABLE op (kind TEXT NOT NULL, id TEXT NOT NULL, print TEXT NOT NULL, state TEXT NOT NULL, hevy_id TEXT, at INTEGER NOT NULL, touched INTEGER NOT NULL, scan TEXT, PRIMARY KEY (kind, id)) WITHOUT ROWID`);
  store.sql.exec(`INSERT INTO op VALUES ('workout', 'a', 'P', 'unknown', NULL, 0, 0, NULL)`);
  const run = register(store), row = run({ do: 'look' });
  assert.deepEqual([row.state, row.gen], ['unknown', '']);
  run({ do: 'settle', gen: '', outcome: 'absent' });
  assert.equal(run({ do: 'claim' }).go, true);
  assert.equal(run({ do: 'settle', gen: '', outcome: 'absent' }).state, 'sending');
});

test('register: old rows are removed, an empty one disappears, and it still works afterwards', async () => {
  const store = new LocalStorage(), l = new Ledger(store);
  const ask = async (c: object) => (await l.fetch(new Request('https://ledger/', { method: 'POST', body: JSON.stringify({ kind: 'workout', print: 'P', old: false, ...c }) }))).json();
  await ask({ do: 'claim', id: 'a', now: 1000 });
  await ask({ do: 'claim', id: 'b', print: 'Q', now: 5000 });
  assert.equal(store.alarmAt, 1000 + KEEP_MS);
  await l.alarm(1000 + KEEP_MS);
  assert.equal(store.sql.exec('SELECT * FROM op').toArray().length, 1);
  assert.equal(store.alarmAt, 5000 + KEEP_MS);
  await l.alarm(5000 + KEEP_MS);
  assert.throws(() => store.sql.exec('SELECT * FROM op'), /no such table/);
  assert.equal((await ask({ do: 'claim', id: 'a', now: 9000 })).go, true);
});

test('register: what it stores holds no training data, no name and no Hevy user id', async () => {
  const { b, s } = await lost('drop_after');
  b.mock.addLater(150, session().startedAt);
  assert.equal((await look(b, s)).why, 'searching');
  const all = JSON.stringify(b.ledger.rows()) + b.ledger.seen.join() + [...b.ledger.objects.keys()].join();
  for (const word of ['user-a', 'demo_a', s.account, 'GYM-A', 'Sled', 'MOCK', 'Half', String(session().startedAt), 'DO-NOT-LEAK']) assert.ok(!all.includes(word), word);
  assert.deepEqual(Object.keys(b.ledger.rows()[0]!), ['kind', 'id', 'print', 'state', 'hevy_id', 'at', 'touched', 'scan', 'gen']);
  // What it does hold, so that docs/SECURITY.md and the privacy page can say it exactly.
  const scan = () => JSON.parse(String(b.ledger.rows()[0]!.scan));
  assert.deepEqual(Object.keys(scan()), ['v', 'from', 'page', 'pages', 'total', 'ids', 'last', 'steady', 'maybe', 'close', 'unclear']);
  assert.ok(scan().ids.every((i: string) => i.length <= 13));
  const c = await lost('drop_after', (x) => { x.mock.descriptionLimit = 20; });
  c.b.mock.workouts[0].exercises.pop(); c.b.mock.workouts[0].id = 'workout-1-with-a-long-id';
  c.b.mock.workouts[0].start_time = new Date(Date.parse(c.b.mock.workouts[0].start_time) + 3_600_000).toISOString();
  c.b.mock.addLater(150, session().startedAt - 20_000);
  assert.equal((await look(c.b, c.s)).why, 'searching');
  assert.equal(JSON.parse(String(c.b.ledger.rows()[0]!.scan)).maybe, 'workout-1-with-a-long-id', 'a possible match is kept with its whole id');
});

test('a search in several requests remembers that something could not be read, and one begun by another version starts again', async () => {
  const { b, s } = await lost('drop_before');
  b.mock.addLater(150, session().startedAt);
  b.time += 3 * MIN;
  b.mock.read = (c, x) => (c.path === '/v1/workouts' && c.page === 1 ? { ...x, workouts: x.workouts.map((w: any, i: number) => (i ? w : { id: w.id, exercises: [] })) } : undefined);
  assert.equal((await look(b, s)).why, 'searching');
  b.mock.read = null;
  assert.deepEqual([(await look(b, s)).why, (await b.save(s)).body.error], ['unreadable', 'pending'], 'what was on the first page still counts');

  // The same search, half done by a version that did not write down which rules it followed.
  assert.equal((await look(b, s)).why, 'searching');
  for (const o of b.ledger.objects.values()) { const { v: _, ...old } = JSON.parse(String(b.ledger.rows()[0]!.scan)); o.store.sql.exec('UPDATE op SET scan = ?', JSON.stringify({ ...old, page: old.pages })); }
  const before = b.mock.calls.length;
  assert.equal((await look(b, s)).why, 'searching');
  assert.ok(b.mock.calls.length - before > 5, 'it reads from the first page');
  assert.equal((await look(b, s)).state, 'not_found');
});

test('a very long list: what one search keeps has a limit, and past it "not there" is never concluded', async () => {
  const { b, s } = await lost('drop_before');
  b.mock.addLater(MAX_SCAN + 1, session().startedAt - 29 * 86_400_000);
  b.time += 3 * MIN;
  let r: any, longest = 0;
  do { r = await look(b, s); longest = Math.max(longest, String(b.ledger.rows()[0]!.scan ?? '').length); } while (r.why === 'searching');
  assert.equal(r.why, 'too_long');
  assert.ok(longest < 90_000, `${longest} characters`);
  assert.equal((await b.save(s)).body.error, 'pending');
});

test('limit: with another SESSION_KEY the register starts empty, so a pending save is not recognised', async () => {
  const { b, s } = await lost('drop_after');
  b.env.SESSION_KEY = 'z'.repeat(48); b.jar.clear(); b.mock.used.clear();
  const t = await b.connect();
  assert.notEqual(t.account, s.account);
  assert.equal((await b.post('/api/workouts', t, body(s))).body.error, 'other_account', 'what the browser kept is refused');
  // docs/SECURITY.md says it: nothing is searched for first. If this ever changes, change the document.
  assert.equal((await b.save(t)).res.status, 201);
  assert.equal(b.mock.workouts.length, 2);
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
  const app = createApp({ fetch: b.mock.fetch, now: () => b.time, wait: async () => {} });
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
test('routines: found by the id in the title; if the title was cut, the athlete says whether it is that one', async () => {
  for (const titleLimit of [Infinity, 18, 7]) {
    const b = new Browser(), s = await b.connect();
    b.mock.beforeNotes = true; b.mock.titleLimit = titleLimit; b.mock.fault = 'drop_after';
    await b.post('/api/routines', s, routine(s));
    b.mock.fault = null;
    assert.equal((await b.post('/api/routines', s, routine(s))).body.error, 'pending');
    if (titleLimit < Infinity) {
      const r = await lookRoutine(b, s);
      assert.deepEqual([r.why, r.candidate.id], ['possible_match', 'routine-1'], b.mock.routines[0].title);
      assert.equal((await lookRoutine(b, s, { accept: 'routine-1' })).state, 'saved');
    }
    assert.deepEqual([(await lookRoutine(b, s)).state, b.mock.routines.length], ['saved', 1]);
    assert.equal((await b.post('/api/routines', s, routine(s))).body.id, 'routine-1');
  }
});
test('routines: a renamed and edited one is a doubt; one of the athlete with other exercises is not', async () => {
  const b = new Browser(), s = await b.connect();
  b.mock.beforeNotes = true; b.mock.fault = 'drop_after';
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
test('evidence for a workout that Hevy sent incomplete', () => {
  const sent = buildWorkout(session(), MAPPING), id = session().id, bench = [{ exercise_template_id: 'MOCK-BENCH', sets: [] }], HOUR = 3_600_000;
  const e = (o: Partial<SavedWorkout>, later = HOUR) => workoutEvidence(id, sent, { id: 'w', ...sent.workout, title: 'Chest', description: null, exercises: bench, start_time: new Date(Date.parse(sent.workout.start_time) + later).toISOString(), ...o });
  assert.equal(e({}), null, 'everything was read, and it is something else');
  for (const o of [{ title: '', unreadable: ['title'] }, { unreadable: ['exercises'] }, { start_time: '', unreadable: ['start_time'] }, { exercises: [], unreadable: ['description'] }] as Partial<SavedWorkout>[]) assert.equal(e(o), 'unclear', JSON.stringify(o.unreadable));
  assert.equal(e({ title: 'No Sled Half Simulation', unreadable: ['description'] }, 48 * HOUR), 'unclear', 'our title, and its marker may be in the part that is missing');
  // Another title, another start and other exercises are enough, even if the rest is missing.
  assert.equal(e({ unreadable: ['description'] }), null);
  assert.equal(e({ title: '', unreadable: ['title'] }, 48 * HOUR), null, 'two days away, with a description that has no marker');
});
test('evidence for a routine that Hevy sent incomplete', () => {
  const sent = buildRoutine(buildPlan(PLAN), MAPPING, 'k3f9aaaaaa'), at = Date.parse('2027-01-08T12:00:00Z');
  const e = (o: Partial<SavedRoutine>) => routineEvidence('k3f9aaaaaa', sent, at, { id: 'r', title: 'Push day', created_at: '2027-01-08T12:00:01Z', exercises: [{ exercise_template_id: 'MOCK-BENCH', sets: [] }], ...o });
  assert.equal(e({}), null);
  for (const o of [{ title: '', unreadable: ['title'] }, { created_at: '', unreadable: ['created_at'] }, { unreadable: ['exercises'] }] as Partial<SavedRoutine>[]) assert.equal(e(o), 'unclear', JSON.stringify(o.unreadable));
  assert.equal(e({ exercises: [] }), 'maybe', 'no exercises is not other exercises');
  assert.equal(e({ title: '', created_at: '2027-01-01T12:00:00Z', unreadable: ['title'] }), null, 'it was there before the save');
});
test('evidence for a routine', () => {
  const sent = buildRoutine(buildPlan(PLAN), MAPPING, 'k3f9aaaaaa'), at = Date.parse('2027-01-08T12:00:00Z');
  // As they were saved until audit 1: the id in the title, and no notes.
  const r: SavedRoutine = { id: 'r', title: 'No Sled Half #k3f9aaaaaa', created_at: '2027-01-08T12:00:01Z', exercises: sent.routine.exercises };
  const e = (o: Partial<SavedRoutine>) => routineEvidence('k3f9aaaaaa', sent, at, { ...r, ...o });
  assert.equal(e({}), 'same');
  assert.equal(e({ title: 'Race #k3f9aaaaaa', exercises: [], created_at: 'undefined' }), 'same', 'the whole id is enough');
  for (const title of ['No Sled Half #k3f9', 'No Sled Half #k', 'Race']) assert.equal(e({ title }), 'maybe', `${title}: the same work is not proof`);
  assert.equal(e({ title: 'No Sled Half #k3f9', created_at: '2026-01-01T12:00:00Z', exercises: [] }), 'maybe', 'nor is an old one with the same beginning proof of the contrary');
  assert.equal(e({ title: 'No Sled Half #k3f9bbbbbb' }), null, 'the id of another one');
  assert.equal(e({ title: 'Race', exercises: r.exercises.slice(1) }), 'maybe');
  assert.equal(e({ title: 'Race', created_at: 'undefined' }), 'maybe');
  // Until commit f64eaa5 this was null. A short code may also be something the athlete typed, such as
  // "#2027", so it does not say that it is another routine.
  assert.equal(e({ title: 'No Sled Half #zzzz' }), 'maybe');
  for (const title of ['No Sled Half #1 #k3f9aaaaaa', 'No Sled Half #k3f9aaaaaa, Friday', 'No Sled Half#k3f9aaaaaa']) assert.equal(e({ title }), 'same', title);
  for (const title of ['#k3f9aaaaaab', '#k3f9aaaaaa-b', '#k3f9aaaaaa_2', '#k3f9aaaaaaé', '#K3F9aaaaaa', 'k3f9aaaaaa']) assert.equal(e({ title, exercises: [], created_at: '2026-01-01T12:00:00Z' }), 'maybe', `${title}: the id is not whole, or not a code`);
  assert.equal(e({ title: 'No Sled Half #1 #k3f9bbbbbb' }), null, 'the whole id of another one, after another code');
  assert.equal(e({ title: 'Race', created_at: '2027-01-01T12:00:00Z' }), null, 'it was there before');
});
