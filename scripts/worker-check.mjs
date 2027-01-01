// The built Worker inside workerd, Cloudflare's own runtime, with a real SQLite Durable Object and
// a SIMULATED Hevy. It covers what the other tests cannot: that the register works as Cloudflare
// runs it. Needs the workerd binary that `npm ci` installs for this computer.
// Plain JavaScript, because the types of Miniflare and those of the page cannot be loaded together.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Miniflare, Response as MfResponse, convertV4MiniflareOptions } from 'miniflare';
import { Browser } from '../test/browser.ts';
import { MAPPING, session } from '../test/helpers.ts';
import { oldCheckDuringRetry } from '../test/races.ts';
import { ALL_GEAR } from '../src/core/stations.ts';

const b = new Browser();
b.mock.now = () => Date.now();
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: [{ type: 'ESModule', path: 'worker.js', contents: readFileSync('dist/worker.js', 'utf8') }],
  compatibilityDate: /"compatibility_date": "([\d-]+)"/.exec(readFileSync('wrangler.jsonc', 'utf8'))[1],
  bindings: { HEVY_CLIENT_ID: b.env.HEVY_CLIENT_ID, HEVY_CLIENT_SECRET: b.env.HEVY_CLIENT_SECRET, SESSION_KEY: b.env.SESSION_KEY },
  serviceBindings: { ASSETS: () => new MfResponse('page') },
  durableObjects: { LEDGER: { className: 'WriteLedger', useSQLite: true } },
  // Everything the Worker asks of the outside world goes to the simulated Hevy, which refuses any other host.
  outboundService: async (req) => {
    try {
      const r = await b.mock.fetch(req.url, { method: req.method, headers: [...req.headers], ...(req.method === 'GET' ? {} : { body: await req.text() }) });
      return new MfResponse(await r.text(), { status: r.status, headers: [...r.headers] });
    } catch { return new MfResponse(null, { status: 502 }); }
  },
}));
b.app = async (req) => {
  const r = await mf.dispatchFetch(req.url, { method: req.method, headers: [...req.headers], redirect: 'manual', ...(req.method === 'GET' ? {} : { body: await req.text() }) });
  const headers = new Headers();
  r.headers.forEach((v, k) => { if (k !== 'set-cookie') headers.set(k, v); });
  for (const c of r.headers.getSetCookie()) headers.append('set-cookie', c);
  return new Response(r.status === 303 ? null : await r.text(), { status: r.status, headers });
};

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
  ['another account has its own register', async () => {
    b.jar.clear(); b.mock.used.clear();
    const s = await b.connect('code-b');
    assert.equal((await b.save(s, { record: record('cccccccccc', 30) })).res.status, 201);
    assert.equal((await mf.listDurableObjectIds('WriteLedger')).length, 2);
  }],
  ...['workout', 'routine'].flatMap((kind) => ['on_its_way', 'lost'].map((retry, i) => [`${kind}: an old check that ends during a retry (${retry}) does not allow a third request`, async () => {
    b.jar.clear(); b.mock.used.clear();
    const s = await b.connect(), now = Date.now(), id = `${kind[0]}${i}dddddddd`, both = { account: s.account, confirmed: true, mapping: MAPPING };
    const op = kind === 'workout' ? { ...both, performed: true, record: record(id, 200 + i) }
      : { ...both, id, plan: { division: 'MO', format: 'H', minutes: 60, gear: ALL_GEAR.filter((g) => g !== 'sled'), runMode: 'treadmill' } };
    const r = await oldCheckDuringRetry(b, s, kind, op, now, retry);
    assert.equal(r.created, 1, `${r.created} were created in Hevy`);
    assert.notEqual(r.late.state, 'not_found');
    assert.deepEqual([r.third.res.status, r.third.body.error], [409, 'pending']);
    const end = (await b.post(`/api/${kind}s/check`, s, op)).body;
    assert.equal(end.state, 'saved');
  }])),
];
let bad = 0;
for (const [name, run] of steps) try { await run(); console.log(`ok    ${name}`); } catch (e) { bad++; console.log(`FAIL  ${name}\n      ${e instanceof Error ? e.message : e}`); }
await mf.dispose();
console.log(`\n${steps.length - bad} of ${steps.length} passed in workerd on ${process.platform} ${process.arch}. Hevy: simulated.`);
process.exitCode = bad ? 1 : 0;
