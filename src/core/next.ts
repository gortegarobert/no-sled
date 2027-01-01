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
    const compared = a.blocks.filter((b) => b.status === 'valid').length;
    const missing = a.blocks.filter((b) => b.status === 'missing_data').map((b) => b.station);
    // Never "nothing was lost" about blocks that were not compared.
    const result = !compared ? 'There is nothing comparable yet.'
      : compared === a.blocks.length ? 'No block lost time.'
      : `None of the ${compared} compared block${compared > 1 ? 's' : ''} lost time. The rest could not be compared.`;
    const how = missing.length
      ? `Next time, note the level, weight and machine at station${missing.length > 1 ? 's' : ''} ${missing.join(', ')}.`
      : compared ? 'Repeat the same session to confirm it.'
      : 'Repeat this exact session so the next one can be measured against it.';
    return { kind: 'repeat', why: `${result} ${how}` };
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
