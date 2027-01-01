import type { Division, Format, StationNo } from '../src/core/rules.ts';
import { STATIONS } from '../src/core/rules.ts';
import { buildPlan, type RunMode } from '../src/core/plan.ts';
import { ALL_GEAR, type Gear } from '../src/core/stations.ts';
import { SEGMENTS, type SessionRecord } from '../src/core/segments.ts';
import type { Mapping, Template } from '../src/core/hevy.ts';

/** A complete session, with the load, level and machine of every station known. Block 2 carries the reference numbers from the product brief. */
export function session(o: {
  id?: string; day?: number; division?: Division; format?: Format; runMode?: RunMode; gear?: Gear[];
  block2?: [number, number, number, number]; level?: number | null; machine?: string | null;
} = {}): SessionRecord {
  const format = o.format ?? 'H';
  const gear = o.gear ?? ALL_GEAR.filter((g) => g !== 'sled');
  const plan = buildPlan({ division: o.division ?? 'MO', format, minutes: 90, gear, runMode: o.runMode ?? 'treadmill' });
  const splits: (number | null)[] = SEGMENTS.map((s) => (s.kind === 'run' ? 150 : s.kind === 'station' ? 140 : 15));
  const b = o.block2 ?? [12, 86, 12, 152];
  [5, 6, 7, 8].forEach((i, k) => { splits[i] = b[k]!; });
  return {
    id: o.id ?? 'aaaaaaaaaa', division: o.division ?? 'MO', format, runMode: o.runMode ?? 'treadmill',
    startedAt: 1_798_000_000 + (o.day ?? 0) * 86_400, pausedS: 30, splits, edited: [],
    stations: plan.stations.map((s) => s.option && {
      code: s.option.code, unit: s.option.unit, value: s.target!.value, loadKg: s.loadKg ?? (s.option.load === 'self' ? 45 : null),
      level: s.option.load === 'level' ? (o.level === undefined ? 8 : o.level) : null,
      machine: s.option.machine ? (o.machine === undefined ? 'GYM-A' : o.machine) : null, rpe: null,
    }),
  };
}
export const T = (id: string, title: string, type: string): Template => ({ id, title, type });
/** Fictional catalogue for simulated tests. These IDs do not exist in Hevy. */
export const CATALOGUE: Template[] = [
  T('MOCK-RUN', 'Running', 'distance_duration'), T('MOCK-SKI', 'Ski Machine', 'distance_duration'),
  T('MOCK-SLED', 'Sled Push', 'short_distance_weight'), T('MOCK-CROW', 'Seated Row (Cable)', 'weight_reps'),
  T('MOCK-BBJ', 'Burpee Broad Jump', 'distance_duration'), T('MOCK-ROW', 'Rowing Machine', 'distance_duration'),
  T('MOCK-FARM', 'Farmers Walk', 'short_distance_weight'), T('MOCK-SBL', 'Walking Lunge (Sandbag)', 'short_distance_weight'),
  T('MOCK-WB', 'Wall Ball', 'weight_reps'), T('MOCK-BENCH', 'Bench Press (Barbell)', 'weight_reps'),
];
export const byId = (id: string) => CATALOGUE.find((t) => t.id === id)!;
export const MAPPING: Mapping = {
  run: byId('MOCK-RUN'),
  stations: Object.fromEntries(STATIONS.map((n) => [n, byId(['', 'MOCK-SKI', 'MOCK-SLED', 'MOCK-CROW', 'MOCK-BBJ', 'MOCK-ROW', 'MOCK-FARM', 'MOCK-SBL', 'MOCK-WB'][n]!)])) as Record<StationNo, Template>,
};
