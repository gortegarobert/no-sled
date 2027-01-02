// What the build writes into the pages. The times of the two sessions are the reference case of
// test/netblock.test.ts. The differences are not written anywhere: the engine compares both sessions
// as it would compare two real ones, and refuses if they are not comparable.
import { analyse, type BlockResult } from '../core/netblock.ts';
import { buildWorkout, type Template } from '../core/hevy.ts';
import { proposeNext } from '../core/next.ts';
import { STATIONS, raceStandard, type StationNo } from '../core/rules.ts';
import { SEGMENTS, type SessionRecord } from '../core/segments.ts';
import { costBlock, lane, lanes, safe } from './parts.ts';
import { performed, planOf, type Fields, type Setup } from './session.ts';
import * as V from './views.ts';

const N: StationNo = 2, WEEK = 7 * 86_400;
/** A gym that nobody has: no sled, and a treadmill with a sled mode. */
export const GYM: Setup = { division: 'MO', format: 'H', minutes: 60, runMode: 'treadmill', gear: ['sledTreadmill', 'skierg', 'rowerg', 'sandbag', 'wallball', 'space', 'kettlebells', 'cable'], swaps: {} };
const TYPED: Record<string, Fields> = { tsp: { level: '8', machine: 'GYM-A' }, cbr: { load: '45', machine: 'GYM-A' } };
const PLAN = planOf(GYM);
/** Made-up times, in the order of the race: run, walk in, station and walk out, eight times. */
function session(id: string, startedAt: number, times: readonly number[]): SessionRecord {
  return {
    id, startedAt, division: GYM.division, format: GYM.format, runMode: GYM.runMode, pausedS: 0, splits: [...times], edited: [],
    stations: PLAN.stations.map((s) => performed(s.option!, { value: s.target!.value, loadKg: s.loadKg }, TYPED[s.option!.code])),
  };
}
const START = 1_798_000_000;
export const BEFORE = session('before0000', START, [
  146, 14, 138, 13,  149, 12, 86, 12,  152, 15, 112, 14,  158, 13, 151, 16,  163, 14, 137, 13,  157, 12, 61, 15,  160, 13, 133, 17,  168, 14, 171]);
export const AFTER = session('after00000', START + WEEK, [
  145, 14, 135, 13,  148, 12, 78, 12,  167, 14, 110, 14,  160, 13, 149, 15,  164, 14, 136, 12,  156, 12, 60, 14,  161, 13, 131, 16,  169, 13, 168]);

export const compared = () => analyse(AFTER, [BEFORE]);
export function example(): BlockResult { return compared().blocks[N - 1]!; }
/** The names are those of Hevy. There are no ids here: this is never sent, and the page does not show them. */
const shown = (title: string, type: string): Template => ({ id: 'example', title, type });
const IN_HEVY = { run: shown('Running', 'distance_duration'), stations: {
  1: shown('Ski Erg', 'distance_duration'), 2: shown('Sled Push', 'short_distance_weight'), 3: shown('Seated Cable Row - V Grip (Cable)', 'weight_reps'), 4: shown('Burpee Broad Jumps', 'distance_duration'),
  5: shown('Rowing Machine', 'distance_duration'), 6: shown('Farmers Walk', 'short_distance_weight'), 7: shown('Walking Lunge (Sandbag)', 'short_distance_weight'), 8: shown('Wall Ball', 'weight_reps') } };
/** What a save would write, without the code that only machines read. */
const note = () => buildWorkout(AFTER, IN_HEVY).workout.description.split('\n\n[NS')[0]!;

const race = (n: StationNo) => { const r = raceStandard(n, 'MO', 'F'); return `${r.value.toLocaleString('en-US')} ${r.unit}`; };
/** Each {{NAME}} of the pages, and what goes there. */
export function fill(): Record<string, string> {
  const b = example();
  if (b.status !== 'valid') throw new Error(`The engine cannot compare the example: ${b.status}, ${b.reason}`);
  const a = compared(), at = SEGMENTS.findIndex((s) => s.kind === 'station' && s.n === N);
  const before = AFTER.splits.slice(0, at).reduce<number>((x, y) => x + y!, 0);
  return {
    DEMO_FIT: V.fit(PLAN), DEMO_PLAN: V.plannedAll(PLAN, TYPED, false),
    DEMO_RACE: V.race({ segment: at, paused: false, segmentS: AFTER.splits[at]!, activeS: before + AFTER.splits[at]!, canUndo: true }, PLAN, TYPED, false),
    DEMO_NEXT: V.proposal(proposeNext(AFTER, a)), DEMO_NOTE: safe(note()),
    COST: costBlock(N, b.block!, b.reference!.block, b.delta!),
    COST_WALKS: (({ station, block: x, reference, delta }) => costBlock(station, x!, reference!.block, delta!))(a.blocks[2]!),
    BASELINE: V.baseline(analyse(BEFORE, []), BEFORE, false), PACE: V.paceField({ min: '', sec: '' }),
    LANES: lanes(STATIONS.map((n) => lane(n, race(n)))),
    LANES_SAMPLE: lanes(STATIONS.map((n) => lane(n, race(n), n < N ? 'done' : n === N ? 'now' : 'todo'))),
  };
}
