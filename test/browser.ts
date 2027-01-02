import assert from 'node:assert/strict';
import { createApp, type Env } from '../src/worker/app.ts';
import { MockHevy } from './mock-hevy.ts';
import { LocalLedger } from './ledger.ts';
import { MAPPING, session } from './helpers.ts';

export const ORIGIN = 'https://no-sled.example';
export const SECRET_WORDS = ['DO-NOT-LEAK', 'user-a', 'private detail'];

/** A cookie jar and a clock around the real Worker code. Hevy is simulated. */
export class Browser {
  jar = new Map<string, string>();
  seen: string[] = [];
  time = Date.parse('2027-01-08T12:00:00Z');
  /** Milliseconds that the server waited for the list of Hevy. */
  waited = 0;
  env: Env;
  ledger = new LocalLedger();
  app;
  constructor(readonly mock = new MockHevy()) {
    this.env = { HEVY_CLIENT_ID: 'mock-client', HEVY_CLIENT_SECRET: mock.secret, SESSION_KEY: 'k'.repeat(48), HEVY_ADDS_EXERCISES: 'yes', ASSETS: { fetch: async () => new Response('<html>page</html>') }, LEDGER: this.ledger };
    mock.now = () => this.time;
    this.app = createApp({ fetch: mock.fetch, now: () => this.time, wait: async (ms) => { this.waited += ms; } });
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
