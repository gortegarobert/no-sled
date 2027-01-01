// A stand-in for Hevy, written from the public API reference. Passing against it proves our
// side of the contract only. It is not evidence that the real Hevy behaves this way.
import type { Fetch } from '../src/worker/hevy.ts';
import { CATALOGUE } from './helpers.ts';

export type Fault = null | 401 | 403 | 429 | 400 | 500 | 'drop_before' | 'drop_after' | 'no_json';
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
  routineLimit = 4;
  descriptionLimit = Infinity;
  refresh = 'mock-refresh-DO-NOT-LEAK';
  posts = () => this.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/v1/'));

  fetch: Fetch = async (input, init = {}) => {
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
    if (this.fault === 429) return new Response(null, { status: 429 });
    if (typeof this.fault === 'number') return reply({ error: 'private detail that must not leak' }, this.fault);
    if (this.fault === 'drop_before') throw new TypeError('connection lost');

    const page = Number(url.searchParams.get('page') ?? 1), size = Number(url.searchParams.get('pageSize') ?? 10);
    const paged = (key: string, all: unknown[]) => reply({ page, page_count: Math.max(1, Math.ceil(all.length / size)), [key]: all.slice((page - 1) * size, page * size) });
    const mine = (x: any[]) => x.filter((w) => w.user === user).map(({ user: _, is_private: __, ...w }) => w);
    if (method === 'GET') {
      if (url.pathname === '/v1/exercise_templates') return paged('exercise_templates', CATALOGUE.map((t) => ({ ...t, equipment: 'other', is_custom: false })));
      if (url.pathname === '/v1/workouts') return paged('workouts', mine(this.workouts).sort((a, b) => b.start_time.localeCompare(a.start_time)));
      if (url.pathname === '/v1/routines') return paged('routines', mine(this.routines));
      if (url.pathname.startsWith('/v1/exercise_history/')) return reply({ exercise_history: this.history });
      const w = mine(this.workouts).find((x) => url.pathname === `/v1/workouts/${x.id}`);
      return w ? reply(w) : reply({ error: 'not found' }, 404);
    }
    if (method === 'POST') {
      const kind = url.pathname === '/v1/workouts' ? 'workout' : 'routine';
      const list = kind === 'workout' ? this.workouts : this.routines;
      if (kind === 'routine' && mine(list).length >= this.routineLimit) return reply({ error: 'routine-limit-exceeded', message: 'limit' }, 403);
      const saved = { ...structuredClone(body[kind]), id: `${kind}-${list.length + 1}`, user, created_at: new Date().toISOString() };
      if (saved.description) saved.description = saved.description.slice(0, this.descriptionLimit);
      list.push(saved);
      if (this.fault === 'drop_after') throw new TypeError('connection lost');
      if (this.fault === 'no_json') return new Response('ok', { status: 201 });
      const { user: _, is_private: __, ...out } = saved;
      return reply({ [kind]: kind === 'workout' ? [out] : out }, 201);
    }
    return reply({ error: 'method' }, 405);
  };
}
