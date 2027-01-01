import type { StationNo } from './rules.ts';
import { optionByCode } from './stations.ts';
import { runDistanceM } from './rules.ts';
import type { Performed, SessionRecord } from './segments.ts';
import type { Analysis } from './netblock.ts';

export type NextSession =
  | { kind: 'repeat'; why: string }
  | { kind: 'block_practice'; station: StationNo; rounds: number; work: Performed; stationTargetS: number; runM: number | null; runTargetS: number | null; focus: 'station' | 'transition' | 'nextRun'; transitionTargetS: number; why: string };

/** Rounds of block practice. A product choice, not a training prescription. */
export const PRACTICE_ROUNDS = 3;

export function proposeNext(current: SessionRecord, a: Analysis): NextSession {
  const loss = a.biggestLoss;
  if (!loss) {
    return { kind: 'repeat', why: a.status === 'valid'
      ? 'No block lost time. Repeat the same session to confirm it.'
      : 'There is nothing comparable yet. Repeat this exact session so the next one can be measured against it.' };
  }
  const b = a.blocks[loss.station - 1]!;
  const ref = b.reference!.block;
  const name = optionByCode(current.stations[loss.station - 1]!.code)?.name ?? `station ${loss.station}`;
  const part = { station: `the ${name} itself`, transition: 'the transitions', nextRun: 'the run that followed' }[loss.component];
  return {
    kind: 'block_practice', station: loss.station, rounds: PRACTICE_ROUNDS, work: current.stations[loss.station - 1]!,
    // Targets are times this athlete has already recorded in the reference session.
    stationTargetS: ref.stationS, transitionTargetS: ref.transitionS,
    runM: ref.nextRunS === null ? null : runDistanceM(current.format), runTargetS: ref.nextRunS,
    focus: loss.component,
    why: `Block ${loss.station} was ${loss.net}s slower. ${loss.componentS}s of change came from ${part}.`,
  };
}
