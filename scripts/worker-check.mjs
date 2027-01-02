// The built Worker inside workerd, Cloudflare's own runtime, with a real SQLite Durable Object and
// a SIMULATED Hevy. It covers what the other tests cannot: that the register works as Cloudflare
// runs it, and that it still works on the storage that the deployed version left behind.
// Needs the workerd binary that `npm ci` installs for this computer, and the history of the
// repository, because it builds the deployed version from its commit.
//   REAL_CLOCK=1   wait the two minutes of each search for real, instead of moving the clock
// Plain JavaScript, because the types of Miniflare and those of the page cannot be loaded together.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { Miniflare, Response as MfResponse, convertV4MiniflareOptions } from 'miniflare';
import { Browser } from '../test/browser.ts';
import { MAPPING, session } from '../test/helpers.ts';
import { expectedFinding, oldCheckDuringRetry, oldFindingDuringRetry } from '../test/races.ts';
import { ALL_GEAR } from '../src/core/stations.ts';

/** The version in production. Its rows are still there after an update. */
const DEPLOYED = '5d07e2f6f2fcd40f3142b132016353660e914d8d';
const temp = mkdtempSync(join(tmpdir(), 'no-sled-workerd-'));
async function buildDeployed() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 24 });
  for (const f of git('ls-tree', '-r', '--name-only', DEPLOYED, 'src').trim().split('\n')) {
    mkdirSync(dirname(join(temp, f)), { recursive: true });
    writeFileSync(join(temp, f), git('show', `${DEPLOYED}:${f}`));
  }
  const out = await build({ entryPoints: [join(temp, 'src/worker/index.ts')], bundle: true, format: 'esm', target: 'es2022', external: ['cloudflare:workers'], write: false });
  return out.outputFiles[0].text;
}
// The built Worker is not touched: this runs before it and only moves its clock.
const CLOCK = `import worker from './worker.js';
export { WriteLedger } from './worker.js';
const real = Date.now.bind(Date);
export default { fetch(req, env, ctx) { const ms = Number(req.headers.get('x-test-clock')); Date.now = () => real() + ms; return worker.fetch(req, env, ctx); } };`;

/** The rows that a Worker left on disk, read once it has stopped. */
function rowsOn(storage) {
  const files = readdirSync(storage, { recursive: true }).filter((f) => f.endsWith('.sqlite') && !f.includes('metadata'));
  return files.flatMap((f) => { const db = new DatabaseSync(join(storage, f)); try { return db.prepare('SELECT * FROM op ORDER BY id').all(); } catch { return []; } finally { db.close(); } });
}

/** A browser in front of a Worker that runs in workerd. `storage` is a folder that outlives it. */
async function start(worker, storage, b = new Browser()) {
  let shift = 0;
  b.mock.now = () => Date.now() + shift;
  b.mock.routineLimit = Infinity;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: [{ type: 'ESModule', path: 'clock.js', contents: CLOCK }, { type: 'ESModule', path: 'worker.js', contents: worker }],
    compatibilityDate: /"compatibility_date": "([\d-]+)"/.exec(readFileSync('wrangler.jsonc', 'utf8'))[1],
    bindings: { HEVY_CLIENT_ID: b.env.HEVY_CLIENT_ID, HEVY_CLIENT_SECRET: b.env.HEVY_CLIENT_SECRET, SESSION_KEY: b.env.SESSION_KEY, HEVY_ADDS_EXERCISES: 'yes' },
    serviceBindings: { ASSETS: () => new MfResponse('page') },
    durableObjects: { LEDGER: { className: 'WriteLedger', useSQLite: true } },
    ...(storage ? { resourcePersistencePath: storage } : {}),
    // Everything the Worker asks of the outside world goes to the simulated Hevy, which refuses any other host.
    outboundService: async (req) => {
      try {
        const r = await b.mock.fetch(req.url, { method: req.method, headers: [...req.headers], ...(req.method === 'GET' ? {} : { body: await req.text() }) });
        return new MfResponse(await r.text(), { status: r.status, headers: [...r.headers] });
      } catch { return new MfResponse(null, { status: 502 }); }
    },
  }));
  b.app = async (req) => {
    const r = await mf.dispatchFetch(req.url, { method: req.method, headers: [...req.headers, ['x-test-clock', String(shift)]], redirect: 'manual', ...(req.method === 'GET' ? {} : { body: await req.text() }) });
    const headers = new Headers();
    r.headers.forEach((v, k) => { if (k !== 'set-cookie') headers.set(k, v); });
    for (const c of r.headers.getSetCookie()) headers.append('set-cookie', c);
    return new Response(r.status === 303 ? null : await r.text(), { status: r.status, headers });
  };
  const skip = (ms) => { if (!process.env.REAL_CLOCK) { shift += ms; return; } return new Promise((done) => setTimeout(done, ms)); };
  /** A new connection to an account with nothing in it, so that every list fits in one page. */
  const connect = async () => { b.jar.clear(); b.mock.used.clear(); Object.assign(b.mock, { workouts: [], routines: [], fault: null, read: null, hold: null }); return b.connect(); };
  return { b, mf, skip, connect };
}
const { b, mf, skip, connect } = await start(readFileSync('dist/worker.js', 'utf8'));
const PLAN = { division: 'MO', format: 'H', minutes: 60, gear: ALL_GEAR.filter((g) => g !== 'sled'), runMode: 'treadmill' };
const both = (s) => ({ account: s.account, confirmed: true, mapping: MAPPING });
const OP = {
  workout: (s, id, minutesAgo) => ({ ...both(s), performed: true, record: record(id, minutesAgo) }),
  routine: (s, id) => ({ ...both(s), id, plan: PLAN }),
};
const check = async (b, s, kind, op, extra = {}) => (await b.post(`/api/${kind}s/check`, s, { ...op, ...extra })).body;
const send = async (b, s, kind, op) => { const r = await b.post(`/api/${kind}s`, s, op); return [r.res.status, r.body.id ?? r.body.error]; };
/** A routine that Hevy stored and whose answer was lost, two minutes later. */
async function lostRoutine(id) {
  const s = await connect(), op = OP.routine(s, id);
  b.mock.fault = 'drop_after';
  assert.deepEqual(await send(b, s, 'routine', op), [502, 'unknown_outcome']);
  b.mock.fault = null;
  await skip(121_000);
  return { s, op, saved: b.mock.routines.at(-1), before: b.mock.routines.length };
}

const record = (id, minutesAgo) => ({ ...session({ id }), startedAt: Math.floor(Date.now() / 1000) - minutesAgo * 60 });
const look = async (s, r) => (await b.post('/api/workouts/check', s, { account: s.account, confirmed: true, performed: true, record: r, mapping: MAPPING })).body;
const steps = [
  ['five identical requests at once write one workout', async () => {
    const s = await b.connect(), r = record('aaaaaaaaaa', 90);
    b.mock.latency = 150;
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => b.save(s, { record: r })));
    b.mock.latency = 0;
    assert.equal(b.mock.workouts.length, 1);
    assert.deepEqual(all.map((x) => x.res.status).sort(), [201, 409, 409, 409, 409]);
    assert.equal((await b.save(s, { record: r })).body.replayed, true);
  }],
  ['a lost answer blocks a copy until the workout is found', async () => {
    b.mock.used.clear();
    const s = await b.connect(), r = record('bbbbbbbbbb', 60);
    b.mock.fault = 'no_json';
    assert.equal((await b.save(s, { record: r })).body.error, 'unknown_outcome');
    b.mock.fault = null;
    b.mock.addLater(30, r.startedAt);
    assert.equal((await b.save(s, { record: r })).body.error, 'pending');
    assert.equal((await look(s, r)).state, 'saved');
    assert.equal(b.mock.posts().length, 2);
  }],
  ['five requests at once add one exercise of the athlete, and it stays one', async () => {
    const s = await connect(), add = () => b.post('/api/exercises', s, { account: s.account, confirmed: true, code: 'tsp' });
    b.mock.latency = 150;
    const all = await Promise.all([1, 2, 3, 4, 5].map(add));
    b.mock.latency = 0;
    assert.ok(all.some((r) => r.res.status === 201));
    assert.deepEqual([(await add()).body.template.id, b.mock.own.length, b.mock.added().length], ['own-1', 1, 1]);
  }],
  ['another account has its own register', async () => {
    b.jar.clear(); b.mock.used.clear();
    const s = await b.connect('code-b');
    assert.equal((await b.save(s, { record: record('cccccccccc', 30) })).res.status, 201);
    assert.equal((await mf.listDurableObjectIds('WriteLedger')).length, 2);
  }],
  ...['workout', 'routine'].flatMap((kind) => ['on_its_way', 'lost'].map((retry, i) => [`${kind}: an old check that ends during a retry (${retry}) does not allow a third request`, async () => {
    const s = await connect(), op = OP[kind](s, `${kind[0]}${i}dddddddd`, 200 + i);
    const r = await oldCheckDuringRetry(b, s, kind, op, b.mock.now(), retry);
    assert.equal(r.created, 1, `${r.created} were created in Hevy`);
    assert.notEqual(r.late.state, 'not_found');
    assert.deepEqual([r.third.res.status, r.third.body.error], [409, 'pending']);
    const end = (await b.post(`/api/${kind}s/check`, s, op)).body;
    assert.equal(end.state, 'saved');
  }])),
  ...['workout', 'routine'].flatMap((kind) => ['on_its_way', 'lost'].map((retry, i) => [`A1.1 ${kind}: an old check that had found a deleted one does not touch the retry (${retry})`, async () => {
    const s = await connect(), op = OP[kind](s, `${kind[0]}${i}eeeeeeee`, 300 + 10 * i);
    const twin = kind === 'workout' ? { ...op, record: { ...op.record, id: `${kind[0]}${i}ffffffff` } } : undefined;
    assert.deepEqual(await oldFindingDuringRetry(b, s, kind, op, skip, retry, twin), expectedFinding(kind, retry));
  }])),
  ['A1.2 a routine listed with only its id does not prove that it is not there', async () => {
    const { s, op, saved, before } = await lostRoutine('g0gggggggg');
    b.mock.read = (c, x) => (c.path === '/v1/routines' ? { ...x, routines: x.routines.map((r) => (r.id === saved.id ? { id: r.id, exercises: [] } : r)) } : undefined);
    const r = await check(b, s, 'routine', op);
    b.mock.read = null;
    assert.deepEqual([r.state, r.why, await send(b, s, 'routine', op), b.mock.routines.length], ['pending', 'unreadable', [409, 'pending'], before]);
    assert.deepEqual([(await check(b, s, 'routine', op)).id, await send(b, s, 'routine', op), b.mock.routines.length], [saved.id, [200, saved.id], before]);
  }],
  ['A1.3 a routine with another code before its own is recognised', async () => {
    const { s, op, saved, before } = await lostRoutine('k3f9abcd12');
    saved.title = 'No Sled Half #1 #k3f9abcd12';
    const r = await check(b, s, 'routine', op);
    assert.deepEqual([r.state, r.id, await send(b, s, 'routine', op), b.mock.routines.length], ['saved', saved.id, [200, saved.id], before]);
  }],
  ['A1.3 after updating the deployed version, on the same storage, its saves are recognised and not repeated', async () => {
    const storage = join(temp, 'storage'), old = await start(await buildDeployed(), storage);
    const s = await old.connect(), ops = {};
    for (const [kind, name, fault, id] of [['routine', 'saved', null, 'k3f9aaaaaa'], ['routine', 'lost', 'drop_after', 'q7x2bbbbbb'], ['workout', 'saved', null, 'm1aaaaaaaa'], ['workout', 'lost', 'drop_after', 'm2bbbbbbbb']]) {
      const op = OP[kind](s, id, name === 'saved' ? 90 : 60);
      old.b.mock.fault = fault;
      assert.equal((await send(old.b, s, kind, op))[0], fault ? 502 : 201);
      old.b.mock.fault = null;
      ops[`${kind} ${name}`] = { kind, op, id: old.b.mock[`${kind}s`].at(-1).id };
    }
    assert.deepEqual(old.b.mock.routines.map((r) => r.title), ['No Sled Half #k3f9', 'No Sled Half #q7x2']);
    await old.mf.dispose();
    // What it left behind: no `gen` column, and the four saves. Without this the rest proves nothing.
    const rows = rowsOn(storage);
    assert.deepEqual(rows.map((r) => [r.kind, r.id, r.state, 'gen' in r]), [['routine', 'k3f9aaaaaa', 'saved', false], ['workout', 'm1aaaaaaaa', 'saved', false], ['workout', 'm2bbbbbbbb', 'unknown', false], ['routine', 'q7x2bbbbbb', 'unknown', false]], 'the storage of the version before');

    const now = await start(readFileSync('dist/worker.js', 'utf8'), storage, old.b);
    try {
      await now.skip(121_000);
      const got = {}, want = {};
      for (const [name, { kind, op, id }] of Object.entries(ops)) {
        const first = await check(now.b, s, kind, op);
        got[name] = { check: [first.state ?? first.error, first.why, first.id ?? first.candidate?.id] };
        // Four characters in the title are not proof, so the athlete says that it is that one.
        want[name] = { check: name === 'routine lost' ? ['pending', 'possible_match', id] : ['saved', undefined, id] };
        if (first.candidate) { assert.deepEqual(await send(now.b, s, kind, op), [409, 'pending']); await check(now.b, s, kind, op, { accept: first.candidate.id }); }
        got[name].again = await send(now.b, s, kind, op); want[name].again = [200, id];
      }
      assert.deepEqual(got, want, JSON.stringify(got));
      assert.deepEqual(await send(now.b, s, 'routine', { ...ops['routine saved'].op, plan: { ...PLAN, format: 'F' } }), [409, 'conflict'], 'other content');
      assert.deepEqual([now.b.mock.routines.length, now.b.mock.workouts.length], [2, 2]);
    } finally { await now.mf.dispose(); }
  }],
];
let bad = 0;
for (const [name, run] of steps) try { await run(); console.log(`ok    ${name}`); } catch (e) { bad++; console.log(`FAIL  ${name}\n      ${e instanceof Error ? e.message : e}`); }
await mf.dispose();
rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`\n${steps.length - bad} of ${steps.length} passed in workerd on ${process.platform} ${process.arch}. Hevy: simulated.`);
process.exitCode = bad ? 1 : 0;
