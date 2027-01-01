import { DIVISIONS, FORMATS, MINUTES, STATIONS, type StationNo } from '../core/rules.ts';
import { ALL_GEAR } from '../core/stations.ts';
import { RUN_MODES, buildPlan, type PlanInput } from '../core/plan.ts';
import { ID_PATTERN, validateRecord } from '../core/marker.ts';
import { buildRoutine, buildWorkout, type Mapping, type Template } from '../core/hevy.ts';
import { HISTORY_WEEKS } from '../core/loads.ts';
import { accountTag, open, randomToken, sameText, seal } from './crypto.ts';
import { HEVY_WEB, HevyError, exchangeCode, hevy, type Fetch } from './hevy.ts';

export interface Env {
  HEVY_CLIENT_ID: string;
  HEVY_CLIENT_SECRET: string;
  SESSION_KEY: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}
export interface Deps {
  fetch: Fetch;
  now: () => number;
  /** Local simulation only. The deployed Worker never sets it, so sign-in always goes to Hevy. */
  authorizeUrl?: string;
}

const SESSION = '__Host-ns_session', STATE = '__Host-ns_state';
const STATE_TTL_S = 600, MAX_BODY = 32_768, MAX_COOKIE = 3_900;
const RETURN_TO = ['/', '/check'] as const;

interface Session { token: string; userId: string; username: string; exp: number; csrf: string }
interface Pending { state: string; exp: number; to: string }

const SECURITY: Record<string, string> = {
  'content-security-policy': "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), screen-wake-lock=(self)',
};
const secure = (res: Response): Response => {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY)) out.headers.set(k, v);
  return out;
};
const json = (body: unknown, status = 200, cookies: string[] = []) => {
  const h = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(JSON.stringify(body), { status, headers: h });
};
const go = (to: string, cookies: string[] = []) => {
  const h = new Headers({ location: to, 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 303, headers: h });
};
const cookie = (name: string, value: string, maxAge: number) => `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const drop = (name: string) => cookie(name, '', 0);
const readCookie = (req: Request, name: string) =>
  (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';

class BadRequest extends Error {}
const need = (ok: unknown): void => { if (!ok) throw new BadRequest(); };
const keysOnly = (x: unknown, keys: readonly string[]): Record<string, unknown> => {
  need(typeof x === 'object' && x !== null && !Array.isArray(x) && Object.keys(x).every((k) => keys.includes(k)));
  return x as Record<string, unknown>;
};
const TEMPLATE_ID = /^[A-Za-z0-9-]{1,64}$/;

function template(x: unknown): Template | null {
  if (x === null || x === undefined) return null;
  const t = keysOnly(x, ['id', 'title', 'type', 'equipment', 'isCustom']);
  need(typeof t.id === 'string' && TEMPLATE_ID.test(t.id) && typeof t.title === 'string' && t.title.length <= 200 && !/[\[\]\n\r]/.test(t.title) && typeof t.type === 'string' && /^[a-z_]{1,40}$/.test(t.type));
  return { id: t.id as string, title: t.title as string, type: t.type as string };
}
function mappingOf(x: unknown): Mapping {
  const m = keysOnly(x, ['run', 'stations']);
  const s = keysOnly(m.stations ?? {}, STATIONS.map(String));
  return { run: template(m.run), stations: Object.fromEntries(STATIONS.map((n) => [n, template(s[n])])) };
}
function planOf(x: unknown) {
  const p = keysOnly(x, ['division', 'format', 'minutes', 'gear', 'runMode', 'paceSPerKm', 'targetS', 'swaps']);
  need(DIVISIONS.includes(p.division as never) && FORMATS.includes(p.format as never) && MINUTES.includes(p.minutes as never) && RUN_MODES.includes(p.runMode as never));
  need(Array.isArray(p.gear) && p.gear.length <= ALL_GEAR.length && p.gear.every((g) => ALL_GEAR.includes(g)));
  need(p.paceSPerKm === undefined || typeof p.paceSPerKm === 'number');
  const swaps = keysOnly(p.swaps ?? {}, STATIONS.map(String));
  need(Object.values(swaps).every((c) => typeof c === 'string'));
  const { swaps: _, ...input } = p;
  return buildPlan(input as unknown as PlanInput, swaps as Partial<Record<StationNo, string>>);
}
function loadsOf(x: unknown): Partial<Record<StationNo, number | null>> {
  const l = keysOnly(x ?? {}, STATIONS.map(String));
  need(Object.values(l).every((v) => v === null || (typeof v === 'number' && v > 0 && v <= 500)));
  return l as Partial<Record<StationNo, number | null>>;
}

export function createApp(deps: Deps) {
  const session = async (req: Request, env: Env): Promise<Session | null> => {
    const raw = readCookie(req, SESSION);
    const s = raw ? await open<Session>(env.SESSION_KEY, SESSION, raw) : null;
    return s && s.exp > deps.now() ? s : null;
  };

  async function login(req: Request, env: Env, url: URL) {
    if (req.headers.get('sec-fetch-site') === 'cross-site') return json({ error: 'forbidden' }, 403);
    const state = randomToken();
    const to = RETURN_TO.find((p) => p === url.searchParams.get('to')) ?? '/';
    const pending: Pending = { state, exp: deps.now() + STATE_TTL_S * 1000, to };
    const ask = new URL(deps.authorizeUrl ?? `${HEVY_WEB}/oauth/authorize`);
    ask.search = new URLSearchParams({ client_id: env.HEVY_CLIENT_ID, redirect_uri: `${url.origin}/oauth/callback`, state }).toString();
    return go(ask.href, [cookie(STATE, await seal(env.SESSION_KEY, STATE, pending), STATE_TTL_S)]);
  }

  async function callback(req: Request, env: Env, url: URL) {
    const pending = await open<Pending>(env.SESSION_KEY, STATE, readCookie(req, STATE));
    const done = (to: string, result: string, more: string[] = []) => go(`${to}?connect=${result}`, [drop(STATE), ...more]);
    const given = url.searchParams.get('state') ?? '';
    if (!pending || pending.exp <= deps.now() || !given || !sameText(pending.state, given)) return done('/', 'expired');
    if (url.searchParams.has('error')) return done(pending.to, url.searchParams.get('error') === 'access_denied' ? 'declined' : 'failed');
    const code = url.searchParams.get('code');
    if (!code || code.length > 2048) return done(pending.to, 'failed');
    const t = await exchangeCode(deps.fetch, code, env.HEVY_CLIENT_ID, env.HEVY_CLIENT_SECRET);
    if (!t) return done(pending.to, 'failed');
    const ttl = Math.min(t.expiresIn, 3600) - 30;
    const sealed = await seal(env.SESSION_KEY, SESSION, { token: t.accessToken, userId: t.userId, username: t.username.slice(0, 60), exp: deps.now() + ttl * 1000, csrf: randomToken(18) } satisfies Session);
    if (sealed.length > MAX_COOKIE) return done(pending.to, 'token_too_large');
    return done(pending.to, 'ok', [cookie(SESSION, sealed, ttl)]);
  }

  async function write(req: Request, env: Env, url: URL, kind: 'workout' | 'routine') {
    if (req.headers.get('origin') !== url.origin) return json({ error: 'forbidden' }, 403);
    if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return json({ error: 'invalid' }, 415);
    const s = await session(req, env);
    if (!s) return json({ error: 'reauth' }, 401);
    if (!sameText(s.csrf, req.headers.get('x-ns-csrf') ?? '')) return json({ error: 'forbidden' }, 403);
    const text = await req.text();
    if (text.length > MAX_BODY) return json({ error: 'invalid' }, 413);

    let payload: unknown;
    try {
      const body = JSON.parse(text) as unknown;
      if (kind === 'workout') {
        const b = keysOnly(body, ['account', 'confirmed', 'performed', 'record', 'mapping']);
        // The athlete confirms the save, and confirms that the work was really done.
        need(b.confirmed === true && b.performed === true);
        if (b.account !== (await accountTag(env.SESSION_KEY, s.userId))) return json({ error: 'other_account' }, 409);
        const record = validateRecord(b.record);
        need(record.startedAt * 1000 <= deps.now() + 60_000);
        payload = buildWorkout(record, mappingOf(b.mapping));
      } else {
        const b = keysOnly(body, ['account', 'confirmed', 'id', 'plan', 'mapping', 'loads']);
        need(b.confirmed === true && typeof b.id === 'string' && ID_PATTERN.test(b.id));
        if (b.account !== (await accountTag(env.SESSION_KEY, s.userId))) return json({ error: 'other_account' }, 409);
        payload = buildRoutine(planOf(b.plan), mappingOf(b.mapping), b.id as string, loadsOf(b.loads));
      }
    } catch (e) {
      if (e instanceof BadRequest || e instanceof TypeError || e instanceof RangeError || e instanceof SyntaxError) return json({ error: 'invalid' }, 422);
      throw e;
    }
    return json({ id: await hevy(deps.fetch, s.token).create(kind, payload), sent: payload }, 201);
  }

  async function api(req: Request, env: Env, url: URL): Promise<Response> {
    const path = url.pathname;
    if (path === '/api/session' && req.method === 'GET') {
      const s = await session(req, env);
      return json(s ? { connected: true, username: s.username, account: await accountTag(env.SESSION_KEY, s.userId), expiresAt: s.exp, csrf: s.csrf } : { connected: false });
    }
    if (path === '/api/logout' && req.method === 'POST') {
      if (req.headers.get('origin') !== url.origin) return json({ error: 'forbidden' }, 403);
      return json({ connected: false }, 200, [drop(SESSION), drop(STATE)]);
    }
    if (req.method === 'POST' && path === '/api/workouts') return write(req, env, url, 'workout');
    if (req.method === 'POST' && path === '/api/routines') return write(req, env, url, 'routine');
    if (req.method !== 'GET') return json({ error: 'not_found' }, 405);

    const s = await session(req, env);
    if (!s) return json({ error: 'reauth' }, 401);
    const h = hevy(deps.fetch, s.token);
    const page = Number(url.searchParams.get('page') ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 1000) return json({ error: 'invalid' }, 422);
    if (path === '/api/templates') return json(await h.templates(page));
    if (path === '/api/workouts') return json(await h.workouts(page));
    if (path === '/api/routines') return json(await h.routines(page));
    const [, kind, id] = path.match(/^\/api\/(workouts|history)\/([A-Za-z0-9-]{1,64})$/) ?? [];
    if (kind === 'workouts') return json(await h.workout(id!));
    if (kind === 'history') return json(await h.history(id!, new Date(deps.now() - HISTORY_WEEKS * 7 * 86_400_000).toISOString()));
    return json({ error: 'not_found' }, 404);
  }

  return async (req: Request, env: Env): Promise<Response> => {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/auth/start' && req.method === 'GET') return secure(await login(req, env, url));
      if (url.pathname === '/oauth/callback' && req.method === 'GET') return secure(await callback(req, env, url));
      if (url.pathname.startsWith('/api/')) return secure(await api(req, env, url));
      if (req.method !== 'GET' && req.method !== 'HEAD') return secure(json({ error: 'not_found' }, 405));
      return secure(await env.ASSETS.fetch(req));
    } catch (e) {
      if (e instanceof HevyError) return secure(json({ error: e.code }, e.status, e.code === 'reauth' ? [drop(SESSION)] : []));
      // No details: an exception message could carry request data.
      return secure(json({ error: 'server' }, 500));
    }
  };
}
