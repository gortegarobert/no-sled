// Titles and types of the real Hevy exercise list, as the connection check read them on 2 January 2027
// (451 exercises). Only the ones that matter for the 31 exercises of Roxcost, exact matches and near
// names. The ids are made up: a real id never goes in the repository. A type marked with * was not in
// that report. It is the one that Hevy uses for exercises of that kind, and no test depends on it.
import type { Template } from '../src/core/hevy.ts';

const LIST: [type: string, titles: string][] = [
  ['distance_duration', 'Running|Ski Erg|Rowing Machine|Burpee Broad Jumps|Walking'],
  ['short_distance_weight', 'Sled Push|Sled Pull|Farmers Walk|Walking Lunge (Sandbag)|Walking Lunge (Dumbbell)'],
  ['reps_only', 'Squat (Bodyweight)|Burpee|Reverse Lunge'],
  ['duration', 'Air Bike'],
  ['weight_reps', 'Straight Arm Lat Pulldown (Cable)|Leg Press (Machine)|Goblet Squat|Squat (Dumbbell)|Seated Cable Row - V Grip (Cable)|Dumbbell Row|Kettlebell Swing|Reverse Lunge (Dumbbell)|Wall Ball|Thruster (Kettlebell)'],
  // *
  ['weight_reps', 'Rope Straight Arm Pulldown|Lat Pulldown (Band)|Gorilla Row (Kettlebell)|Squat Row|T Bar Row|Bent Over Row (Band)|Seated Row (Machine)|Seated Cable Row - Bar Grip|Reverse Lunge (Barbell)|Dumbbell Snatch|Dumbbell Step Up'],
  ['duration', 'L-Sit Hold|Handstand Hold|Front Lever Hold'],
];
export const REAL: Template[] = LIST.flatMap(([type, titles]) => titles.split('|').map((title) => ({ id: `INVENTED-${title.replace(/\W+/g, '-')}`, title, type })));
