import { DIVISIONS, FORMATS, MINUTES, STATIONS, type StationNo } from '../core/rules.ts';
import { ALL_GEAR } from '../core/stations.ts';
import { RUN_MODES, buildPlan, type PlanInput } from '../core/plan.ts';
import { ID_PATTERN, validateRecord } from '../core/marker.ts';
import { buildRoutine, buildWorkout, routineContent, workoutContent, type Mapping, type RoutinePayload, type Template, type WorkoutPayload } from '../core/hevy.ts';
import { findOwn, ownExercise, wrongType } from '../core/own.ts';
import { isVague, nearCode, routineEvidence, workoutEvidence, type Evidence, type SavedRoutine } from '../core/reconcile.ts';
import type { SavedWorkout } from '../core/hevy.ts';
import { HISTORY_WEEKS } from '../core/loads.ts';
import { accountTag, open, randomToken, sameText, seal, tag } from './crypto.ts';
import { HEVY_WEB, HevyError, PAGE_SIZE, exchangeCode, hevy, type Fetch } from './hevy.ts';
import { LedgerDown, QUIET_MS, ledgerOf, type Kind, type LedgerClient, type LedgerNamespace, type Op } from './ledger.ts';

export interface Env {
  HEVY_CLIENT_ID: string;
  HEVY_CLIENT_SECRET: string;
  SESSION_KEY: string;
  /** 'yes' only once the Hevy app has the scope modify-exercise. Without it the page explains how to add an exercise by hand. */
  HEVY_ADDS_EXERCISES?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Durable Object namespace: one register of writes per Hevy account. */
  LEDGER: LedgerNamespace;
}
/** Lets a save finish and be written down even if the athlete closes the page. */
export interface Context { waitUntil(work: Promise<unknown>): void }
export interface Deps {
  fetch: Fetch;
  now: () => number;
  /** Waits this many milliseconds. Only for an exercise that Hevy may take some seconds to list. */
  wait: (ms: number) => Promise<unknown>;
  /** Local simulation only. The deployed Worker never sets it, so sign-in always goes to Hevy. */
  authorizeUrl?: string;
}

const SESSION = '__Host-ns_session', STATE = '__Host-ns_state';
const STATE_TTL_S = 600, MAX_BODY = 32_768, MAX_COOKIE = 3_900;
/**
 * A workout older than this is not written, so no save can come back after its row was removed
 * (KEEP_MS). It limits new writes only: a save already on record can be checked and answered.
 */
const MAX_AGE_MS = 30 * 86_400_000;
/** Pages of Hevy history read per request. Keeps well inside 50 outgoing requests and 10 ms of CPU. */
const PAGES_PER_CHECK = 10;
/**
 * Workouts noted down in one search: 80 kB of shortened ids. In a longer list a match is still found,
 * but "it is not there" is never concluded.
 */
export const MAX_SCAN = 5_000;
const RETURN_TO = ['/', '/check'] as const;

interface Session { token: string; userId: string; username: string; exp: number; csrf: string; /** When this sign-in was completed. */ since: number }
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

/** The page says whose data it is showing. The cookie may already belong to another account. */
const otherThan = (req: Request, account: string) => { const shown = req.headers.get('x-ns-account'); return shown !== null && !sameText(shown, account); };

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

type Item = SavedWorkout | SavedRoutine;
interface Operation {
  kind: 'workout' | 'routine'; id: string; print: string; sentAt: number; accept: string | undefined;
  /** Too old for a new write. */
  old: boolean;
  build(id: string): WorkoutPayload | RoutinePayload;
  hevy: ReturnType<typeof hevy>; ledger: LedgerClient;
}
/**
 * Progress of a search through the whole history. `ids` are shortened. `maybe` is the whole id of a
 * possible match, because it has to be read again, and `close` that of a better one. `unclear` says
 * that something could not be told apart from what we look for. Deleted when the search ends.
 */
interface Scan { v: 2; close: string | null; unclear: boolean; from: number; page: number; pages: number; total: number | null; ids: string[]; last: number; steady: boolean; maybe: string | null }

/** The body as text, or null if it has more than MAX_BODY bytes. Stops reading as soon as it does. */
async function readText(req: Request): Promise<string | null> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  const reader = req.body?.getReader(), decoder = new TextDecoder();
  let text = '', bytes = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BODY) { await reader.cancel().catch(() => {}); return null; }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}
/** Hevy has already answered. If the register fails now, the row stays as "sending" and blocks a copy. */
/** Seconds between looks at the list after creating an exercise. 14 in all. */
const LATE_S = [1, 2, 4, 7];
declare const VERSION: string;
const version = typeof VERSION === 'string' ? VERSION : 'not built';
const note = (work: Promise<unknown>) => work.catch(() => {});
const isGone = async (o: Operation, hevyId: string) => {
  try { await (o.kind === 'workout' ? o.hevy.workout(hevyId) : o.hevy.routine(hevyId)); return false; } catch (e) { if (e instanceof HevyError && e.code === 'not_found') return true; throw e; }
};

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
    const sealed = await seal(env.SESSION_KEY, SESSION, { token: t.accessToken, userId: t.userId, username: t.username.slice(0, 60), exp: deps.now() + ttl * 1000, csrf: randomToken(18), since: deps.now() } satisfies Session);
    if (sealed.length > MAX_COOKIE) return done(pending.to, 'token_too_large');
    return done(pending.to, 'ok', [cookie(SESSION, sealed, ttl)]);
  }

  /** The checks shared by every request that can lead to a write. */
  async function trusted(req: Request, env: Env, url: URL): Promise<{ s: Session; text: string } | Response> {
    if (req.headers.get('origin') !== url.origin) return json({ error: 'forbidden' }, 403);
    if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return json({ error: 'invalid' }, 415);
    const s = await session(req, env);
    if (!s) return json({ error: 'reauth' }, 401);
    if (!sameText(s.csrf, req.headers.get('x-ns-csrf') ?? '')) return json({ error: 'forbidden' }, 403);
    const text = await readText(req);
    return text === null ? json({ error: 'invalid' }, 413) : { s, text };
  }
  const ledgerFor = async (env: Env, s: Session) => ledgerOf(env.LEDGER, await tag(env.SESSION_KEY, 'ledger', s.userId, 32));

  async function readOperation(req: Request, env: Env, url: URL, kind: 'workout' | 'routine', looking: boolean): Promise<Operation | Response> {
    const t = await trusted(req, env, url);
    if (t instanceof Response) return t;
    const { s, text } = t;
    try {
      const { sentAt, accept, ...body } = keysOnly(JSON.parse(text), ['account', 'confirmed', 'performed', 'record', 'mapping', 'id', 'plan', 'loads', 'timed', 'sentAt', 'accept']);
      need(body.confirmed === true && (looking || (sentAt === undefined && accept === undefined)));
      need(sentAt === undefined || (Number.isInteger(sentAt) && (sentAt as number) > 0));
      need(accept === undefined || (typeof accept === 'string' && TEMPLATE_ID.test(accept)));
      if (body.account !== (await accountTag(env.SESSION_KEY, s.userId))) return json({ error: 'other_account' }, 409);
      let id: string, old = false, content: string, build: (id: string) => WorkoutPayload | RoutinePayload;
      if (kind === 'workout') {
        const b = keysOnly(body, ['account', 'confirmed', 'performed', 'record', 'mapping']);
        // The athlete confirms the save, and confirms that the work was really done.
        need(b.performed === true);
        const record = validateRecord(b.record), mapping = mappingOf(b.mapping), start = record.startedAt * 1000;
        need(start <= deps.now() + 60_000);
        old = start < deps.now() - MAX_AGE_MS;
        id = record.id; build = (x) => buildWorkout({ ...record, id: x }, mapping); content = workoutContent(buildWorkout({ ...record, id: '0000000000' }, mapping), record.format);
      } else {
        const b = keysOnly(body, ['account', 'confirmed', 'id', 'plan', 'mapping', 'loads', 'timed']);
        need(typeof b.id === 'string' && ID_PATTERN.test(b.id) && (b.timed === undefined || b.timed === true));
        const plan = planOf(b.plan), mapping = mappingOf(b.mapping), loads = loadsOf(b.loads), timed = b.timed === true;
        id = b.id as string; build = (x) => buildRoutine(plan, mapping, x, loads, timed); content = routineContent(plan, mapping, loads, timed);
      }
      build(id);
      return {
        kind, id, build, old, accept: accept as string | undefined, sentAt: Math.min((sentAt as number | undefined) ?? deps.now(), deps.now()),
        // The content without the id, so the same workout is recognised under another one.
        print: await tag(env.SESSION_KEY, 'content', content, 16),
        hevy: hevy(deps.fetch, s.token), ledger: await ledgerFor(env, s),
      };
    } catch (e) {
      if (e instanceof BadRequest || e instanceof TypeError || e instanceof RangeError || e instanceof SyntaxError) return json({ error: 'invalid' }, 422);
      throw e;
    }
  }

  const saved = (o: Operation, op: Op) => ({ id: op.hevyId, op: op.id, sent: o.build(op.id), at: deps.now() });

  /** One write per operation. Everything else is an answer about the write that already exists. */
  async function write(o: Operation, ctx?: Context): Promise<Response> {
    let claim = await o.ledger.claim(o.kind, o.id, o.print, o.old, deps.now());
    if (!claim.go && 'op' in claim && claim.op.state === 'saved' && claim.op.id !== o.id && (await isGone(o, claim.op.hevyId!))) {
      // The athlete deleted that copy in Hevy and is now confirming a new save.
      await o.ledger.forget(o.kind, claim.op.id, claim.op.gen, deps.now());
      claim = await o.ledger.claim(o.kind, o.id, o.print, o.old, deps.now());
    }
    if (!claim.go) {
      if ('no' in claim) return json({ error: claim.no }, { conflict: 409, too_old: 422, register_full: 503 }[claim.no]);
      if (claim.op.state === 'saved') return json({ ...saved(o, claim.op), replayed: true }, 200);
      return json({ error: 'pending', op: claim.op.id }, 409);
    }
    const payload = o.build(o.id), { gen } = claim;
    const work = (async () => {
      let id: string;
      try { id = await o.hevy.create(o.kind, payload); } catch (e) {
        // From here on the request may have reached Hevy. Only an explicit refusal says otherwise.
        const code = e instanceof HevyError ? e.code : 'unknown_outcome';
        await note(o.ledger.settle(o.kind, o.id, gen, code === 'unknown_outcome' ? 'unknown' : 'refused', deps.now()));
        throw e instanceof HevyError ? e : new HevyError('unknown_outcome', 502);
      }
      await note(o.ledger.settle(o.kind, o.id, gen, { saved: id }, deps.now()));
      return id;
    })();
    ctx?.waitUntil(work.catch(() => {}));
    return json({ id: await work, op: o.id, sent: payload, at: deps.now() }, 201);
  }

  /**
   * An exercise of ours in the athlete's own list: the one that is there, or a new one, once. The list
   * of Hevy decides, and it is read first. The register covers what the list cannot know yet: a request
   * on its way in another tab, or one whose answer was lost.
   */
  async function own(req: Request, env: Env, url: URL, ctx?: Context): Promise<Response> {
    const t = await trusted(req, env, url);
    if (t instanceof Response) return t;
    let code: string;
    try {
      const b = keysOnly(JSON.parse(t.text), ['account', 'confirmed', 'code']);
      need(b.confirmed === true && typeof b.code === 'string' && ownExercise(b.code));
      if (b.account !== (await accountTag(env.SESSION_KEY, t.s.userId))) return json({ error: 'other_account' }, 409);
      code = b.code as string;
    } catch { return json({ error: 'invalid' }, 422); }
    if (env.HEVY_ADDS_EXERCISES !== 'yes') return json({ error: 'forbidden' }, 403);
    const x = ownExercise(code)!, h = hevy(deps.fetch, t.s.token), ledger = await ledgerFor(env, t.s);
    // What Hevy answered, as shapes and never as contents. It goes with every answer of ours, also with an error.
    const seen: string[] = [`server: version ${version}`], reply = (body: object, status = 200) => json({ ...body, seen }, status);
    const look = async () => {
      const all = await h.everyTemplate(), own = all.filter((t) => t.isCustom), named = all.filter((t) => t.title.trim().toLowerCase() === x.title.toLowerCase());
      seen.push(`list: ${all.length} exercises, ${own.length} of your own, ${named.length} with this name${named.map((t) => ` (${/^\w{1,40}$/.test(t.type) ? t.type : '…'}, ${t.isCustom ? 'your own' : 'not marked as your own'})`).join('')}`);
      return all;
    };
    try {
    const from = deps.now(), list = await look(), there = findOwn(x, list);
    if (there) return reply({ template: there });
    if (wrongType(x, list)) return reply({ error: 'exercise_type' }, 409);
    /** The one that Hevy gave this id to. If it cannot be read yet, the id of Hevy is enough. */
    const byId = async (id: string, sure: boolean) => {
      const got = await h.template(id, (s) => seen.push(`read by id: ${s}`)).catch((e) => { if (e instanceof HevyError && e.code === 'reauth') throw e; return undefined; });
      return got && findOwn(x, [{ ...got, isCustom: true }]) ? got : got === undefined || sure ? { id, title: x.title, type: x.exercise_type, isCustom: true } : null;
    };
    /** It may have just been created, and Hevy may be late to list it. The athlete waits here once, and not two minutes. */
    const appears = async () => {
      let found: Template | null = null, s = 0;
      for (const more of LATE_S) {
        await deps.wait(more * 1000); s += more;
        // A list that fails is one look less, and not an answer.
        found = findOwn(x, await look().catch((e) => { if (e instanceof HevyError && e.code === 'reauth') throw e; return []; }));
        if (found) break;
      }
      seen.push(found ? `in the list after ${s} s` : `check that failed: looked for it in the list ${LATE_S.length} more times in ${s} s, and it is not there`);
      return found;
    };
    const print = await tag(env.SESSION_KEY, 'content', `exercise:${x.title}:${x.exercise_type}`, 16);
    const claim = () => ledger.claim('exercise', code, print, false, deps.now());
    let c = await claim();
    if (!c.go && 'op' in c && c.op.state !== 'sending') {
      // Created before, with an id. The list may be late, and that exercise is asked for by its id.
      const before = c.op.state === 'saved' && c.op.hevyId ? await byId(c.op.hevyId, from < c.op.at + QUIET_MS) : null;
      if (before) return reply({ template: before });
      seen.push(`check that failed: asked for ${Math.round((from - c.op.at) / 1000)} s before (${c.op.state === 'saved' ? 'Hevy accepted it' : 'without a clear answer'}), and not in the list`);
      // It was created, or may have been, and it is not in the list. Too early, that proves nothing.
      if (from < c.op.at + QUIET_MS) { const late = await appears(); if (late) return reply({ template: late }); return reply({ error: 'pending', waitS: Math.ceil((c.op.at + QUIET_MS - from) / 1000) }, 409); }
      if (c.op.state === 'saved') await ledger.forget('exercise', code, c.op.gen, deps.now()); else await ledger.settle('exercise', code, c.op.gen, 'absent', deps.now());
      c = await claim();
    }
    if (!c.go) return 'no' in c ? reply({ error: c.no }, c.no === 'conflict' ? 409 : 503) : (seen.push('check that failed: another request for it has not ended'), reply({ error: 'pending', waitS: 30 }, 409));
    const { gen } = c;
    const work = (async () => {
      let id: string | null;
      try { id = await h.createExercise(x, (s) => seen.push(`create: ${s}`)); } catch (e) {
        const lost = !(e instanceof HevyError) || e.code === 'unknown_outcome';
        await note(ledger.settle('exercise', code, gen, lost ? 'unknown' : 'refused', deps.now()));
        throw lost ? new HevyError('unknown_outcome', 502) : e;
      }
      await note(ledger.settle('exercise', code, gen, { saved: id ?? '' }, deps.now()));
      return id;
    })();
    ctx?.waitUntil(work.catch(() => {}));
    // An answer that was lost, or without an id, says nothing of whether it is there. The list does.
    let lost: unknown = null;
    const id = await work.catch((e) => { if (!(e instanceof HevyError) || e.code !== 'unknown_outcome') throw e; lost = e; return null; });
    // With an id, the list decides nothing: the routine goes with that id.
    const made = id ? await byId(id, true) : await appears();
    if (!made && lost) throw lost;
    if (!made) seen.push('check that failed: Hevy accepted it without an id that can be read');
    return made ? reply({ template: made, created: true }, 201) : reply({ error: 'pending', waitS: QUIET_MS / 1000 }, 409);
    } catch (e) {
      if (e instanceof LedgerDown) { seen.push('check that failed: the register of Roxcost does not answer'); return reply({ error: 'register_down' }, 503); }
      if (e instanceof HevyError && e.code !== 'reauth') { seen.push(`check that failed: ${seen.some((s) => s.startsWith('create:')) ? 'creating it' : 'reading the list'} (${e.code})`); return reply({ error: e.code }, e.status); }
      throw e;
    }
  }

  /** What the register knows without looking in Hevy. null if it has to be looked up. */
  function known(o: Operation, op: Op): Response | null {
    if (op.state === 'saved') return json({ state: 'saved', ...saved(o, op) });
    if (op.state === 'absent') return json({ state: 'not_found', op: op.id });
    return op.state === 'sending' ? json({ state: 'pending', why: 'in_progress', op: op.id }) : null;
  }

  async function check(o: Operation): Promise<Response> {
    const op = await o.ledger.look(o.kind, o.id, o.print, deps.now(), o.sentAt);
    if (!op) return json({ error: 'conflict' }, 409);
    if ('no' in op) return json({ error: op.no }, 503);
    try { return known(o, op) ?? (await search(o, op)); } catch (e) {
      // Not an empty list, and not a failure to hide: nothing is known, so nothing changes.
      if (e instanceof HevyError && e.code === 'unreadable') return json({ state: 'pending', why: 'unreadable', op: op.id });
      throw e;
    }
  }

  /**
   * Looks for an unresolved save in Hevy. Never writes there. Other requests go on meanwhile, so
   * everything it learns is filed under the attempt it began with (`op.gen`), and the register has the
   * last word: if that attempt is over, its answer is the one of the register and not what was read.
   */
  async function search(o: Operation, op: Op): Promise<Response> {
    const sent = o.build(op.id);
    const evidence = (x: Item): Evidence => ('workout' in sent ? workoutEvidence(op.id, sent, x as SavedWorkout) : routineEvidence(op.id, sent, op.at, x as SavedRoutine));
    const pending = (why: string, more: object = {}) => json({ state: 'pending', why, op: op.id, ...more });
    const found = async (hevyId: string) => {
      const now = await o.ledger.settle(o.kind, op.id, op.gen, { saved: hevyId }, deps.now());
      return (now && known(o, now)) ?? pending('superseded');
    };
    const one = (id: string): Promise<Item> => (o.kind === 'workout' ? o.hevy.workout(id) : o.hevy.routine(id));
    // The athlete looked at a doubtful candidate and says it is this session.
    if (o.accept) {
      const x = await one(o.accept), e = evidence(x);
      if (!e) return json({ error: 'invalid' }, 422);
      return e === 'same' || (e === 'maybe' && !isVague(x)) ? found(o.accept) : pending('unreadable');
    }

    const count = () => (o.kind === 'workout' ? o.hevy.workoutCount() : Promise.resolve(null));
    // A search that another version of this code left half done was made with other rules.
    let scan = op.scan ? (JSON.parse(op.scan) as Scan) : null;
    if (scan?.v !== 2) {
      // The first page is read whatever the count says: a count of zero proves nothing on its own.
      const from = deps.now(), total = await count();
      scan = { v: 2, from, page: 1, pages: 1, total, ids: [], last: 0, steady: true, maybe: null, close: null, unclear: false };
    }
    for (let n = 0; n < PAGES_PER_CHECK && scan.page <= scan.pages; n++, scan.page++) {
      const x = o.kind === 'workout' ? await o.hevy.workouts(scan.page) : await o.hevy.routines(scan.page);
      for (const item of x.items as Item[]) {
        const e = evidence(item);
        if (e === 'same') return found(item.id);
        if (e === 'maybe') scan.maybe ??= item.id;
        if (e === 'maybe' && 'created_at' in item && nearCode(op.id, item.title)) scan.close ??= item.id;
        if (e === 'unclear') scan.unclear = true;
        if (scan.ids.length < MAX_SCAN) scan.ids.push(item.id.slice(0, 13)); else scan.steady = false;
      }
      if (scan.page > 1 && x.pageCount !== scan.pages) scan.steady = false;
      scan.pages = x.pageCount;
      scan.last = x.items.length;
    }
    const checked = scan.ids.length;
    if (scan.page <= scan.pages) {
      await o.ledger.scan(o.kind, op.id, op.gen, JSON.stringify(scan), deps.now());
      return pending('searching', { checked, total: scan.total });
    }
    await o.ledger.scan(o.kind, op.id, op.gen, null, deps.now());
    const candidate = scan.close ?? scan.maybe;
    if (candidate) {
      const m = await one(candidate);
      // The athlete can only recognise it by its title and its date.
      if (isVague(m)) return pending('unreadable', { checked });
      return pending('possible_match', { checked, candidate: { id: m.id, title: m.title, when: 'start_time' in m ? m.start_time : m.created_at } });
    }
    // Something in the list could be it, and Hevy did not send enough of it to tell.
    if (scan.unclear) return pending('unreadable', { checked });
    // Complete only if every item was seen once, the list did not move meanwhile, and the number of
    // items, the number of pages and the count all say the same.
    const total = o.kind === 'workout' ? await count() : (scan.pages - 1) * PAGE_SIZE + scan.last;
    const complete = scan.steady && total !== null && new Set(scan.ids).size === total && checked === total
      && scan.pages === Math.max(1, Math.ceil(total / PAGE_SIZE)) && (o.kind !== 'workout' || scan.total === total);
    if (!complete) return pending(checked >= MAX_SCAN ? 'too_long' : 'incomplete', { checked });
    // A search that began before the first request had time to arrive proves nothing.
    if (scan.from < op.at + QUIET_MS) return pending('too_soon', { checked, waitS: Math.ceil(Math.max(op.at + QUIET_MS - deps.now(), 1000) / 1000) });
    // The register has the last word: this attempt may be over, and another one on its way.
    const now = await o.ledger.settle(o.kind, op.id, op.gen, 'absent', deps.now());
    if (now?.state === 'absent') return json({ state: 'not_found', op: op.id, checked });
    return (now && known(o, now)) ?? pending('superseded');
  }

  async function api(req: Request, env: Env, url: URL, ctx?: Context): Promise<Response> {
    const path = url.pathname;
    if (path === '/api/session' && req.method === 'GET') {
      const s = await session(req, env);
      return json(s ? { connected: true, username: s.username, account: await accountTag(env.SESSION_KEY, s.userId), expiresAt: s.exp, since: s.since, csrf: s.csrf, adds: env.HEVY_ADDS_EXERCISES === 'yes' } : { connected: false });
    }
    if (path === '/api/logout' && req.method === 'POST') {
      if (req.headers.get('origin') !== url.origin) return json({ error: 'forbidden' }, 403);
      const s = await session(req, env), account = s && (await accountTag(env.SESSION_KEY, s.userId));
      if (account && otherThan(req, account)) return json({ error: 'other_account' }, 409);
      // Whose connection was closed, and when, on the clock that also dates saves and sign-ins.
      return json({ connected: false, account, at: deps.now() }, 200, [drop(SESSION), drop(STATE)]);
    }
    if (path === '/api/exercises' && req.method === 'POST') return own(req, env, url, ctx);
    const [, list, looking] = path.match(/^\/api\/(workouts|routines)(\/check)?$/) ?? [];
    if (req.method === 'POST' && list) {
      const o = await readOperation(req, env, url, list === 'workouts' ? 'workout' : 'routine', !!looking);
      return o instanceof Response ? o : looking ? check(o) : write(o, ctx);
    }
    if (req.method !== 'GET') return json({ error: 'not_found' }, 405);

    const s = await session(req, env);
    if (!s) return json({ error: 'reauth' }, 401);
    if (otherThan(req, await accountTag(env.SESSION_KEY, s.userId))) return json({ error: 'other_account' }, 409);
    const h = hevy(deps.fetch, s.token);
    const page = Number(url.searchParams.get('page') ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 1000) return json({ error: 'invalid' }, 422);
    if (path === '/api/templates') return json(await h.templates(page));
    if (path === '/api/workouts') return json(await h.workouts(page));
    if (path === '/api/workouts/count') return json({ count: await h.workoutCount() });
    if (path === '/api/routines') return json(await h.routines(page));
    const [, kind, id] = path.match(/^\/api\/(workouts|routines|history)\/([A-Za-z0-9-]{1,64})$/) ?? [];
    if (kind === 'workouts') return json(await h.workout(id!));
    if (kind === 'routines') return json(await h.routine(id!));
    if (kind === 'history') return json(await h.history(id!, new Date(deps.now() - HISTORY_WEEKS * 7 * 86_400_000).toISOString()));
    return json({ error: 'not_found' }, 404);
  }

  return async (req: Request, env: Env, ctx?: Context): Promise<Response> => {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/auth/start' && req.method === 'GET') return secure(await login(req, env, url));
      if (url.pathname === '/oauth/callback' && req.method === 'GET') return secure(await callback(req, env, url));
      if (url.pathname.startsWith('/api/')) return secure(await api(req, env, url, ctx));
      if (req.method !== 'GET' && req.method !== 'HEAD') return secure(json({ error: 'not_found' }, 405));
      return secure(await env.ASSETS.fetch(req));
    } catch (e) {
      if (e instanceof HevyError) return secure(json({ error: e.code }, e.status, e.code === 'reauth' ? [drop(SESSION)] : []));
      // The register is asked before anything is sent, so nothing was.
      if (e instanceof LedgerDown) return secure(json({ error: 'register_down' }, 503));
      // No details: an exception message could carry request data.
      return secure(json({ error: 'server' }, 500));
    }
  };
}
