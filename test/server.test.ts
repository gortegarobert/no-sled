import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, type Env } from '../src/worker/app.ts';
import { readWorkout, verifySaved } from '../src/core/hevy.ts';
import { MockHevy, type Fault } from './mock-hevy.ts';
import { MAPPING, session } from './helpers.ts';

const ORIGIN = 'https://no-sled.example';
const SECRET_WORDS = ['DO-NOT-LEAK', 'user-a', 'private detail'];

class Browser {
  jar = new Map<string, string>();
  seen: string[] = [];
  time = Date.parse('2027-01-08T12:00:00Z');
  env: Env;
  app;
  constructor(readonly mock = new MockHevy()) {
    this.env = { HEVY_CLIENT_ID: 'mock-client', HEVY_CLIENT_SECRET: mock.secret, SESSION_KEY: 'k'.repeat(48), ASSETS: { fetch: async () => new Response('<html>page</html>') } };
    this.app = createApp({ fetch: mock.fetch, now: () => this.time });
  }
  async go(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set('cookie', [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '));
    const res = await this.app(new Request(ORIGIN + path, { ...init, headers }), this.env);
    const text = await res.clone().text();
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split('; ');
      const i = pair!.indexOf('=');
      assert.ok(['Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax'].every((a) => attrs.includes(a)), c);
      if (attrs.includes('Max-Age=0')) this.jar.delete(pair!.slice(0, i)); else this.jar.set(pair!.slice(0, i), pair!.slice(i + 1));
    }
    this.seen.push(text, JSON.stringify([...res.headers]));
    return { res, body: (() => { try { return JSON.parse(text); } catch { return text; } })() as any };
  }
  async begin(to = '/check') {
    const { res } = await this.go(`/auth/start?to=${to}`);
    return new URL(res.headers.get('location')!);
  }
  async connect(code = 'code-a') {
    const ask = await this.begin();
    const { res } = await this.go(`/oauth/callback?code=${code}&state=${ask.searchParams.get('state')}`);
    assert.equal(res.headers.get('location'), '/check?connect=ok');
    return (await this.go('/api/session')).body;
  }
  post(path: string, s: any, body: object, headers: Record<string, string> = {}) {
    return this.go(path, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-ns-csrf': s.csrf, ...headers }, body: JSON.stringify(body) });
  }
  save = (s: any, extra: object = {}, headers = {}) =>
    this.post('/api/workouts', s, { account: s.account, confirmed: true, performed: true, record: session(), mapping: MAPPING, ...extra }, headers);
  noLeaks() { const all = this.seen.join('\n'); for (const w of SECRET_WORDS) assert.ok(!all.includes(w), `leaked: ${w}`); }
}

test('login asks Hevy with exactly the documented parameters', async () => {
  const ask = await new Browser().begin();
  assert.equal(ask.origin + ask.pathname, 'https://hevy.com/oauth/authorize');
  assert.deepEqual([...ask.searchParams.keys()], ['client_id', 'redirect_uri', 'state']);
  assert.equal(ask.searchParams.get('redirect_uri'), `${ORIGIN}/oauth/callback`);
  assert.ok(ask.searchParams.get('state')!.length >= 43);
});

test('connect, and no token or user id ever reaches the browser in the clear', async () => {
  const b = new Browser();
  const s = await b.connect();
  assert.deepEqual([s.connected, s.username], [true, 'demo_a']);
  await b.go('/api/templates?page=1');
  await b.save(s);
  b.noLeaks();
  for (const v of b.jar.values()) for (const w of SECRET_WORDS) assert.ok(!v.includes(w) && !atob(v.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')).includes(w));
});

test('state: wrong, missing, expired and replayed are refused before any code exchange', async () => {
  for (const attack of ['wrong', 'missing', 'expired', 'no_cookie'] as const) {
    const b = new Browser();
    const state = (await b.begin()).searchParams.get('state')!;
    if (attack === 'expired') b.time += 11 * 60_000;
    if (attack === 'no_cookie') b.jar.clear();
    const q = attack === 'wrong' ? '&state=x' : attack === 'missing' ? '' : `&state=${state}`;
    const { res } = await b.go(`/oauth/callback?code=code-a${q}`);
    assert.equal(res.headers.get('location'), '/?connect=expired', attack);
    assert.equal(b.mock.used.size, 0, attack);
    assert.equal((await b.go('/api/session')).body.connected, false);
  }
  const b = new Browser();
  const state = (await b.begin()).searchParams.get('state');
  await b.go(`/oauth/callback?code=code-a&state=${state}`);
  assert.equal((await b.go(`/oauth/callback?code=code-b&state=${state}`)).res.headers.get('location'), '/?connect=expired');
});

test('declined consent and a failed exchange return a clear result', async () => {
  const b = new Browser();
  let state = (await b.begin()).searchParams.get('state');
  assert.equal((await b.go(`/oauth/callback?error=access_denied&state=${state}`)).res.headers.get('location'), '/check?connect=declined');
  state = (await b.begin()).searchParams.get('state');
  assert.equal((await b.go(`/oauth/callback?code=unknown&state=${state}`)).res.headers.get('location'), '/check?connect=failed');
  assert.equal((await b.begin('https://evil.example')).searchParams.get('redirect_uri'), `${ORIGIN}/oauth/callback`);
});

test('a real-shaped save: one private POST, then read back and verified', async () => {
  const b = new Browser();
  const s = await b.connect();
  const { res, body } = await b.save(s);
  assert.equal(res.status, 201);
  assert.equal(b.mock.posts().length, 1);
  assert.equal(b.mock.posts()[0]!.body.workout.is_private, true);
  const got = (await b.go(`/api/workouts/${body.id}`)).body;
  assert.deepEqual(verifySaved(body.sent, got), []);
  const back = readWorkout(got);
  assert.ok(back.ok);
  assert.deepEqual(back.record, session());
});

test('full round trip after disconnecting and connecting again', async () => {
  const b = new Browser();
  await b.save(await b.connect());
  b.jar.clear();
  b.mock.used.clear();
  await b.connect();
  const list = (await b.go('/api/workouts?page=1')).body;
  const back = readWorkout(list.items[0]);
  assert.ok(back.ok);
  assert.deepEqual(back.record, session());
});

test('if Hevy cuts long descriptions, verification reports it', async () => {
  const b = new Browser();
  b.mock.descriptionLimit = 500;
  const s = await b.connect();
  const { body } = await b.save(s);
  assert.ok(verifySaved(body.sent, (await b.go(`/api/workouts/${body.id}`)).body).includes('marker_not_recovered'));
});

test('a write needs origin, CSRF token, JSON, both confirmations and the same account', async () => {
  const b = new Browser();
  const s = await b.connect();
  const status = async (extra: object, headers = {}) => (await b.save(s, extra, headers)).res.status;
  assert.equal(await status({}, { origin: 'https://evil.example' }), 403);
  assert.equal(await status({}, { 'x-ns-csrf': 'nope' }), 403);
  assert.equal(await status({}, { 'content-type': 'text/plain' }), 415);
  assert.equal(await status({ confirmed: false }), 422);
  assert.equal(await status({ performed: undefined }), 422);
  assert.equal(await status({ account: 'other' }), 409);
  assert.equal(await status({ is_private: false }), 422);
  assert.equal(await status({ record: { ...session(), splits: [] } }), 422);
  assert.equal(await status({ record: session({ day: 400 }) }), 422);
  assert.equal(await status({ mapping: { run: { id: '../x', title: 't', type: 'duration' }, stations: {} } }), 422);
  assert.equal(await status({ junk: 'x'.repeat(40_000) }), 413);
  assert.equal(b.mock.posts().length, 0);
  assert.equal((await b.go('/api/workouts', { method: 'DELETE' })).res.status, 405);
  assert.equal((await b.go('/api/workouts/w', { method: 'PUT' })).res.status, 405);
});

test('Hevy errors map to clear outcomes and never retry', async () => {
  const cases: [Fault, string, number][] = [[401, 'reauth', 0], [403, 'forbidden', 0], [429, 'rate_limited', 0], [400, 'invalid', 0], [500, 'unknown_outcome', 0], ['drop_before', 'unknown_outcome', 0], ['drop_after', 'unknown_outcome', 1], ['no_json', 'unknown_outcome', 1]];
  for (const [fault, error, stored] of cases) {
    const b = new Browser();
    const s = await b.connect();
    b.mock.fault = fault;
    const { body } = await b.save(s);
    assert.deepEqual(body, { error }, String(fault));
    assert.equal(b.mock.posts().length, 1, 'exactly one attempt');
    assert.equal(b.mock.workouts.length, stored);
    b.noLeaks();
  }
});

test('lost answer after a save: the workout is found by its id, without a second POST', async () => {
  const b = new Browser();
  const s = await b.connect();
  b.mock.fault = 'drop_after';
  await b.save(s);
  b.mock.fault = null;
  const found = (await b.go('/api/workouts?page=1')).body.items.find((w: any) => { const r = readWorkout(w); return r.ok && r.record.id === session().id; });
  assert.equal(found.id, 'workout-1');
  assert.equal(b.mock.posts().length, 1);
});

test('token expiry at minute 60 blocks the save, and the wrong account cannot finish it', async () => {
  const b = new Browser();
  const first = await b.connect('code-a');
  b.time += 60 * 60_000;
  assert.equal((await b.go('/api/session')).body.connected, false);
  assert.equal((await b.save(first)).res.status, 401);
  const other = await b.connect('code-b');
  assert.notEqual(other.account, first.account);
  const wrong = await b.save({ ...other, account: first.account });
  assert.deepEqual([wrong.res.status, wrong.body.error], [409, 'other_account']);
  assert.equal(b.mock.posts().length, 0);
  b.mock.used.clear();
  const again = await b.connect('code-a');
  assert.equal(again.account, first.account);
  assert.equal((await b.save(again)).res.status, 201);
});

test('routines: created new, and the free limit does not block the workout', async () => {
  const b = new Browser();
  const s = await b.connect();
  const plan = { division: 'MO', format: 'H', minutes: 60, gear: ['sledTreadmill', 'cable', 'kettlebells', 'skierg', 'rowerg', 'sandbag', 'wallball', 'space'], runMode: 'treadmill', swaps: {} };
  const make = (id: string) => b.post('/api/routines', s, { account: s.account, confirmed: true, id, plan, mapping: MAPPING, loads: { 3: 40 } });
  for (let i = 0; i < 4; i++) assert.equal((await make(`k${i}f9aaaaaa`)).res.status, 201);
  assert.deepEqual((await make('k9f9aaaaaa')).body, { error: 'routine_limit' });
  assert.equal((await b.save(s)).res.status, 201);
  assert.equal(b.mock.routines.length, 4);
  assert.ok(b.mock.calls.every((c) => c.method === 'GET' || c.method === 'POST'));
  assert.equal((await b.post('/api/routines', s, { account: s.account, confirmed: true, id: 'k3f9aaaaaa', plan: { ...plan, swaps: { 2: 'spu' } }, mapping: MAPPING })).res.status, 422);
});

test('a tampered or foreign session cookie is not accepted', async () => {
  const b = new Browser();
  await b.connect();
  const good = b.jar.get('__Host-ns_session')!;
  b.jar.set('__Host-ns_session', good.slice(0, -2) + (good.endsWith('AA') ? 'BB' : 'AA'));
  assert.equal((await b.go('/api/session')).body.connected, false);
  // A state cookie cannot be replayed as a session.
  await b.begin();
  b.jar.set('__Host-ns_session', b.jar.get('__Host-ns_state')!);
  assert.equal((await b.go('/api/session')).body.connected, false);
});

test('security headers on pages, API and redirects; API is never cached', async () => {
  const b = new Browser();
  for (const p of ['/', '/api/session', '/auth/start']) {
    const h = (await b.go(p)).res.headers;
    assert.match(h.get('content-security-policy')!, /default-src 'self'/);
    assert.equal(h.get('referrer-policy'), 'no-referrer');
    assert.equal(h.get('x-content-type-options'), 'nosniff');
  }
  assert.equal((await b.go('/api/session')).res.headers.get('cache-control'), 'no-store');
});

test('a weak session key stops the app instead of running unprotected', async () => {
  const b = new Browser();
  b.env.SESSION_KEY = 'short';
  assert.equal((await b.go('/auth/start')).res.status, 500);
});
