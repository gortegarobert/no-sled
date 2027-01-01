// Race standards: HYROX Singles Rulebook EN, season 26/27, sections 4.1 and 8.
// https://maintain.hyrox.com/rulebooks/HYROX_RulebookSingles_EN.pdf

export const DIVISIONS = ['WO', 'MO', 'WP', 'MP'] as const;
export type Division = (typeof DIVISIONS)[number];
export const DIVISION_LABEL: Record<Division, string> = {
  WO: 'Women Open', MO: 'Men Open', WP: 'Women Pro', MP: 'Men Pro',
};

export const FORMATS = ['F', 'H', 'Q'] as const;
export type Format = (typeof FORMATS)[number];
export const FORMAT_LABEL: Record<Format, string> = { F: 'Full', H: 'Half', Q: 'Quarter' };
export const FRACTION: Record<Format, number> = { F: 1, H: 0.5, Q: 0.25 };
/** Half and Quarter are No Sled practice formats, not race categories. */
export const isPracticeFormat = (f: Format) => f !== 'F';

export const MINUTES = [30, 45, 60, 90] as const;
export type Minutes = (typeof MINUTES)[number];

export const STATIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export type StationNo = (typeof STATIONS)[number];
export const STATION_NAME: Record<StationNo, string> = {
  1: 'SkiErg', 2: 'Sled Push', 3: 'Sled Pull', 4: 'Burpee Broad Jumps',
  5: 'Rowing', 6: 'Farmers Carry', 7: 'Sandbag Lunges', 8: 'Wall Balls',
};

export type Unit = 'm' | 'reps' | 's';
export interface RaceStandard {
  station: StationNo;
  unit: 'm' | 'reps';
  value: number;
  loadKg: number | null;
  loadNote: string | null;
  targetHeightM: number | null;
}

const WORK: Record<StationNo, { unit: 'm' | 'reps'; full: number }> = {
  1: { unit: 'm', full: 1000 }, 2: { unit: 'm', full: 50 }, 3: { unit: 'm', full: 50 },
  4: { unit: 'm', full: 80 }, 5: { unit: 'm', full: 1000 }, 6: { unit: 'm', full: 200 },
  7: { unit: 'm', full: 100 }, 8: { unit: 'reps', full: 100 },
};
const LOAD: Partial<Record<StationNo, { kg: Record<Division, number>; note: string }>> = {
  2: { kg: { WO: 102, MO: 152, WP: 152, MP: 202 }, note: 'including sled' },
  3: { kg: { WO: 78, MO: 103, WP: 103, MP: 153 }, note: 'including sled' },
  6: { kg: { WO: 16, MO: 24, WP: 24, MP: 32 }, note: 'per hand' },
  7: { kg: { WO: 10, MO: 20, WP: 20, MP: 30 }, note: 'total' },
  8: { kg: { WO: 4, MO: 6, WP: 6, MP: 9 }, note: 'ball' },
};
const TARGET_HEIGHT: Record<Division, number> = { WO: 2.7, MO: 3, WP: 2.7, MP: 3 };

/** Work scales with the format. Weight never does. */
export function raceStandard(station: StationNo, division: Division, format: Format): RaceStandard {
  const w = WORK[station];
  const load = LOAD[station];
  return {
    station, unit: w.unit, value: w.full * FRACTION[format],
    loadKg: load ? load.kg[division] : null,
    loadNote: load ? load.note : null,
    targetHeightM: station === 8 ? TARGET_HEIGHT[division] : null,
  };
}
export const runDistanceM = (f: Format) => 1000 * FRACTION[f];
/** Short word used in sentences such as "8s faster on the push." */
export const STATION_WORD: Record<StationNo, string> = {
  1: 'ski', 2: 'push', 3: 'pull', 4: 'burpees', 5: 'row', 6: 'carry', 7: 'lunges', 8: 'wall balls',
};
