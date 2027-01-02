import type { SavedExercise, SavedWorkout, Template, Unreadable } from '../core/hevy.ts';
import type { OwnExercise } from '../core/own.ts';
import type { SavedRoutine } from '../core/reconcile.ts';

export const HEVY_WEB = 'https://hevy.com';
export const HEVY_API = 'https://api.hevyapp.com';
const TIMEOUT_MS = 20_000;

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
export type ApiError =
  | 'invalid' | 'reauth' | 'forbidden' | 'routine_limit' | 'exercise_limit' | 'rate_limited' | 'not_found' | 'hevy_down'
  /** Hevy answered a read with something that is not what was asked for. It proves nothing. */
  | 'unreadable'
  /** The write may or may not have happened. */
  | 'unknown_outcome';
export class HevyError extends Error {
  constructor(readonly code: ApiError, readonly status: number) { super(code); }
}

/** Answers to a write that prove it was refused. Any other failure may have come after the data was stored. */
const REFUSED = [400, 404, 405, 413, 415, 422];

/** The reason that Hevy gives, without anything that could be an address, a link, an id or a token. */
const reason = (s: string) => s.replace(/\S*(?:@|:\/\/)\S*/g, '…').replace(/[A-Za-z0-9_+/=.-]{32,}|\d{3,}/g, '…').replace(/[^\w\s.,:;'"()…-]/g, '').slice(0, 120);
function shape(x: unknown, depth = 0): string {
  if (x === null) return 'null';
  if (typeof x === 'string') return `text of ${x.length} characters`;
  if (Array.isArray(x)) return `list of ${x.length}`;
  if (typeof x !== 'object') return typeof x;
  const all = Object.entries(x), say = ([k, v]: [string, unknown]) => `${/^[a-z_]{1,30}$/i.test(k) ? k : '…'}: ${['error', 'message'].includes(k) && typeof v === 'string' ? `"${reason(v)}"` : depth < 1 ? shape(v, depth + 1) : typeof v}`;
  return `{${all.slice(0, 8).map(say).join(', ')}}`;
}
/** An answer without what it says: its status, its kind and the shape of its body. The athlete can read it and send it to us. */
export function described(status: number, type: string | null, body: string | null): string {
  let what = 'a body that could not be read';
  if (body !== null) { const text = body.trim(); try { what = text ? `JSON, ${shape(JSON.parse(text))}` : 'empty'; } catch { what = `not JSON, text of ${text.length} characters${asId(text) ? ' that looks like an id' : ''}`; } }
  return `${status}, ${/^[\w/+.-]{1,40}/.exec(type ?? '')?.[0] ?? 'no type'}, ${what}`;
}
/** The id of an exercise: a text with some digit. A number is what the reference shows, and it is not the id of the list. */
const asId = (x: unknown): string | null => (typeof x === 'string' && /^(?=.*\d)(?!\d+$)[A-Za-z0-9-]{5,64}$/.test(x) ? x : null);

type See = (what: string) => void;
/** One call, one attempt. Error bodies are never forwarded or logged. `see` gets the shape of the answer. */
async function call(f: Fetch, token: string, path: string, init: RequestInit = {}): Promise<unknown> {
  const write = init.method === 'POST', res = await send(f, token, path, init);
  try { return await res.json(); } catch { throw new HevyError(write ? 'unknown_outcome' : 'unreadable', 502); }
}
async function send(f: Fetch, token: string, path: string, init: RequestInit = {}, see?: See): Promise<Response> {
  const write = init.method === 'POST';
  let res: Response;
  try {
    res = await f(HEVY_API + path, {
      ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'application/json', authorization: `Bearer ${token}`, ...(write ? { 'content-type': 'application/json' } : {}) },
    });
  } catch { see?.('no answer'); throw new HevyError(write ? 'unknown_outcome' : 'hevy_down', 502); }
  if (see) see(described(res.status, res.headers.get('content-type'), await res.clone().text().catch(() => null)));
  if (res.status === 401) throw new HevyError('reauth', 401);
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new HevyError(body?.error === 'routine-limit-exceeded' ? 'routine_limit' : body?.error === 'exceeds-custom-exercise-limit' ? 'exercise_limit' : 'forbidden', 403);
  }
  if (res.status === 429) throw new HevyError('rate_limited', 429);
  if (res.status === 404 && !write) throw new HevyError('not_found', 404);
  if (write ? REFUSED.includes(res.status) : res.status >= 400 && res.status < 500) throw new HevyError('invalid', 422);
  if (!res.ok) throw new HevyError(write ? 'unknown_outcome' : 'hevy_down', 502);
  return res;
}

export interface TokenResponse { accessToken: string; expiresIn: number; userId: string; username: string }
export async function exchangeCode(f: Fetch, code: string, clientId: string, clientSecret: string): Promise<TokenResponse | null> {
  try {
    const res = await f(`${HEVY_WEB}/api/token`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret }),
    });
    if (!res.ok) return null;
    const x = (await res.json()) as Record<string, unknown>;
    if (typeof x.access_token !== 'string' || typeof x.user_id !== 'string' || !(Number(x.expires_in) > 0)) return null;
    // The refresh token in this response is dropped here on purpose.
    return { accessToken: x.access_token, expiresIn: Number(x.expires_in), userId: x.user_id, username: typeof x.username === 'string' ? x.username : 'Hevy athlete' };
  } catch { return null; }
}

type Raw = Record<string, any>;
const text = (x: unknown) => (typeof x === 'string' ? x : '');
const isDate = (x: unknown) => !Number.isNaN(Date.parse(text(x)));
/** An exercise counts if it says which one it is, and its sets are there to be compared. */
const isExercise = (e: Raw) => typeof e.exercise_template_id === 'string' && Array.isArray(e.sets) && e.sets.every((s: unknown) => typeof s === 'object' && s !== null);
/**
 * A row with an id and nothing else is still a row: it says that something is there, and not what. So
 * it is let in, with a note of what is missing, and reconcile.ts decides what it can prove. A
 * description may be null: that one was read, and it is empty.
 */
const missing = (fields: Partial<Record<Unreadable, boolean>>): { unreadable?: Unreadable[] } => {
  const unreadable = (Object.keys(fields) as Unreadable[]).filter((f) => !fields[f]);
  return unreadable.length ? { unreadable } : {};
};
const exercises = (x: Raw): SavedExercise[] =>
  (x.exercises ?? []).map((e: Raw) => ({
    exercise_template_id: e.exercise_template_id, title: e.title,
    sets: (e.sets ?? []).map((s: Raw | null) => ({ type: s?.type ?? null, distance_meters: s?.distance_meters ?? null, duration_seconds: s?.duration_seconds ?? null, reps: s?.reps ?? null, weight_kg: s?.weight_kg ?? null, rpe: s?.rpe ?? null })),
  }));
const workout = (w: Raw): SavedWorkout => ({
  id: String(w.id), title: text(w.title), description: typeof w.description === 'string' ? w.description : null, start_time: text(w.start_time), end_time: text(w.end_time), exercises: exercises(w),
  ...missing({ title: typeof w.title === 'string', description: w.description === null || typeof w.description === 'string', start_time: isDate(w.start_time), exercises: w.exercises.every(isExercise) }),
});
/** The notes of an exercise as one text. Of the routines only, because the id of a save is there. */
const notesOf = (e: Raw): string => (Array.isArray(e.pinned_notes) ? e.pinned_notes.map((n: Raw | null) => text(n?.content)).join('\n') : text(e.notes));
const routine = (r: Raw): SavedRoutine => ({
  id: String(r.id), title: text(r.title), created_at: text(r.created_at), exercises: exercises(r).map((e, i) => ({ ...e, notes: notesOf(r.exercises[i]) })),
  ...missing({ title: typeof r.title === 'string', created_at: isDate(r.created_at), exercises: r.exercises.every(isExercise) }),
});
export const PAGE_SIZE = 10;
/** Pages of the exercise list. Twice in one request, it stays inside 50 outgoing requests. */
const MAX_LIST = 20;
const HEVY_ID = /^[A-Za-z0-9-]{1,64}$/;
const isItem = (x: unknown): x is Raw => {
  const i = x as Raw | null | undefined;
  return typeof i?.id === 'string' && HEVY_ID.test(i.id) && Array.isArray(i.exercises) && i.exercises.every((e: unknown) => typeof e === 'object' && e !== null && Array.isArray((e as Raw).sets ?? []));
};
/**
 * One page of workouts or routines. An answer without its list is not an empty list, and a page that
 * is not the one asked for, has too many items or is empty before the last one cannot be trusted.
 */
function listOf<T>(x: unknown, key: string, page: number, item: (r: Raw) => T): { page: number; pageCount: number; items: T[] } {
  const r = x as Raw | null, rows: unknown = r?.[key], pages: unknown = r?.page_count;
  if (!Array.isArray(rows) || rows.length > PAGE_SIZE || !rows.every(isItem) || r!.page !== page || !Number.isInteger(pages) || (pages as number) < 0
    || (rows.length ? page > (pages as number) : page < (pages as number))) throw new HevyError('unreadable', 502);
  return { page, pageCount: Math.max(1, pages as number), items: rows.map(item) };
}
/** One item, which has to be the one asked for. */
function itemOf<T>(x: unknown, key: string, id: string, item: (r: Raw) => T): T {
  const r = one((x as Raw | null)?.[key] ?? x);
  if (!isItem(r) || r.id !== id) throw new HevyError('unreadable', 502);
  return item(r);
}
const q = (page: number, size: number) => `?page=${page}&pageSize=${size}`;

export const hevy = (f: Fetch, token: string) => ({
  async templates(page: number) {
    const x = (await call(f, token, `/v1/exercise_templates${q(page, 100)}`)) as Raw;
    const items: Template[] = (x.exercise_templates ?? []).map((t: Raw) => ({ id: t.id, title: t.title, type: t.type, equipment: t.equipment ?? null, isCustom: !!t.is_custom }));
    return { page: x.page, pageCount: x.page_count, items };
  },
  /** The whole list, or an error. It decides whether an exercise is created, so a part of it is not enough. */
  async everyTemplate(): Promise<Template[]> {
    const all: Template[] = [];
    for (let page = 1, pages = 1; page <= pages; page++) {
      const x = (await call(f, token, `/v1/exercise_templates${q(page, 100)}`)) as Raw | null, rows: unknown = x?.exercise_templates;
      if (!Array.isArray(rows) || x!.page !== page || !Number.isInteger(x!.page_count) || x!.page_count < 1 || x!.page_count > MAX_LIST || (!rows.length && page < x!.page_count)
        || !rows.every((t: Raw | null) => typeof t?.id === 'string' && HEVY_ID.test(t.id) && typeof t.title === 'string' && typeof t.type === 'string')) throw new HevyError('unreadable', 502);
      all.push(...rows.map((t: Raw) => ({ id: t.id, title: t.title, type: t.type, equipment: t.equipment ?? null, isCustom: t.is_custom === true })));
      pages = x!.page_count;
    }
    return all;
  },
  /**
   * The reference says JSON with the id as a number. The real one answers with the id alone, as plain text. So an
   * answer of success means that it was created, whatever its body: null is "created, and its id is not known".
   */
  async createExercise(exercise: OwnExercise, see: See): Promise<string | null> {
    const res = await send(f, token, '/v1/exercise_templates', { method: 'POST', body: JSON.stringify({ exercise }) }, see);
    const text = (await res.text().catch(() => '')).trim();
    let x: unknown = text;
    try { x = JSON.parse(text); } catch { /* it is the id itself */ }
    const o = one(x) as Raw | string | null | undefined;
    return asId(o) ?? (o && typeof o === 'object' ? asId(o.id) ?? asId(one(o.exercise_template)?.id) : null);
  },
  /** One exercise, or null if Hevy says that it does not exist. */
  async template(id: string, see: See): Promise<Template | null> {
    let res: Response;
    try { res = await send(f, token, `/v1/exercise_templates/${encodeURIComponent(id)}`, {}, see); } catch (e) { if (e instanceof HevyError && e.code === 'not_found') return null; throw e; }
    const x = (await res.json().catch(() => null)) as Raw | null, t = one(x?.exercise_template ?? x);
    if (t?.id !== id || typeof t.title !== 'string' || typeof t.type !== 'string') throw new HevyError('unreadable', 502);
    return { id, title: t.title, type: t.type, equipment: t.equipment ?? null, isCustom: t.is_custom === true };
  },
  async history(templateId: string, since: string) {
    const x = (await call(f, token, `/v1/exercise_history/${encodeURIComponent(templateId)}?start_date=${encodeURIComponent(since)}`)) as Raw;
    return { items: (x.exercise_history ?? []).map((h: Raw) => ({ workout_id: h.workout_id, workout_start_time: h.workout_start_time, exercise_template_id: h.exercise_template_id, weight_kg: h.weight_kg ?? null, reps: h.reps ?? null, set_type: h.set_type })) };
  },
  workouts: async (page: number) => listOf(await call(f, token, `/v1/workouts${q(page, PAGE_SIZE)}`), 'workouts', page, workout),
  workout: async (id: string) => itemOf(await call(f, token, `/v1/workouts/${encodeURIComponent(id)}`), 'workout', id, workout),
  routines: async (page: number) => listOf(await call(f, token, `/v1/routines${q(page, PAGE_SIZE)}`), 'routines', page, routine),
  routine: async (id: string) => itemOf(await call(f, token, `/v1/routines/${encodeURIComponent(id)}`), 'routine', id, routine),
  /** How many workouts the account has. null if there is no answer that can be read. */
  async workoutCount(): Promise<number | null> {
    try {
      const n = ((await call(f, token, '/v1/workouts/count')) as Raw | null)?.workout_count;
      return Number.isInteger(n) && n >= 0 ? n : null;
    } catch (e) {
      if (e instanceof HevyError && ['reauth', 'rate_limited'].includes(e.code)) throw e;
      return null;
    }
  },
  async create(kind: 'workout' | 'routine', payload: unknown): Promise<string> {
    const x = (await call(f, token, kind === 'workout' ? '/v1/workouts' : '/v1/routines', { method: 'POST', body: JSON.stringify(payload) })) as Raw | null;
    const id = one(x?.[kind] ?? x)?.id;
    // Hevy answered "created", but without an id we can use. It is probably there: look before anything else.
    if (typeof id !== 'string' || !HEVY_ID.test(id)) throw new HevyError('unknown_outcome', 502);
    return id;
  },
});
/** The API reference shows an array for created workouts and an object for routines. Accept both. */
const one = (x: unknown): Raw | null | undefined => (Array.isArray(x) ? x[0] : x) as Raw | null | undefined;
