// One session on this device, from the plan to the result. It is pure: the page (race.ts) draws it and
// stores it, and every figure comes from src/core.
import { MACHINE_PATTERN, cleanMachine, newSessionId, validateRecord } from '../core/marker.ts';
import { clock, type Mapping, type Template } from '../core/hevy.ts';
import { DEFAULT_PACE_S_PER_KM, PACE_LIMITS, buildPlan, type Plan, type PlanInput, type RunMode } from '../core/plan.ts';
import { STATION_NAME, type Division, type Format, type Minutes, type StationNo } from '../core/rules.ts';
import type { SaveState } from '../core/save.ts';
import { SEGMENTS, correctSplit, segIndex, type Performed, type SessionRecord } from '../core/segments.ts';
import { canUse, optionByCode, type Gear, type StationOption } from '../core/stations.ts';
import { parseLog, readClock, toSplits, type RaceLog } from '../core/timer.ts';

export interface Setup { division: Division; format: Format; minutes: Minutes; runMode: RunMode; gear: Gear[]; swaps: Partial<Record<StationNo, string>> }
/** What the athlete typed about an exercise, as it was typed. Absent means the value of the plan. */
export interface Fields { value?: string; load?: string; level?: string; machine?: string; rpe?: string }
/** Run pace per km as it was typed. Blank means the one we assume. The estimate uses it, and the times of a routine. */
export interface Pace { min: string; sec: string }
export interface WorkoutSave { state: SaveState; record: SessionRecord; mapping: Mapping }
export interface RoutineSave { state: SaveState; id: string; plan: PlanInput & { swaps: Setup['swaps'] }; mapping: Mapping; loads: Partial<Record<StationNo, number | null>>; /** With the time of runs and machines. Absent in the ones from before. */ timed?: true }
export interface Draft {
  v: 1;
  /** When it last changed, in milliseconds. */
  at: number;
  /** The Hevy account it belongs to, as a tag. null until one is connected. */
  owner: string | null;
  setup: Setup;
  /** The gear is the athlete's word. false: it is the usual gym that a new session begins with, and nobody has said that it is theirs. */
  chose: boolean;
  /** Apart from the setup, because no workout depends on it. The times of a routine do. */
  pace: Pace;
  /** By code of exercise, so that a swap never carries the load of another exercise. */
  fields: Record<string, Fields>;
  log: RaceLog | null;
  edits: Record<number, number>;
  /** Hevy exercises the athlete picked, by code of exercise and "run". null: description only. */
  picks: Record<string, Template | null>;
  /** The same for a routine. Apart, because there the exercise has to be read before doing it. */
  routinePicks: Record<string, Template | null>;
  /** Times in a row that an exercise could not be added to the athlete's list. After two, this plan does not try again. */
  doubts: number;
  workout: WorkoutSave | null;
  routine: RoutineSave | null;
}

/** A gym without a sled, to be corrected by the athlete. */
const USUAL: Gear[] = ['skierg', 'rowerg', 'wallball', 'space', 'treadmill', 'kettlebells', 'dumbbells', 'cable'];
export const fresh = (setup?: Setup, fields: Draft['fields'] = {}): Draft => ({
  v: 1, at: 0, owner: null, setup: setup ?? { division: 'WO', format: 'H', minutes: 60, runMode: 'treadmill', gear: USUAL, swaps: {} }, chose: false,
  pace: { min: '', sec: '' }, fields, log: null, edits: {}, picks: {}, routinePicks: {}, doubts: 0, workout: null, routine: null,
});
/** The same plan again. What was done, its times and its saves stay with the session before. */
export const again = (d: Draft): Draft => ({
  ...fresh(d.setup, Object.fromEntries(Object.entries(d.fields).map(([code, { value: _, rpe: __, ...rest }]) => [code, rest]))), owner: d.owner, chose: d.chose, pace: d.pace, picks: d.picks, routinePicks: d.routinePicks, routine: waits(d.routine?.state) ? d.routine : null,
});

export const waits = (s: SaveState | undefined) => s?.s === 'sending' || s?.s === 'pending';
export const unresolved = (d: Draft) => waits(d.workout?.state) || waits(d.routine?.state);
/** Once it was sent, the session is what was sent. Another content under the same id would be refused. */
export const isLocked = (d: Draft) => !!d.workout && d.workout.state.s !== 'rejected';

export type Stage = 'plan' | 'race' | 'result';
export const stageOf = (d: Draft, now: number): Stage => (!d.log?.ev.length ? 'plan' : readClock(d.log, now).phase === 'finished' ? 'result' : 'race');

/** Swaps that the gear no longer allows are dropped, never forced. */
export function planOf(s: Setup, paceSPerKm?: number): Plan {
  const gear = new Set(s.gear);
  const swaps = Object.fromEntries(Object.entries(s.swaps).filter(([n, code]) => { const o = optionByCode(code); return o?.station === Number(n) && canUse(o, gear); }));
  const { swaps: _, ...input } = s;
  return buildPlan(paceSPerKm === undefined ? input : { ...input, paceSPerKm }, swaps);
}
/** The pace in seconds per km, nothing if it was left blank, or why it cannot be used. */
export function paceOf({ min, sec }: Pace): { s?: number; why?: string } {
  const [m, x] = [min.trim(), sec.trim()], s = Number(m) * 60 + Number(x), [lo, hi] = PACE_LIMITS;
  if (!m && !x) return {};
  return /^\d+$/.test(m) && /^\d*$/.test(x) && Number(x) < 60 && s >= lo && s <= hi ? { s }
    : { why: `Minutes and seconds per km, from ${clock(lo)} to ${clock(hi)}. Until then the estimate uses ${clock(DEFAULT_PACE_S_PER_KM)}.` };
}
/** Time is an estimate, and a station without an option makes a partial session. Both can go ahead. */
export const canStart = (p: Plan) => !p.conflicts.some((c) => c.kind === 'run_mode') && p.stations.some((s) => s.option);

const number = (text: string, name: string, lo: number, hi: number, whole = false): number => {
  const n = Number(text.trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < lo || n > hi) throw new TypeError(`${name}: a number from ${lo} to ${hi}.`);
  if (whole ? !Number.isInteger(n) : Math.abs(n * 10 - Math.round(n * 10)) > 1e-6) throw new TypeError(whole ? `${name}: a whole number.` : `${name}: one decimal at most.`);
  return n;
};
/** What was done at a station. Throws with words for the athlete if something cannot be right. */
export function performed(o: StationOption, planned: { value: number; loadKg: number | null }, f: Fields = {}): Performed {
  const at = (what: string) => `Station ${o.station}, ${what}`, typed = (x?: string) => (x?.trim() ? x : null);
  const weighs = o.load === 'race' || o.load === 'self';
  const machine = o.machine && typed(f.machine) ? cleanMachine(f.machine!) : null;
  if (machine !== null && !MACHINE_PATTERN.test(machine)) throw new TypeError(`${at('machine name')}: use letters from A to Z and digits.`);
  return {
    code: o.code, unit: o.unit,
    value: f.value === undefined ? planned.value : number(f.value, at({ m: 'metres', reps: 'reps', s: 'seconds of work' }[o.unit]), o.unit === 'm' ? 0.1 : 1, 5000, o.unit !== 'm'),
    loadKg: !weighs ? null : f.load === undefined ? planned.loadKg : typed(f.load) === null ? null : number(f.load, at('load in kg'), 0.5, 500),
    level: o.load === 'level' && typed(f.level) ? number(f.level!, at('machine level'), 0, 100) : null,
    machine, rpe: typed(f.rpe) ? Number(f.rpe) : null,
  };
}

/**
 * The session as the engine understands it: only what was completed. A station with no exercise for
 * this gear is not work, so its time is not counted as such. It goes to the pauses, which keeps the end.
 */
export function recordOf(d: Draft): SessionRecord {
  if (!d.log) throw new TypeError('The session has not started.');
  const { splits, pausedS, startedAt } = toSplits(d.log), plan = planOf(d.setup);
  let paused = pausedS;
  // Only a race that began with an earlier version can have one. Nothing is done in zero seconds.
  splits.forEach((s, i) => { if (s === 0) splits[i] = null; });
  const stations = plan.stations.map((s) => {
    const i = segIndex('station', s.station), took = splits[i];
    if (took == null) return null;
    if (!s.option || !s.target) { splits[i] = null; paused += took; return null; }
    // Work by time is the time it took, not the target: whoever stops at one minute did one minute.
    const real = d.edits[i] ?? took, p = performed(s.option, { value: s.option.unit === 's' ? real : s.target.value, loadKg: s.loadKg }, d.fields[s.option.code]);
    if (p.unit === 's' && p.value > real) throw new TypeError(`Station ${s.station}, seconds of work: ${real} at most, which is what the station took.`);
    return p;
  });
  const { division, format, runMode } = d.setup;
  let r: SessionRecord = { id: d.log.id, division, format, runMode, startedAt, pausedS: paused, splits, edited: [], stations };
  for (const [i, seconds] of Object.entries(d.edits)) if (r.splits[Number(i)] != null) r = correctSplit(r, Number(i), seconds);
  return validateRecord(r);
}
export interface ToCheck { station: StationNo; name: string; why: string[]; /** Code of the exercise whose load is missing. */ load: string | null }
/** What a routine would have without the athlete having said it: each exercise in place of another, and each load left blank. */
export function toCheck(d: Draft, plan: Plan): ToCheck[] {
  const loads = loadsOf(d, plan);
  return plan.stations.flatMap((s) => {
    if (!s.option) return [];
    const o = s.option, blank = loads[s.station] === null;
    const why = [
      ...(o.basis === 'race' ? [] : [`In place of ${STATION_NAME[s.station]}. ${d.setup.swaps[s.station] === o.code ? 'You chose it.' : 'Roxcost chose it, from the gear of this plan.'}`]),
      ...(blank ? ['No load set.'] : []),
    ];
    return why.length ? [{ station: s.station, name: o.name, why, load: blank ? o.code : null }] : [];
  });
}
/** Loads for a routine. null is a load that the athlete left blank, and it stays blank. A level is never sent as a load. */
export function loadsOf(d: Draft, plan: Plan): Partial<Record<StationNo, number | null>> {
  const out: Partial<Record<StationNo, number | null>> = {};
  for (const s of plan.stations) if (s.option && s.target && (s.option.load === 'race' || s.option.load === 'self')) out[s.station] = performed(s.option, { value: s.target.value, loadKg: s.loadKg }, { load: d.fields[s.option.code]?.load }).loadKg;
  return out;
}

// ------------------------------------------------------------------ what this browser keeps
const KEY = 'ns_race', ASIDE = 'ns_race.';
export const KEEP_MS = 30 * 86_400_000;
export function parse(raw: string | null): Draft | null {
  try {
    const d = JSON.parse(raw ?? 'null') as Draft | null;
    if (d?.v !== 1 || !Number.isFinite(d.at)) return null;
    const log = d.log ? parseLog(JSON.stringify(d.log)) : null;
    if (d.log && !log) return null;
    const x = { ...fresh(), ...d, log };
    if (typeof x.pace?.min !== 'string' || typeof x.pace.sec !== 'string') x.pace = fresh().pace;
    // Sessions from before did not say it. Any other gear than the usual one was chosen.
    if (typeof d.chose !== 'boolean') x.chose = [...x.setup.gear].sort().join() !== [...USUAL].sort().join();
    planOf(x.setup);
    return x;
  } catch { return null; }
}
export const read = (s: Storage): Draft | null => { try { return parse(s.getItem(KEY)); } catch { return null; } };
/** false when the browser did not store it. */
export function write(s: Storage, d: Draft): boolean { try { s.setItem(KEY, JSON.stringify(d)); return true; } catch { return false; } }

/** The entry of a plan that was put aside. No session and no routine can have it as its id. */
const PLAN = 'plan';
/** A session that has started and is not known to be in Hevy. */
const trained = (d: Draft) => !!d.log?.ev.length && d.workout?.state.s !== 'saved';
/**
 * What an account has waiting here while it is not the one connected: each session and each routine in
 * an entry of its own, so that none takes the place of another. Throws if the browser does not store it.
 */
function putAside(s: Storage, d: Draft, now: number): void {
  if (!d.owner) return;
  const put = (id: string, x: Draft) => s.setItem(`${ASIDE}${d.owner}.${id}`, JSON.stringify({ ...x, at: now }));
  if (waits(d.routine?.state)) put(d.routine!.id, { ...fresh(), owner: d.owner, routine: d.routine });
  if (trained(d)) put(d.log!.id, { ...d, routine: null });
  // The gear, the exercises, the loads and the pace come back with the account. Nothing of what was done, and no name of a machine.
  if (d.chose) put(PLAN, { ...fresh(d.setup, Object.fromEntries(Object.entries(d.fields).flatMap(([code, { load }]) => (load === undefined ? [] : [[code, { load }]])))), owner: d.owner, chose: true, pace: d.pace });
}
/**
 * An account has connected. What belongs to another one is put aside, unseen, until its own account
 * comes back. A session that nobody owns yet is theirs: whoever trained is now connecting to save it.
 */
export function claim(s: Storage, d: Draft, account: string, now: number): Draft {
  let mine: Draft = d.owner && d.owner !== account ? { ...fresh(), owner: account } : { ...d, owner: account };
  if (d.owner && d.owner !== account) try { putAside(s, d, now); } catch { throw new Error('not stored'); }
  try {
    const keys = Array.from({ length: s.length }, (_, i) => s.key(i)!).filter((k) => k === ASIDE + account || k.startsWith(`${ASIDE}${account}.`));
    const back = keys.map((k) => ({ k, d: parse(s.getItem(k)) })).sort((a, b) => (b.d?.at ?? 0) - (a.d?.at ?? 0));
    for (const { k, d: x } of back) {
      if (k === `${ASIDE}${account}.${PLAN}`) continue;
      const session = !!x && trained(x), routine = !!x && waits(x.routine?.state);
      // What does not fit now waits for the next time: a session on screen is never replaced.
      if ((session && mine.log?.ev.length) || (routine && waits(mine.routine?.state))) continue;
      if (session) mine = { ...x, owner: account, routine: mine.routine };
      if (routine) mine = { ...mine, routine: x.routine };
      s.removeItem(k);
    }
    // A plan that is already chosen on screen is newer. One that is being done does not change.
    const k = `${ASIDE}${account}.${PLAN}`, plan = parse(s.getItem(k));
    if (plan && !mine.chose && !mine.log) mine = { ...mine, setup: plan.setup, chose: plan.chose, pace: plan.pace, fields: plan.fields };
    if (!mine.log) s.removeItem(k);
  } catch { /* storage is blocked: there is nothing aside */ }
  return mine;
}
/**
 * The plan goes on without its account, because the next session may be of somebody else. A routine
 * that waits for an answer stays with whoever sent it. Without storage for it, nothing is let go.
 */
export function release(s: Storage, d: Draft, now: number): Draft {
  if (d.owner) try { putAside(s, { ...d, log: null }, now); } catch { return d; }
  return d.owner ? { ...d, owner: null, picks: {}, routinePicks: {}, doubts: 0, routine: null } : d;
}
/** After Disconnect: nothing of a session that is already in Hevy, and all of one that is not. What waits for an answer waits for its account. */
export function leave(s: Storage, d: Draft, now: number): Draft {
  const { routine } = release(s, d, now), still = waits(routine?.state) ? routine : null;
  return trained(d) ? { ...d, picks: {}, routinePicks: {}, doubts: 0, routine: still } : { ...fresh(), ...(still ? { owner: d.owner, routine: still } : {}) };
}
/** The same two rules when it happens on another page of ours. */
export function leftElsewhere(s: Storage, account: string, now: number): void { const d = read(s); if (d?.owner === account) write(s, { ...leave(s, d, now), at: now }); }
export function cameElsewhere(s: Storage, account: string, now: number): void { const d = read(s); if (d?.owner && d.owner !== account) try { write(s, { ...claim(s, d, account, now), at: now }); } catch { /* it cannot be put aside, and /race says so */ } }
/** Removes what nobody came back for. */
export function sweep(s: Storage, now: number): void {
  try {
    for (const k of Array.from({ length: s.length }, (_, i) => s.key(i)!)) if ((k === KEY || k.startsWith(ASIDE)) && (parse(s.getItem(k))?.at ?? 0) < now - KEEP_MS) s.removeItem(k);
  } catch { /* storage is blocked */ }
}
export const isOurKey = (k: string | null) => k === KEY;
export const newId = newSessionId;

/** Every segment in words. Roxzone is the walk between the run and the station. */
export function segmentName(i: number, plan: Plan): string {
  const s = SEGMENTS[i]!;
  return s.kind === 'run' ? `Run ${s.n}` : s.kind === 'in' ? 'Roxzone in' : s.kind === 'out' ? 'Roxzone out' : plan.stations[s.n - 1]!.option?.name ?? `Station ${s.n}: nothing to do`;
}
