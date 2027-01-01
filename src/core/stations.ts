import type { StationNo, Unit } from './rules.ts';

export const RACE_GEAR = ['sled', 'sledTreadmill', 'skierg', 'rowerg', 'sandbag', 'wallball', 'space'] as const;
export const AUX_GEAR = ['treadmill', 'kettlebells', 'dumbbells', 'cable', 'bandAnchored', 'legPress', 'airBike'] as const;
export type Gear = (typeof RACE_GEAR)[number] | (typeof AUX_GEAR)[number];
export const ALL_GEAR: readonly Gear[] = [...RACE_GEAR, ...AUX_GEAR];
export const GEAR_LABEL: Record<Gear, string> = {
  sled: 'Sled with pull rope', sledTreadmill: 'Treadmill with a dedicated sled mode',
  skierg: 'SkiErg', rowerg: 'RowErg', sandbag: 'Sandbag', wallball: 'Wall ball and target',
  space: 'Clear lane (12.5 m or more)', treadmill: 'Treadmill', kettlebells: 'Pair of kettlebells',
  dumbbells: 'Dumbbells', cable: 'Cable machine', bandAnchored: 'Resistance band with a fixed anchor point',
  legPress: 'Leg press', airBike: 'Air bike',
};

/**
 * race: same implement and same unit as the rulebook, so race distance or reps apply.
 * independent: no valid conversion exists. The number is our editable starting point.
 */
export type Basis = 'race' | 'independent';
export type LoadKind = 'race' | 'self' | 'level' | 'none';

export interface StationOption {
  /** Written into saved workouts. Never reuse or rename a code. */
  code: string;
  station: StationNo;
  name: string;
  needs: readonly Gear[];
  unit: Unit;
  full: number;
  basis: Basis;
  load: LoadKind;
  perHand: boolean;
  /**
   * Results depend on the specific machine, band, pulley or floor, so a comparison needs it named
   * and equal. Cable stacks and bands are included: neither number nor tension travels between them.
   */
  machine: boolean;
  trains: string;
  changes: string;
  /** Planning assumption for the full format, in seconds. Not a target. */
  estimateS: number;
  /** Titles to look for in the athlete's live Hevy catalogue. Hints, not IDs. */
  hevyTitles: readonly string[];
  /** Hevy has no dedicated exercise for this, so mapping needs the athlete's explicit choice. */
  confirmMapping?: boolean;
}

type Spec = Omit<StationOption, 'station' | 'perHand' | 'machine'> & { perHand?: boolean; machine?: boolean };
const at = (station: StationNo, ...specs: Spec[]): StationOption[] =>
  specs.map((s) => ({ perHand: false, machine: false, ...s, station }));

const NOT_RACE = 'Trains a similar effort. Not equal to race weight.';
const SAME = 'Race standard.';

/** Order within a station is the order of preference. */
export const OPTIONS: readonly StationOption[] = [
  ...at(1,
    { code: 'ski', name: 'SkiErg', needs: ['skierg'], unit: 'm', full: 1000, basis: 'race', load: 'none', trains: 'Upper-body pulling under breathing stress.', changes: SAME, estimateS: 300, hevyTitles: ['Ski Machine', 'SkiErg', 'Ski Erg'] },
    { code: 'rw1', name: 'RowErg in place of SkiErg', needs: ['rowerg'], unit: 's', full: 300, basis: 'independent', load: 'none', trains: 'Sustained pulling and breathing.', changes: 'Legs do far more of the work.', estimateS: 300, hevyTitles: ['Rowing Machine', 'RowErg'] },
    { code: 'sap', name: 'Straight-Arm Cable Pulldown', needs: ['cable'], unit: 'reps', full: 80, basis: 'independent', load: 'self', machine: true, trains: 'The lat and trunk pattern of the ski stroke.', changes: 'Much lower breathing demand.', estimateS: 240, hevyTitles: ['Straight Arm Lat Pulldown (Cable)'] },
    { code: 'bkp', name: 'Air Bike in place of SkiErg', needs: ['airBike'], unit: 's', full: 300, basis: 'independent', load: 'none', trains: 'Arms and breathing together.', changes: 'No ski stroke, legs assist.', estimateS: 300, hevyTitles: ['Air Bike'] },
    { code: 'bpd', name: 'Banded Straight-Arm Pulldown', needs: ['bandAnchored'], unit: 'reps', full: 100, basis: 'independent', load: 'none', machine: true, trains: 'The pulling pattern of the ski stroke.', changes: 'Band tension is not a measurable load.', estimateS: 240, hevyTitles: ['Straight Arm Pulldown (Band)'] },
    { code: 'mtc', name: 'Mountain Climbers', needs: [], unit: 's', full: 240, basis: 'independent', load: 'none', trains: 'Trunk work under breathing stress.', changes: 'No pulling at all.', estimateS: 240, hevyTitles: ['Mountain Climber'] }),
  ...at(2,
    { code: 'spu', name: 'Sled Push', needs: ['sled', 'space'], unit: 'm', full: 50, basis: 'race', load: 'race', machine: true, trains: 'Leg drive under heavy load.', changes: 'Floor friction changes the feel. Compare only on the same surface.', estimateS: 180, hevyTitles: ['Sled Push'] },
    { code: 'tsp', name: 'Treadmill Sled Push', needs: ['sledTreadmill'], unit: 'm', full: 50, basis: 'independent', load: 'level', machine: true, trains: 'Leg drive and forward lean against resistance.', changes: NOT_RACE, estimateS: 150, hevyTitles: ['Sled Push'], confirmMapping: true },
    { code: 'lpr', name: 'Leg Press', needs: ['legPress'], unit: 'reps', full: 60, basis: 'independent', load: 'self', machine: true, trains: 'Heavy leg drive.', changes: `No forward lean or walking. ${NOT_RACE}`, estimateS: 180, hevyTitles: ['Leg Press (Machine)', 'Leg Press Horizontal (Machine)'] },
    { code: 'gsq', name: 'Goblet Squat', needs: ['kettlebells'], unit: 'reps', full: 60, basis: 'independent', load: 'self', trains: 'Leg strength endurance.', changes: `No horizontal push. ${NOT_RACE}`, estimateS: 180, hevyTitles: ['Goblet Squat'] },
    { code: 'dsq', name: 'Dumbbell Squat', needs: ['dumbbells'], unit: 'reps', full: 60, basis: 'independent', load: 'self', perHand: true, trains: 'Leg strength endurance.', changes: `No horizontal push. ${NOT_RACE}`, estimateS: 180, hevyTitles: ['Squat (Dumbbell)'] },
    { code: 'bsq', name: 'Bodyweight Squat', needs: [], unit: 'reps', full: 100, basis: 'independent', load: 'none', trains: 'Leg endurance before a run.', changes: 'No external load and no push.', estimateS: 180, hevyTitles: ['Squat (Bodyweight)'] }),
  ...at(3,
    { code: 'spl', name: 'Sled Pull', needs: ['sled', 'space'], unit: 'm', full: 50, basis: 'race', load: 'race', machine: true, trains: 'Standing pull with a braced trunk.', changes: 'Floor friction changes the feel. Compare only on the same surface.', estimateS: 270, hevyTitles: ['Sled Pull'] },
    { code: 'cbr', name: 'Seated Cable Row', needs: ['cable'], unit: 'reps', full: 60, basis: 'independent', load: 'self', machine: true, trains: 'Repeated horizontal pulling.', changes: `Seated, no walking back. ${NOT_RACE}`, estimateS: 210, hevyTitles: ['Seated Cable Row - V Grip (Cable)', 'Seated Row (Cable)'] },
    { code: 'dbr', name: 'Dumbbell Row', needs: ['dumbbells'], unit: 'reps', full: 80, basis: 'independent', load: 'self', perHand: true, trains: 'Pulling strength and grip.', changes: `One arm at a time. ${NOT_RACE}`, estimateS: 240, hevyTitles: ['Dumbbell Row', 'Bent Over Row (Dumbbell)'] },
    { code: 'kbr', name: 'Kettlebell Row', needs: ['kettlebells'], unit: 'reps', full: 80, basis: 'independent', load: 'self', perHand: true, trains: 'Pulling strength and grip.', changes: `One arm at a time. ${NOT_RACE}`, estimateS: 240, hevyTitles: ['Kettlebell Row'] },
    { code: 'bdr', name: 'Banded Row', needs: ['bandAnchored'], unit: 'reps', full: 100, basis: 'independent', load: 'none', machine: true, trains: 'The pulling pattern.', changes: 'Band tension is not a measurable load.', estimateS: 210, hevyTitles: ['Seated Row (Band)', 'Row (Band)'] }),
  ...at(4,
    { code: 'bbj', name: 'Burpee Broad Jumps', needs: ['space'], unit: 'm', full: 80, basis: 'race', load: 'none', trains: 'Full-body work with a high heart rate.', changes: SAME, estimateS: 300, hevyTitles: ['Burpee Broad Jumps', 'Burpee Broad Jump'] },
    { code: 'brp', name: 'Burpees on the Spot', needs: [], unit: 'reps', full: 48, basis: 'independent', load: 'none', trains: 'The same down-and-up effort.', changes: 'No broad jump, so no distance.', estimateS: 270, hevyTitles: ['Burpee'] }),
  ...at(5,
    { code: 'row', name: 'RowErg', needs: ['rowerg'], unit: 'm', full: 1000, basis: 'race', load: 'none', trains: 'Whole-body power endurance.', changes: SAME, estimateS: 300, hevyTitles: ['Rowing Machine', 'RowErg'] },
    { code: 'sk5', name: 'SkiErg in place of RowErg', needs: ['skierg'], unit: 's', full: 300, basis: 'independent', load: 'none', trains: 'Sustained pulling and breathing.', changes: 'Legs do far less of the work.', estimateS: 300, hevyTitles: ['Ski Machine', 'SkiErg', 'Ski Erg'] },
    { code: 'bk5', name: 'Air Bike in place of RowErg', needs: ['airBike'], unit: 's', full: 300, basis: 'independent', load: 'none', trains: 'Legs, arms and breathing together.', changes: 'No rowing stroke.', estimateS: 300, hevyTitles: ['Air Bike'] },
    { code: 'kbs', name: 'Kettlebell Swing', needs: ['kettlebells'], unit: 'reps', full: 80, basis: 'independent', load: 'self', trains: 'Hip drive and breathing.', changes: 'No pull and no seated leg drive.', estimateS: 210, hevyTitles: ['Kettlebell Swing'] },
    { code: 'sqt', name: 'Squat Thrusts', needs: [], unit: 's', full: 240, basis: 'independent', load: 'none', trains: 'Whole-body effort and breathing.', changes: 'No pulling at all.', estimateS: 240, hevyTitles: ['Squat Thrust'] }),
  ...at(6,
    { code: 'fck', name: 'Kettlebell Farmers Carry', needs: ['kettlebells', 'space'], unit: 'm', full: 200, basis: 'race', load: 'race', perHand: true, trains: 'Grip and posture while moving.', changes: SAME, estimateS: 120, hevyTitles: ['Farmers Walk'] },
    { code: 'fcd', name: 'Dumbbell Farmers Carry', needs: ['dumbbells', 'space'], unit: 'm', full: 200, basis: 'independent', load: 'self', perHand: true, trains: 'Grip and posture while moving.', changes: 'The handle and balance differ from a kettlebell.', estimateS: 120, hevyTitles: ['Farmers Walk'] },
    { code: 'fhk', name: 'Kettlebell Farmers Hold', needs: ['kettlebells'], unit: 's', full: 120, basis: 'independent', load: 'self', perHand: true, trains: 'Grip endurance and posture.', changes: 'No walking, so no distance.', estimateS: 120, hevyTitles: ['Farmers Hold'] },
    { code: 'fhd', name: 'Dumbbell Farmers Hold', needs: ['dumbbells'], unit: 's', full: 120, basis: 'independent', load: 'self', perHand: true, trains: 'Grip endurance and posture.', changes: 'No walking, so no distance.', estimateS: 120, hevyTitles: ['Farmers Hold'] }),
  ...at(7,
    { code: 'sbl', name: 'Sandbag Lunges', needs: ['sandbag', 'space'], unit: 'm', full: 100, basis: 'race', load: 'race', trains: 'Single-leg endurance with a loaded back.', changes: SAME, estimateS: 270, hevyTitles: ['Sandbag Lunge', 'Walking Lunge (Sandbag)'] },
    { code: 'sbr', name: 'Sandbag Reverse Lunges on the Spot', needs: ['sandbag'], unit: 'reps', full: 80, basis: 'independent', load: 'race', trains: 'Single-leg endurance with a loaded back.', changes: 'No travel, so no distance.', estimateS: 240, hevyTitles: ['Reverse Lunge (Sandbag)'] },
    { code: 'dwl', name: 'Dumbbell Walking Lunges', needs: ['dumbbells', 'space'], unit: 'm', full: 100, basis: 'independent', load: 'self', perHand: true, trains: 'Single-leg endurance.', changes: 'Load hangs from the hands, not the shoulders.', estimateS: 270, hevyTitles: ['Walking Lunge (Dumbbell)', 'Lunge (Dumbbell)'] },
    { code: 'kwl', name: 'Kettlebell Walking Lunges', needs: ['kettlebells', 'space'], unit: 'm', full: 100, basis: 'independent', load: 'self', perHand: true, trains: 'Single-leg endurance.', changes: 'Load hangs from the hands, not the shoulders.', estimateS: 270, hevyTitles: ['Walking Lunge (Kettlebell)'] },
    { code: 'drl', name: 'Dumbbell Reverse Lunges on the Spot', needs: ['dumbbells'], unit: 'reps', full: 80, basis: 'independent', load: 'self', perHand: true, trains: 'Single-leg endurance.', changes: 'No travel, and load in the hands.', estimateS: 240, hevyTitles: ['Reverse Lunge (Dumbbell)'] },
    { code: 'bwl', name: 'Bodyweight Walking Lunges', needs: ['space'], unit: 'm', full: 100, basis: 'independent', load: 'none', trains: 'Single-leg endurance.', changes: 'No external load.', estimateS: 240, hevyTitles: ['Walking Lunge'] },
    { code: 'brl', name: 'Bodyweight Reverse Lunges on the Spot', needs: [], unit: 'reps', full: 100, basis: 'independent', load: 'none', trains: 'Single-leg endurance.', changes: 'No external load and no travel.', estimateS: 240, hevyTitles: ['Reverse Lunge'] }),
  ...at(8,
    { code: 'wbl', name: 'Wall Balls', needs: ['wallball'], unit: 'reps', full: 100, basis: 'race', load: 'race', trains: 'Squat and throw on tired legs.', changes: SAME, estimateS: 360, hevyTitles: ['Wall Ball'] },
    { code: 'dth', name: 'Dumbbell Thruster', needs: ['dumbbells'], unit: 'reps', full: 80, basis: 'independent', load: 'self', perHand: true, trains: 'Squat into overhead press.', changes: 'No throw and no target.', estimateS: 300, hevyTitles: ['Thruster (Dumbbell)'] },
    { code: 'kth', name: 'Kettlebell Thruster', needs: ['kettlebells'], unit: 'reps', full: 80, basis: 'independent', load: 'self', perHand: true, trains: 'Squat into overhead press.', changes: 'No throw and no target.', estimateS: 300, hevyTitles: ['Thruster (Kettlebell)'] },
    { code: 'sq8', name: 'Bodyweight Squat Finish', needs: [], unit: 'reps', full: 100, basis: 'independent', load: 'none', trains: 'Squat endurance on tired legs.', changes: 'No throw and no load.', estimateS: 200, hevyTitles: ['Squat (Bodyweight)'] }),
];

const BY_CODE = new Map(OPTIONS.map((o) => [o.code, o]));
export const optionByCode = (code: string) => BY_CODE.get(code) ?? null;
export const canUse = (o: StationOption, gear: ReadonlySet<Gear>) => o.needs.every((g) => gear.has(g));
export const optionsFor = (station: StationNo, gear: ReadonlySet<Gear>) =>
  OPTIONS.filter((o) => o.station === station && canUse(o, gear));
