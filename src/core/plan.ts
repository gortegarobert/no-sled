import {
  FORMATS, FORMAT_LABEL, FRACTION, MINUTES, STATIONS, raceStandard, runDistanceM,
  type Division, type Format, type Minutes, type RaceStandard, type StationNo, type Unit,
} from './rules.ts';
import { canUse, optionByCode, optionsFor, type Basis, type Gear, type StationOption } from './stations.ts';

export const RUN_MODES = ['treadmill', 'outdoor', 'track'] as const;
export type RunMode = (typeof RUN_MODES)[number];

/** Planning assumptions. Shown as such, and editable. */
export const DEFAULT_PACE_S_PER_KM = 330;
export const TRANSITION_ESTIMATE_S = 20;
export const TRANSITIONS = 15;
/** Seconds per km that an estimate accepts: 2:00 to 15:00. */
export const PACE_LIMITS = [120, 900] as const;

export interface PlanInput {
  division: Division; format: Format; minutes: Minutes; gear: readonly Gear[]; runMode: RunMode;
  paceSPerKm?: number;
  /** The athlete's own goal. Never derived from the time available. */
  targetS?: number | null;
}
export interface PlannedStation {
  station: StationNo;
  race: RaceStandard;
  option: StationOption | null;
  target: { unit: Unit; value: number; basis: Basis } | null;
  /** Race weight when the implement matches, otherwise null until the athlete sets it. */
  loadKg: number | null;
  estimateS: number;
  alternatives: readonly string[];
}
export type Conflict =
  | { kind: 'time'; message: string; estimateS: number; availableS: number }
  | { kind: 'no_option'; station: StationNo; message: string }
  | { kind: 'run_mode'; message: string };
export type Alternative = { kind: 'format'; format: Format } | { kind: 'minutes'; minutes: Minutes };
export interface Plan {
  input: PlanInput;
  runM: number;
  stations: PlannedStation[];
  availableS: number;
  estimateS: number;
  /** What the estimate is made of. The three add up to it. */
  parts: { runS: number; stationsS: number; transitionsS: number };
  paceSPerKm: number;
  targetS: number | null;
  volume: number;
  conflicts: Conflict[];
  alternatives: Alternative[];
  /** True only when every station has real work and the session fits. */
  ready: boolean;
}

function planStation(station: StationNo, division: Division, format: Format, gear: ReadonlySet<Gear>, code?: string): PlannedStation {
  const usable = optionsFor(station, gear);
  const option = (code ? usable.find((o) => o.code === code) : usable[0]) ?? null;
  const race = raceStandard(station, division, format);
  return {
    station, race, option,
    target: option && { unit: option.unit, value: option.full * FRACTION[format], basis: option.basis },
    loadKg: option?.load === 'race' ? race.loadKg : null,
    estimateS: option ? Math.round(option.estimateS * FRACTION[format]) : 0,
    alternatives: usable.filter((o) => o !== option).map((o) => o.code),
  };
}

/** Everything that stops a plan from being ready, for one format and one amount of time. */
function assess(input: PlanInput, stations: readonly PlannedStation[], gear: ReadonlySet<Gear>, pace: number) {
  const parts = partsOf(stations, input.format, pace), estimateS = parts.runS + parts.stationsS + parts.transitionsS, availableS = input.minutes * 60;
  const conflicts: Conflict[] = [];
  for (const s of stations) {
    if (!s.option) conflicts.push({ kind: 'no_option', station: s.station, message: `No safe option for station ${s.station} with this gear. Add equipment or leave it out and record a partial session.` });
  }
  if (input.runMode === 'treadmill' && !gear.has('treadmill') && !gear.has('sledTreadmill')) {
    conflicts.push({ kind: 'run_mode', message: 'Treadmill runs need a treadmill. Choose outdoor or track.' });
  }
  if (estimateS > availableS) {
    conflicts.push({ kind: 'time', estimateS, availableS, message: `${FORMAT_LABEL[input.format]} needs about ${Math.ceil(estimateS / 60)} min. You have ${input.minutes}.` });
  }
  return { parts, estimateS, availableS, conflicts };
}

const partsOf = (stations: readonly PlannedStation[], format: Format, pace: number): Plan['parts'] =>
  ({ runS: Math.round(8 * FRACTION[format] * pace), stationsS: stations.reduce((a, s) => a + s.estimateS, 0), transitionsS: TRANSITIONS * TRANSITION_ESTIMATE_S });

/** `swaps` holds the athlete's own station choices. A swap that needs absent gear is refused. */
export function buildPlan(input: PlanInput, swaps: Partial<Record<StationNo, string>> = {}): Plan {
  const gear = new Set(input.gear);
  const pace = input.paceSPerKm ?? DEFAULT_PACE_S_PER_KM;
  if (!(pace >= PACE_LIMITS[0] && pace <= PACE_LIMITS[1])) throw new RangeError('Run pace must be between 2:00 and 15:00 per km');
  for (const [n, code] of Object.entries(swaps)) {
    const o = optionByCode(code);
    if (!o || o.station !== Number(n) || !canUse(o, gear)) throw new RangeError(`Station ${n} cannot use "${code}" with this gear`);
  }
  const make = (format: Format) => STATIONS.map((n) => planStation(n, input.division, format, gear, swaps[n]));
  const stations = make(input.format);
  const { parts, estimateS, availableS, conflicts } = assess(input, stations, gear, pace);

  // Shorter formats first, then more time. Offered only if nothing else stops them: with a station
  // that has no option, no change of format or time makes the session ready.
  const alternatives: Alternative[] = [];
  if (estimateS > availableS) {
    const ready = (change: Partial<PlanInput>) => {
      const other = { ...input, ...change };
      return assess(other, make(other.format), gear, pace).conflicts.length === 0;
    };
    for (const format of FORMATS) if (FRACTION[format] < FRACTION[input.format] && ready({ format })) alternatives.push({ kind: 'format', format });
    const minutes = MINUTES.find((m) => m > input.minutes && ready({ minutes: m }));
    if (minutes) alternatives.push({ kind: 'minutes', minutes });
  }
  return {
    input, runM: runDistanceM(input.format), stations, availableS, estimateS, parts, paceSPerKm: pace,
    targetS: input.targetS ?? null, volume: FRACTION[input.format], conflicts, alternatives,
    ready: conflicts.length === 0,
  };
}
