// What the build writes into the pages. The times of the two sessions are the reference case of
// test/netblock.test.ts. The differences are not written anywhere: the engine compares both sessions
// as it would compare two real ones, and refuses if they are not comparable.
import { analyse, type BlockResult } from '../core/netblock.ts';
import { STATIONS, raceStandard, type StationNo } from '../core/rules.ts';
import { SEGMENT_COUNT, segIndex, type SessionRecord } from '../core/segments.ts';
import { costBlock, lane, lanes } from './parts.ts';

const N: StationNo = 2, WEEK = 7 * 86_400;
function session(id: string, startedAt: number, times: { in: number; station: number; out: number; run: number }): SessionRecord {
  const splits: (number | null)[] = Array(SEGMENT_COUNT).fill(null);
  splits[segIndex('in', N)] = times.in; splits[segIndex('station', N)] = times.station;
  splits[segIndex('out', N)] = times.out; splits[segIndex('run', N + 1)] = times.run;
  return {
    id, startedAt, division: 'MO', format: 'H', runMode: 'treadmill', pausedS: 0, splits, edited: [],
    stations: STATIONS.map((n) => n === N ? { code: 'tsp', unit: 'm', value: 25, loadKg: null, level: 8, machine: 'GYM-A', rpe: null } : null),
  };
}
const START = 1_798_000_000;
export const BEFORE = session('before0000', START, { in: 12, station: 86, out: 12, run: 152 });
export const AFTER = session('after00000', START + WEEK, { in: 12, station: 78, out: 12, run: 167 });

export function example(): BlockResult { return analyse(AFTER, [BEFORE]).blocks[N - 1]!; }

const race = (n: StationNo) => { const r = raceStandard(n, 'MO', 'F'); return `${r.value.toLocaleString('en-US')} ${r.unit}`; };
/** Each {{NAME}} of the pages, and what goes there. */
export function fill(): Record<string, string> {
  const b = example();
  if (b.status !== 'valid') throw new Error(`The engine cannot compare the example: ${b.status}, ${b.reason}`);
  return {
    COST: costBlock(N, b.block!, b.reference!.block, b.delta!),
    LANES: lanes(STATIONS.map((n) => lane(n, race(n)))),
    LANES_SAMPLE: lanes(STATIONS.map((n) => lane(n, race(n), n < N ? 'done' : n === N ? 'now' : 'todo'))),
  };
}
