import { STATIONS, type StationNo } from './rules.ts';
import { optionByCode } from './stations.ts';
import { activeS, isPartial, segIndex, type Performed, type SessionRecord } from './segments.ts';

/** Stations 1 to 7: Roxzone In + station + Roxzone Out + next run. Station 8: Roxzone In + station. */
export interface Block { station: StationNo; stationS: number; transitionS: number; nextRunS: number | null; totalS: number }
export interface Delta { station: number; transition: number; nextRun: number | null; net: number }

export function block(r: SessionRecord, n: StationNo): Block | null {
  const inS = r.splits[segIndex('in', n)], stationS = r.splits[segIndex('station', n)];
  const outS = n < 8 ? r.splits[segIndex('out', n)] : 0;
  const runS = n < 8 ? r.splits[segIndex('run', n + 1)] : 0;
  if (inS == null || stationS == null || outS == null || runS == null) return null;
  return { station: n, stationS, transitionS: inS + outS, nextRunS: n < 8 ? runS : null, totalS: inS + stationS + outS + runS };
}
/** Negative is faster, positive is time lost. */
export const delta = (now: Block, before: Block): Delta => ({
  station: now.stationS - before.stationS,
  transition: now.transitionS - before.transitionS,
  nextRun: now.nextRunS === null || before.nextRunS === null ? null : now.nextRunS - before.nextRunS,
  net: now.totalS - before.totalS,
});

export type Mismatch = 'division' | 'format' | 'run_mode' | 'exercise' | 'work' | 'load' | 'level' | 'machine' | 'machine_unknown' | 'not_performed';

/** Conditions shared by the whole session. */
export function sessionMismatch(a: SessionRecord, b: SessionRecord): Mismatch | null {
  if (a.division !== b.division) return 'division';
  if (a.format !== b.format) return 'format';
  if (a.runMode !== b.runMode) return 'run_mode';
  return null;
}
export function stationMismatch(a: Performed | null, b: Performed | null): Mismatch | null {
  if (!a || !b) return 'not_performed';
  if (a.code !== b.code) return 'exercise';
  if (optionByCode(a.code)?.machine) {
    if (a.machine !== b.machine) return 'machine';
    // Resistance levels only mean something on one known machine.
    if (a.level !== null && a.machine === null) return 'machine_unknown';
  }
  if (a.unit !== b.unit || a.value !== b.value) return 'work';
  if (a.loadKg !== b.loadKg) return 'load';
  if (a.level !== b.level) return 'level';
  return null;
}

export type BlockStatus = 'valid' | 'baseline' | 'insufficient' | 'different_machine' | 'incompatible_format' | 'incompatible_protocol';
export interface BlockResult {
  station: StationNo;
  status: BlockStatus;
  /** Why the most recent earlier session could not be used. */
  reason: Mismatch | null;
  block: Block | null;
  reference: { id: string; startedAt: number; block: Block } | null;
  delta: Delta | null;
  comparable: number;
  /** Secondary context: median of the last three comparable blocks, once there are three. */
  medianOf3: { totalS: number; net: number } | null;
  corrected: boolean;
  /** An earlier station changed between the two sessions, so fatigue may differ. */
  earlierChanged: boolean;
}
export type SessionStatus = 'baseline' | 'insufficient' | 'different_machine' | 'incompatible_format' | 'valid';
export interface Analysis {
  status: SessionStatus;
  partial: boolean;
  corrected: boolean;
  run1S: number | null;
  activeS: number;
  blocks: BlockResult[];
  /** Set only when every block of a complete session has a valid comparison with the same earlier session. */
  sessionDelta: number | null;
  biggestLoss: { station: StationNo; net: number; component: 'station' | 'transition' | 'nextRun'; componentS: number } | null;
}

const median3 = (x: number[]) => x.slice().sort((a, b) => a - b)[1]!;
const blockEdited = (r: SessionRecord, n: StationNo) => {
  const idx = [segIndex('in', n), segIndex('station', n), ...(n < 8 ? [segIndex('out', n), segIndex('run', n + 1)] : [])];
  return r.edited.some((e) => idx.includes(e));
};

export function analyse(current: SessionRecord, history: readonly SessionRecord[]): Analysis {
  const earlier = history
    .filter((h) => h.id !== current.id && h.startedAt < current.startedAt)
    .sort((a, b) => b.startedAt - a.startedAt);

  const blocks = STATIONS.map((n): BlockResult => {
    const now = block(current, n);
    const why = (h: SessionRecord): Mismatch | null =>
      sessionMismatch(current, h) ?? stationMismatch(current.stations[n - 1] ?? null, h.stations[n - 1] ?? null) ?? (block(h, n) ? null : 'not_performed');
    const empty = { station: n, block: now, reference: null, delta: null, comparable: 0, medianOf3: null, corrected: blockEdited(current, n), earlierChanged: false };
    if (!now || !current.stations[n - 1]) return { ...empty, status: 'insufficient', reason: 'not_performed' };
    if (!earlier.length) return { ...empty, status: 'baseline', reason: null };
    const ok = earlier.filter((h) => why(h) === null);
    const ref = ok[0];
    if (!ref) {
      const reasons = earlier.map(why);
      // Prefer the closest miss: a different machine says more than a different format.
      const reason = reasons.find((r) => r === 'machine' || r === 'machine_unknown') ?? reasons[0]!;
      const status: BlockStatus =
        reason === 'machine' || reason === 'machine_unknown' ? 'different_machine'
        : reason === 'division' || reason === 'format' || reason === 'run_mode' ? 'incompatible_format'
        : reason === 'not_performed' ? 'insufficient' : 'incompatible_protocol';
      return { ...empty, status, reason };
    }
    const refBlock = block(ref, n)!;
    const med = ok.length >= 3 ? median3(ok.slice(0, 3).map((h) => block(h, n)!.totalS)) : null;
    return {
      ...empty, status: 'valid', reason: null,
      reference: { id: ref.id, startedAt: ref.startedAt, block: refBlock },
      delta: delta(now, refBlock), comparable: ok.length,
      medianOf3: med === null ? null : { totalS: med, net: now.totalS - med },
      corrected: blockEdited(current, n) || blockEdited(ref, n),
      earlierChanged: STATIONS.some((m) => m < n && stationMismatch(current.stations[m - 1] ?? null, ref.stations[m - 1] ?? null) !== null),
    };
  });

  const valid = blocks.filter((b) => b.status === 'valid');
  const partial = isPartial(current);
  const run1S = current.splits[0] ?? null;
  const ref = valid.length === 8 && valid.every((b) => b.reference!.id === valid[0]!.reference!.id)
    ? earlier.find((h) => h.id === valid[0]!.reference!.id) : undefined;
  const worst = valid.filter((b) => b.delta!.net > 0).sort((a, b) => b.delta!.net - a.delta!.net)[0];

  return {
    status: valid.length ? 'valid'
      : blocks.every((b) => b.status === 'insufficient') ? 'insufficient'
      : !earlier.length ? 'baseline'
      : blocks.some((b) => b.status === 'different_machine') ? 'different_machine'
      : blocks.some((b) => b.status === 'incompatible_format') ? 'incompatible_format' : 'insufficient',
    partial, corrected: current.edited.length > 0, run1S, activeS: activeS(current), blocks,
    sessionDelta: ref && !partial && !isPartial(ref) ? activeS(current) - activeS(ref) : null,
    biggestLoss: worst ? { station: worst.station, net: worst.delta!.net, ...driver(worst.delta!) } : null,
  };
}

/** The component that adds the most seconds. Arithmetic, not a cause. */
export function driver(d: Delta): { component: 'station' | 'transition' | 'nextRun'; componentS: number } {
  const parts = [['nextRun', d.nextRun ?? -Infinity], ['station', d.station], ['transition', d.transition]] as const;
  const [component, componentS] = parts.reduce((a, b) => (b[1] > a[1] ? b : a));
  return { component, componentS };
}

const change = (s: number, where: string) => (s === 0 ? `Same time on ${where}.` : `${Math.abs(s)}s ${s < 0 ? 'faster' : 'slower'} ${where === 'overall' ? '' : 'on '}${where}.`);
/** Plain sentences built from the numbers, e.g. "8s faster on the push." */
export function describe(d: Delta, stationWord: string): string[] {
  const out = [change(d.station, `the ${stationWord}`)];
  if (d.transition !== 0) out.push(change(d.transition, 'transitions'));
  if (d.nextRun !== null) out.push(change(d.nextRun, 'the next run'));
  out.push(d.net === 0 ? 'No net change overall.' : change(d.net, 'overall'));
  return out;
}

/** Comparison against the athlete's own goal. Kept apart from history on purpose. */
export function versusTarget(r: SessionRecord, targets: readonly (number | null)[]): { index: number; overS: number } | null {
  let worst: { index: number; overS: number } | null = null;
  r.splits.forEach((s, index) => {
    const t = targets[index];
    if (s === null || t == null) return;
    if (s - t > 0 && (!worst || s - t > worst.overS)) worst = { index, overS: s - t };
  });
  return worst;
}
