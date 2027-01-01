import type { SavedExercise, SavedWorkout, Template } from '../core/hevy.ts';
import type { SavedRoutine } from '../core/reconcile.ts';

export const HEVY_WEB = 'https://hevy.com';
export const HEVY_API = 'https://api.hevyapp.com';
const TIMEOUT_MS = 20_000;

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
export type ApiError =
  | 'invalid' | 'reauth' | 'forbidden' | 'routine_limit' | 'rate_limited' | 'not_found' | 'hevy_down'
  /** The write may or may not have happened. */
  | 'unknown_outcome';
export class HevyError extends Error {
  constructor(readonly code: ApiError, readonly status: number) { super(code); }
}

/** Answers to a write that prove it was refused. Any other failure may have come after the data was stored. */
const REFUSED = [400, 404, 405, 413, 415, 422];

/** One call, one attempt. Error bodies are never forwarded or logged. */
async function call(f: Fetch, token: string, path: string, init: RequestInit = {}): Promise<unknown> {
  const write = init.method === 'POST';
  let res: Response;
  try {
    res = await f(HEVY_API + path, {
      ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'application/json', authorization: `Bearer ${token}`, ...(write ? { 'content-type': 'application/json' } : {}) },
    });
  } catch { throw new HevyError(write ? 'unknown_outcome' : 'hevy_down', 502); }
  if (res.status === 401) throw new HevyError('reauth', 401);
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new HevyError(body?.error === 'routine-limit-exceeded' ? 'routine_limit' : 'forbidden', 403);
  }
  if (res.status === 429) throw new HevyError('rate_limited', 429);
  if (res.status === 404 && !write) throw new HevyError('not_found', 404);
  if (write ? REFUSED.includes(res.status) : res.status >= 400 && res.status < 500) throw new HevyError('invalid', 422);
  if (!res.ok) throw new HevyError(write ? 'unknown_outcome' : 'hevy_down', 502);
  try { return await res.json(); } catch { throw new HevyError(write ? 'unknown_outcome' : 'hevy_down', 502); }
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
const exercises = (x: Raw): SavedExercise[] =>
  (x.exercises ?? []).map((e: Raw) => ({
    exercise_template_id: e.exercise_template_id, title: e.title,
    sets: (e.sets ?? []).map((s: Raw) => ({ type: s.type ?? null, distance_meters: s.distance_meters ?? null, duration_seconds: s.duration_seconds ?? null, reps: s.reps ?? null, weight_kg: s.weight_kg ?? null, rpe: s.rpe ?? null })),
  }));
const workout = (w: Raw): SavedWorkout => ({
  id: String(w.id), title: String(w.title ?? ''), description: w.description ?? null, start_time: w.start_time, end_time: w.end_time, exercises: exercises(w),
});
const routine = (r: Raw): SavedRoutine => ({ id: String(r.id), title: String(r.title ?? ''), created_at: String(r.created_at), exercises: exercises(r) });
export const PAGE_SIZE = 10;
const HEVY_ID = /^[A-Za-z0-9-]{1,64}$/;
const q = (page: number, size: number) => `?page=${page}&pageSize=${size}`;

export const hevy = (f: Fetch, token: string) => ({
  async templates(page: number) {
    const x = (await call(f, token, `/v1/exercise_templates${q(page, 100)}`)) as Raw;
    const items: Template[] = (x.exercise_templates ?? []).map((t: Raw) => ({ id: t.id, title: t.title, type: t.type, equipment: t.equipment ?? null, isCustom: !!t.is_custom }));
    return { page: x.page, pageCount: x.page_count, items };
  },
  async history(templateId: string, since: string) {
    const x = (await call(f, token, `/v1/exercise_history/${encodeURIComponent(templateId)}?start_date=${encodeURIComponent(since)}`)) as Raw;
    return { items: (x.exercise_history ?? []).map((h: Raw) => ({ workout_id: h.workout_id, workout_start_time: h.workout_start_time, exercise_template_id: h.exercise_template_id, weight_kg: h.weight_kg ?? null, reps: h.reps ?? null, set_type: h.set_type })) };
  },
  async workouts(page: number) {
    const x = (await call(f, token, `/v1/workouts${q(page, PAGE_SIZE)}`)) as Raw;
    return { page: x.page, pageCount: x.page_count, items: (x.workouts ?? []).map(workout) as SavedWorkout[] };
  },
  async workout(id: string) {
    const x = (await call(f, token, `/v1/workouts/${encodeURIComponent(id)}`)) as Raw;
    return workout((x.workout ? one(x.workout) : x) ?? {});
  },
  async routines(page: number) {
    const x = (await call(f, token, `/v1/routines${q(page, PAGE_SIZE)}`)) as Raw;
    return { page: x.page, pageCount: x.page_count, items: (x.routines ?? []).map(routine) as SavedRoutine[] };
  },
  async routine(id: string) {
    const x = (await call(f, token, `/v1/routines/${encodeURIComponent(id)}`)) as Raw;
    return routine((x.routine ? one(x.routine) : x) ?? {});
  },
  /** How many workouts the account has. null if the answer is not a number. */
  async workoutCount(): Promise<number | null> {
    const x = (await call(f, token, '/v1/workouts/count')) as Raw | null;
    return Number.isInteger(x?.workout_count) ? x!.workout_count : null;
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
