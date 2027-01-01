import type { Division, Format, StationNo, Unit } from './rules.ts';
import type { RunMode } from './plan.ts';

// Timing convention of No Sled: Run, Roxzone In, Station, Roxzone Out, repeated,
// ending at station 8. 8 runs + 8 stations + 15 transitions = 31 segments.
export type SegmentKind = 'run' | 'in' | 'station' | 'out';
export interface Segment { index: number; kind: SegmentKind; n: StationNo }

export const SEGMENTS: readonly Segment[] = (() => {
  const out: Segment[] = [];
  const add = (kind: SegmentKind, n: number) => out.push({ index: out.length, kind, n: n as StationNo });
  for (let n = 1; n <= 8; n++) {
    add('run', n); add('in', n); add('station', n);
    if (n < 8) add('out', n);
  }
  return out;
})();
export const SEGMENT_COUNT = SEGMENTS.length;
export const segIndex = (kind: SegmentKind, n: number) => {
  const s = SEGMENTS.find((x) => x.kind === kind && x.n === n);
  if (!s) throw new RangeError(`No segment ${kind} ${n}`);
  return s.index;
};

/** What the athlete actually did at a station, never what was planned. */
export interface Performed {
  code: string;
  unit: Unit;
  value: number;
  loadKg: number | null;
  level: number | null;
  machine: string | null;
  rpe: number | null;
}
export interface SessionRecord {
  id: string;
  division: Division;
  format: Format;
  runMode: RunMode;
  /** Epoch seconds. */
  startedAt: number;
  pausedS: number;
  /** Whole seconds per segment. null means the segment was not completed. */
  splits: (number | null)[];
  /** Indexes of splits the athlete corrected by hand. */
  edited: number[];
  /** One entry per station. null when that station was not performed. */
  stations: (Performed | null)[];
}

export const activeS = (r: SessionRecord) => r.splits.reduce<number>((a, b) => a + (b ?? 0), 0);
export const elapsedS = (r: SessionRecord) => activeS(r) + r.pausedS;
export const isPartial = (r: SessionRecord) => r.splits.some((s) => s === null);
export const roxzoneS = (r: SessionRecord) =>
  SEGMENTS.reduce((a, s) => a + (s.kind === 'in' || s.kind === 'out' ? r.splits[s.index] ?? 0 : 0), 0);

export function correctSplit(r: SessionRecord, index: number, seconds: number): SessionRecord {
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 7200) throw new RangeError('A split must be 0 to 7200 whole seconds');
  if (index < 0 || index >= SEGMENT_COUNT || r.splits[index] === null) throw new RangeError('Only completed splits can be corrected');
  const splits = r.splits.slice();
  splits[index] = seconds;
  return { ...r, splits, edited: [...new Set([...r.edited, index])].sort((a, b) => a - b) };
}
