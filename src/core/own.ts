// Exercises that Hevy does not have, or that it shows in a unit nobody can read on the floor. Roxcost
// adds them to the athlete's own list, once, and every routine after that uses the same ones.
// The fields and their values are those of POST /v1/exercise_templates in the public API.
import type { Template } from './hevy.ts';
import { optionByCode, type StationOption } from './stations.ts';

export interface OwnExercise { title: string; exercise_type: string; equipment_category: string; muscle_group: string; other_muscles: string[] }
type Spec = [type: string, equipment: string, muscle: string, others?: string[], title?: string];
/** By code of our exercise. Never change a title or a type: it is how the one already created is found. */
const SPECS: Record<string, Spec> = {
  tsp: ['short_distance_weight', 'machine', 'quadriceps', ['glutes', 'calves']],
  // Hevy has it in kilometres: 80 m reads "0.08". This one reads "80", in metres.
  bbj: ['short_distance_weight', 'none', 'full_body', [], 'Burpee Broad Jumps (metres)'],
  bpd: ['reps_only', 'resistance_band', 'lats'], mtc: ['duration', 'none', 'abdominals'],
  kbr: ['weight_reps', 'kettlebell', 'upper_back', ['lats', 'biceps']], bdr: ['reps_only', 'resistance_band', 'upper_back', ['lats', 'biceps']],
  sqt: ['duration', 'none', 'full_body'],
  fhk: ['weight_duration', 'kettlebell', 'forearms', ['traps']], fhd: ['weight_duration', 'dumbbell', 'forearms', ['traps']],
  sbr: ['weight_reps', 'other', 'quadriceps', ['glutes', 'hamstrings']],
  kwl: ['short_distance_weight', 'kettlebell', 'quadriceps', ['glutes', 'hamstrings']], bwl: ['short_distance_weight', 'none', 'quadriceps', ['glutes', 'hamstrings']],
  dth: ['weight_reps', 'dumbbell', 'full_body'],
};
export const OWN_CODES = Object.keys(SPECS);
export function ownExercise(code: string): OwnExercise | null {
  const s = Object.hasOwn(SPECS, code) ? SPECS[code]! : null;
  return s && { title: s[4] ?? optionByCode(code)!.name, exercise_type: s[0], equipment_category: s[1], muscle_group: s[2], other_muscles: s[3] ?? [] };
}
/** The one that is already in the athlete's list: their own, with this name and this type. */
/** Repetitions without a load have two types, and an athlete who creates it by hand may choose either. */
const BODY = ['reps_only', 'bodyweight_reps'];
export const findOwn = (x: OwnExercise, list: readonly Template[]): Template | null => list.find((t) => t.isCustom && (t.type === x.exercise_type || (BODY.includes(t.type) && BODY.includes(x.exercise_type))) && t.title.trim().toLowerCase() === x.title.toLowerCase()) ?? null;

/** The same name, but it cannot be used: another type, which Hevy does not let change, or not marked as the athlete's own. A copy would only confuse. */
export const wrongType = (x: OwnExercise, list: readonly Template[]): Template | null => (findOwn(x, list) ? null : list.find((t) => (t.isCustom || t.type === x.exercise_type) && t.title.trim().toLowerCase() === x.title.toLowerCase()) ?? null);

/** The names of the types in the Hevy app, from its help pages. For whoever creates the exercise by hand. */
export const TYPE_NAME: Record<string, string> = { short_distance_weight: 'Weight & Distance', weight_reps: 'Weight & Reps', reps_only: 'Bodyweight Reps', duration: 'Duration', weight_duration: 'Duration & Weight' };

/** Machines that count metres in the hundreds, as a run does. Hevy shows them in kilometres, with their time. */
const ERGS = ['ski', 'row'];
/** What Hevy will show can be read: metres for a short distance, and never 0.08 km. */
export const readsWell = (o: StationOption, t: Template) => o.unit !== 'm' || t.type === (ERGS.includes(o.code) ? 'distance_duration' : 'short_distance_weight');

/** Stands for an exercise that is going to be created. The server refuses this id, so it can never be sent. */
const NEW = 'new:';
export const toBeMade = (code: string, x: OwnExercise): Template => ({ id: NEW + code, title: x.title, type: x.exercise_type });
export const madeFrom = (t: Template | null | undefined): string | null => (t?.id.startsWith(NEW) ? t.id.slice(NEW.length) : null);
