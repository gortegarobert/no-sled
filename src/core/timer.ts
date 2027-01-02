import { SEGMENT_COUNT } from './segments.ts';

// Event-sourced race clock. Only timestamps are stored, so a reload, a locked phone or a
// dropped connection cannot lose time: the state is always recomputed from the log.
export type EventKind = 'start' | 'next' | 'pause' | 'resume' | 'stop';
export interface ClockEvent { k: EventKind; t: number }
/** `undone`: when the last undo was. An undo removes an event, so without this a second tap could not be told apart. */
export interface RaceLog { v: 1; id: string; ev: ClockEvent[]; undone?: number }

/** Two taps closer than this count as one. */
export const MIN_TAP_GAP_MS = 800;

export interface ClockState {
  phase: 'idle' | 'running' | 'paused' | 'finished';
  /** Segment in progress, or SEGMENT_COUNT when all are done. */
  segment: number;
  completed: number;
  activeMs: number;
  pausedMs: number;
  elapsedMs: number;
  segmentMs: number;
}
export type Rejection = 'not_running' | 'paused' | 'double_tap' | 'nothing_to_undo' | 'already_started';
export type Result = { log: RaceLog; ok: true } | { log: RaceLog; ok: false; why: Rejection };

export const newLog = (id: string): RaceLog => ({ v: 1, id, ev: [] });

interface Folded { start: number; bounds: number[]; paused: number; pausedSince: number | null; stopped: boolean; last: number }
function fold(log: RaceLog): Folded | null {
  const first = log.ev[0];
  if (!first) return null;
  const f: Folded = { start: first.t, bounds: [], paused: 0, pausedSince: null, stopped: false, last: first.t };
  for (const e of log.ev) {
    f.last = e.t;
    if (e.k === 'pause') f.pausedSince = e.t;
    else if (e.k === 'resume' && f.pausedSince !== null) { f.paused += e.t - f.pausedSince; f.pausedSince = null; }
    else if (e.k === 'next') f.bounds.push(e.t - f.start - f.paused);
    else if (e.k === 'stop') f.stopped = true;
  }
  return f;
}

export function readClock(log: RaceLog, now: number): ClockState {
  const f = fold(log);
  if (!f) return { phase: 'idle', segment: 0, completed: 0, activeMs: 0, pausedMs: 0, elapsedMs: 0, segmentMs: 0 };
  const finished = f.stopped || f.bounds.length >= SEGMENT_COUNT;
  // A device clock that jumps backwards must not produce negative time.
  const t = finished ? f.last : Math.max(now, f.last);
  const pausedMs = f.paused + (f.pausedSince === null ? 0 : t - f.pausedSince);
  const elapsedMs = t - f.start;
  const activeMs = elapsedMs - pausedMs;
  return {
    phase: finished ? 'finished' : f.pausedSince === null ? 'running' : 'paused',
    segment: f.bounds.length, completed: f.bounds.length, activeMs, pausedMs, elapsedMs,
    segmentMs: activeMs - (f.bounds.at(-1) ?? 0),
  };
}

const push = (log: RaceLog, k: EventKind, now: number): Result => {
  const t = Math.max(now, log.ev.at(-1)?.t ?? now);
  return { ok: true, log: { ...log, ev: [...log.ev, { k, t }] } };
};
/** The second tap of an undo that already counted. */
const undoneNow = (log: RaceLog, now: number) => log.undone !== undefined && Math.abs(now - log.undone) < MIN_TAP_GAP_MS;
const reject = (log: RaceLog, why: Rejection): Result => ({ ok: false, log, why });

export const start = (log: RaceLog, now: number): Result => (log.ev.length ? reject(log, 'already_started') : push(log, 'start', now));

export function next(log: RaceLog, now: number): Result {
  const s = readClock(log, now);
  if (s.phase === 'paused') return reject(log, 'paused');
  if (s.phase !== 'running') return reject(log, 'not_running');
  // Resume and Next are the same place on the screen, so any tap just before counts, not only a Next.
  // And a pause in between does not make a segment longer: nothing is completed in zero seconds.
  const split = Math.round(s.activeMs / 1000) - Math.round((s.activeMs - s.segmentMs) / 1000);
  if (now - log.ev.at(-1)!.t < MIN_TAP_GAP_MS || split < 1 || undoneNow(log, now)) return reject(log, 'double_tap');
  return push(log, 'next', now);
}
export const pause = (log: RaceLog, now: number): Result =>
  readClock(log, now).phase === 'running' ? push(log, 'pause', now) : reject(log, 'not_running');
export const resume = (log: RaceLog, now: number): Result =>
  readClock(log, now).phase === 'paused' ? push(log, 'resume', now) : reject(log, 'not_running');

/** Ends the session early. The segment in progress is left out, so the record is partial. */
export function stop(log: RaceLog, now: number): Result {
  const p = readClock(log, now).phase;
  return p === 'running' || p === 'paused' ? push(log, 'stop', now) : reject(log, 'not_running');
}

/** Removes the last transition (or the early stop). Its time flows back into the previous segment. */
export function undo(log: RaceLog, now: number): Result {
  if (undoneNow(log, now)) return reject(log, 'double_tap');
  const i = log.ev.findLastIndex((e) => e.k === 'next' || e.k === 'stop');
  if (i < 0) return reject(log, 'nothing_to_undo');
  return { ok: true, log: { ...log, ev: log.ev.filter((_, j) => j !== i), undone: now } };
}

/**
 * Whole-second splits. Cumulative boundaries are rounded, not each split, so the splits
 * always add up to the rounded total. Everything downstream uses these same numbers.
 *
 * `pausedS` is everything that is not a completed segment: the pauses, and after an early stop also the
 * segment that was left. So the start plus the elapsed time is the moment it really ended.
 */
export function toSplits(log: RaceLog): { splits: (number | null)[]; pausedS: number; startedAt: number } {
  const f = fold(log);
  if (!f) throw new Error('The session has not started');
  const splits: (number | null)[] = Array(SEGMENT_COUNT).fill(null);
  let prev = 0;
  f.bounds.forEach((b, i) => { const r = Math.round(b / 1000); splits[i] = r - prev; prev = r; });
  // Rounding pauses on their own could add a second that never happened. The total is rounded
  // once, and the pause is what is left after the active time.
  const pausedS = Math.round((f.last - f.start) / 1000) - prev;
  return { splits, pausedS, startedAt: Math.round(f.start / 1000) };
}

export function parseLog(raw: string): RaceLog | null {
  try {
    const x = JSON.parse(raw) as RaceLog;
    const kinds = ['start', 'next', 'pause', 'resume', 'stop'];
    if (x?.v !== 1 || typeof x.id !== 'string' || !Array.isArray(x.ev)) return null;
    let last = 0;
    for (const [i, e] of x.ev.entries()) {
      if (!kinds.includes(e?.k) || !Number.isFinite(e.t) || e.t < last || (i === 0) !== (e.k === 'start')) return null;
      last = e.t;
    }
    return { v: 1, id: x.id, ev: x.ev.map(({ k, t }) => ({ k, t })), ...(Number.isFinite(x.undone) ? { undone: x.undone! } : {}) };
  } catch { return null; }
}
