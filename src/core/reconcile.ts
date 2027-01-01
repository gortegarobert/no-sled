// After a lost answer: is this item in Hevy the one we tried to save?
import { markerIds } from './marker.ts';
import { nativeText, type RoutinePayload, type SavedExercise, type SavedWorkout, type WorkoutPayload } from './hevy.ts';

export interface SavedRoutine { id: string; title: string; created_at: string; exercises: SavedExercise[] }
/**
 * same: it is ours. maybe: it could be, so nothing may be written. null: it is something else.
 * Anything that cannot be read is a maybe.
 */
export type Evidence = 'same' | 'maybe' | null;

const SECOND = 1000, DAY = 86_400_000;
const sameWork = (a: readonly SavedExercise[], b: readonly SavedExercise[]) => a.length > 0 && nativeText(a) === nativeText(b);

export function workoutEvidence(id: string, sent: WorkoutPayload, w: SavedWorkout): Evidence {
  const ids = markerIds(w.description);
  // The id is enough, even if the rest of the marker was cut or the workout was edited later.
  if (ids.includes(id)) return 'same';
  const apart = Math.abs(Date.parse(w.start_time) - Date.parse(sent.workout.start_time));
  if (Number.isNaN(apart)) return 'maybe';
  if (apart <= SECOND && sameWork(sent.workout.exercises, w.exercises)) return 'same';
  // It carries the code of another session.
  if (ids.length) return null;
  if (apart <= SECOND) return 'maybe';
  // The marker is gone and the start was moved, but it still looks like ours.
  return apart <= DAY && (w.title.startsWith('No Sled') || sameWork(sent.workout.exercises, w.exercises)) ? 'maybe' : null;
}

const CODE = /#([a-z0-9]+)/;
/**
 * Routines have no description to hold a marker, only the id in the title. Only the whole id proves
 * that it is ours. The start of it, the same exercises or a good date are a doubt, and the athlete
 * decides. `sentAt` is in milliseconds.
 */
export function routineEvidence(id: string, sent: RoutinePayload, sentAt: number, r: SavedRoutine): Evidence {
  const code = CODE.exec(r.title)?.[1];
  if (code === id) return 'same';
  if (code && id.startsWith(code)) return 'maybe';
  if (code && r.title.startsWith('No Sled')) return null;
  const created = Date.parse(r.created_at);
  // A minute of margin for clocks that disagree.
  if (created < sentAt - 60 * SECOND) return null;
  const ours = new Set(sent.routine.exercises.map((e) => e.exercise_template_id));
  return r.title.startsWith('No Sled') || r.exercises.some((e) => ours.has(e.exercise_template_id)) ? 'maybe' : null;
}
