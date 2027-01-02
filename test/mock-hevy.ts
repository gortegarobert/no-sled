// A stand-in for Hevy, written from the public API reference. Passing against it proves our
// side of the contract only. It is not evidence that the real Hevy behaves this way.
import type { Fetch } from '../src/worker/hevy.ts';
import { CATALOGUE } from './helpers.ts';

export type Fault =
  | null | 400 | 401 | 403 | 404 | 408 | 409 | 429 | 500 | 503
  | 'drop_before' | 'drop_after' | 'timeout'
  /** Hevy stores the data and answers 201 with something we cannot use. */
  | 'no_json' | 'null_body' | 'empty_object' | 'no_id' | 'bad_id';
export interface Call { method: string; path: string; page: number }
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export class MockHevy {
  secret = 'mock-client-secret-DO-NOT-LEAK';
  accounts: Record<string, { userId: string; username: string }> = { 'code-a': { userId: 'user-a', username: 'demo_a' }, 'code-b': { userId: 'user-b', username: 'demo_b' } };
  tokens = new Map<string, string>();
  used = new Set<string>();
  workouts: any[] = [];
  routines: any[] = [];
  history: any[] = [];
  calls: { method: string; path: string; body: any }[] = [];
  fault: Fault = null;
  /** Milliseconds a write waits inside Hevy before it is stored. */
  latency = 0;
  routineLimit = 4;
  /** Exercises of their own, per account. Documented: 7 in a free one, and the permission modify-exercise. */
  own: any[] = [];
  exerciseLimit = 7;
  canAddExercises = true;
  /** How the id of a new exercise comes back. The real one sends it alone, as plain text, and the reference says a number in JSON. */
  createdAs: 'text' | 'quoted' | 'number' | 'object' | 'empty' | 'html' = 'text';
  /** false: the list does not show the exercises of the athlete's own. */
  listsOwn = true;
  /** Reads of the list that come back without a new exercise, after it was created. */
  listsLate = 0;
  /** Status of a creation that is stored all the same. */
  createdStatus = 200;
  /** Status of a creation that Hevy does not do, with a reason. */
  createFails: number | null = null;
  descriptionLimit = Infinity;
  titleLimit = Infinity;
  /** Routines as Roxcost saved them before 2 January 2027: the id in the title, and no notes in the exercises. */
  beforeNotes = false;
  /** What is left of two documented windows: every request per address, and workouts per account and day. */
  quota = { address: Infinity, workouts: Infinity };
  /** Changes the answer to a read: an object is sent as JSON, a text as it is. undefined leaves it alone. */
  read: ((c: Call, normal: any) => unknown) | null = null;
  /** Runs once an answer is ready and before it is delivered. Returning a promise keeps it back. */
  hold: ((c: Call) => Promise<void> | void) | null = null;
  now = () => Date.now();
  catalogue = CATALOGUE;
  refresh = 'mock-refresh-DO-NOT-LEAK';
  /** Workouts and routines sent to be created. */
  posts = () => this.calls.filter((c) => c.method === 'POST' && ['/v1/workouts', '/v1/routines'].includes(c.path));
  /** Exercises sent to be created. */
  added = () => this.calls.filter((c) => c.method === 'POST' && c.path === '/v1/exercise_templates').map((c) => c.body.exercise);
  /** The account already has the two that a plan without a sled needs, from a routine before. */
  hasOwn(user = 'user-a') { for (const title of ['Treadmill Sled Push', 'Burpee Broad Jumps (metres)']) this.own.push({ id: `own-${this.own.length + 1}`, user, title, type: 'short_distance_weight', equipment: 'other', is_custom: true }); }

  /** Workouts logged in Hevy itself, each one starting after `from` (epoch seconds). */
  addLater(count: number, from: number, user = 'user-a') {
    for (let i = 0; i < count; i++) {
      const at = (s: number) => new Date((from + 60 + i * 20 + s) * 1000).toISOString();
      this.workouts.push({ id: `other-${this.workouts.length + 1}`, user, title: 'Chest day', description: 'Logged in Hevy', start_time: at(0), end_time: at(10), created_at: at(10), exercises: [{ exercise_template_id: 'MOCK-BENCH', title: 'Bench Press (Barbell)', sets: [{ type: 'normal', weight_kg: 60, reps: 8, distance_meters: null, duration_seconds: null, rpe: null }] }] });
    }
  }

  fetch: Fetch = async (input, init = {}) => {
    const url = new URL(input), c: Call = { method: init.method ?? 'GET', path: url.pathname, page: Number(url.searchParams.get('page') ?? 1) };
    let res = await this.answer(input, init);
    if (this.read && c.method === 'GET' && res.ok) {
      const other = this.read(c, await res.clone().json());
      if (other !== undefined) res = new Response(typeof other === 'string' ? other : JSON.stringify(other), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    await this.hold?.(c);
    return res;
  };

  private answer: Fetch = async (input, init = {}) => {
    const url = new URL(input), method = init.method ?? 'GET';
    const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (url.href === 'https://hevy.com/api/token') {
      const p = new URLSearchParams(String(init.body));
      const code = p.get('code')!, who = this.accounts[code];
      if (p.get('client_secret') !== this.secret || !who || this.used.has(code)) return reply({ error: 'invalid_grant' }, 400);
      this.used.add(code);
      const token = `mock-access-${code}-DO-NOT-LEAK`;
      this.tokens.set(token, who.userId);
      return reply({ access_token: token, token_type: 'Bearer', expires_in: 3600, refresh_token: this.refresh, user_id: who.userId, username: who.username, profile_pic: null });
    }
    if (url.origin !== 'https://api.hevyapp.com') throw new Error(`Unexpected host ${url.origin}`);
    const body = init.body ? JSON.parse(String(init.body)) : null;
    this.calls.push({ method, path: url.pathname, body });
    const auth = new Headers(init.headers).get('authorization')?.replace('Bearer ', '') ?? '';
    const user = this.tokens.get(auth);
    if (!user || this.fault === 401) return reply({ error: 'unauthorized' }, 401);
    // Documented: 429 has an empty body and no Retry-After.
    if (this.fault === 429 || this.quota.address-- <= 0) return new Response(null, { status: 429 });
    if (method === 'POST' && url.pathname === '/v1/workouts' && this.quota.workouts-- <= 0) return new Response(null, { status: 429 });
    if (typeof this.fault === 'number') return reply({ error: 'private detail that must not leak' }, this.fault);
    if (this.fault === 'drop_before') throw new TypeError('connection lost');

    const page = Number(url.searchParams.get('page') ?? 1), size = Number(url.searchParams.get('pageSize') ?? 10);
    const paged = (key: string, all: unknown[]) => reply({ page, page_count: Math.max(1, Math.ceil(all.length / size)), [key]: all.slice((page - 1) * size, page * size) });
    const mine = (x: any[]) => x.filter((w) => w.user === user).map(({ user: _, is_private: __, ...w }) => w);
    if (method === 'GET') {
      const late = url.pathname === '/v1/exercise_templates' && this.own.length > 0 && this.listsLate > 0; if (late && url.searchParams.get('page') === '1') this.listsLate--;
      if (url.pathname === '/v1/exercise_templates') return paged('exercise_templates', [...this.catalogue.map((t) => ({ ...t, equipment: 'other', is_custom: false })), ...(this.listsOwn && !late ? mine(this.own) : [])]);
      const one = mine(this.own).find((t) => url.pathname === `/v1/exercise_templates/${t.id}`);
      if (one) return reply(one);
      if (url.pathname === '/v1/workouts') return paged('workouts', mine(this.workouts).sort((a, b) => b.start_time.localeCompare(a.start_time)));
      if (url.pathname === '/v1/workouts/count') return reply({ workout_count: mine(this.workouts).length });
      if (url.pathname === '/v1/routines') return paged('routines', mine(this.routines).map(({ notes: _, ...r }) => r));
      if (url.pathname.startsWith('/v1/exercise_history/')) return reply({ exercise_history: this.history });
      const w = mine(this.workouts).find((x) => url.pathname === `/v1/workouts/${x.id}`);
      if (w) return reply(w);
      const r = mine(this.routines).find((x) => url.pathname === `/v1/routines/${x.id}`);
      return r ? reply({ routine: r }) : reply({ error: 'not found' }, 404);
    }
    if (method === 'POST' && url.pathname === '/v1/exercise_templates') {
      if (!this.canAddExercises) return reply({ error: 'insufficient_scope' }, 403);
      if (mine(this.own).length >= this.exerciseLimit) return reply({ error: 'exceeds-custom-exercise-limit' }, 403);
      if (this.latency) await sleep(this.latency);
      if (this.createFails) return reply({ error: 'Internal error', message: 'Failed for ana@example.com 123456' }, this.createFails);
      const e = body.exercise;
      this.own.push({ id: `own-${this.own.length + 1}`, user, title: e.title, type: e.exercise_type, equipment: e.equipment_category, primary_muscle_group: e.muscle_group, is_custom: true });
      if (this.fault === 'drop_after') throw new TypeError('connection lost');
      const id = this.own.at(-1).id, as = this.createdAs;
      if (as === 'number') return reply({ id: 122 + this.own.length }, this.createdStatus);
      if (as === 'object') return reply({ exercise_template: { id } }, this.createdStatus);
      return new Response({ text: id, quoted: JSON.stringify(id), empty: '', html: '<html>created</html>' }[as], { status: this.createdStatus, headers: { 'content-type': 'text/plain' } });
    }
    if (method === 'POST') {
      const kind = url.pathname === '/v1/workouts' ? 'workout' : 'routine';
      const list = kind === 'workout' ? this.workouts : this.routines;
      if (kind === 'routine' && mine(list).length >= this.routineLimit) return reply({ error: 'routine-limit-exceeded', message: 'limit' }, 403);
      if (this.latency) await sleep(this.latency);
      const saved = { ...structuredClone(body[kind]), id: `${kind}-${list.length + 1}`, user, created_at: new Date(this.now()).toISOString() };
      if (saved.description) saved.description = saved.description.slice(0, this.descriptionLimit);
      if (kind === 'routine' && this.beforeNotes) {
        saved.title = `${saved.title.split(' · ')[0]} #${/Roxcost code #(\w{10})/.exec(JSON.stringify(saved))![1]}`;
        for (const e of saved.exercises) delete e.pinned_notes;
      }
      saved.title = saved.title.slice(0, this.titleLimit);
      list.push(saved);
      if (this.fault === 'drop_after') throw new TypeError('connection lost');
      if (this.fault === 'timeout') throw new DOMException('The operation timed out', 'TimeoutError');
      if (this.fault === 'no_json') return new Response('ok', { status: 201 });
      if (this.fault === 'null_body') return reply(null, 201);
      if (this.fault === 'empty_object') return reply({}, 201);
      const { user: _, is_private: __, ...out } = saved;
      if (this.fault === 'no_id') delete out.id;
      if (this.fault === 'bad_id') out.id = '../etc';
      return reply({ [kind]: kind === 'workout' ? [out] : out }, 201);
    }
    return reply({ error: 'method' }, 405);
  };
}
