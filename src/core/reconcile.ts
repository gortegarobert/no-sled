// After a lost answer: is this item in Hevy the one we tried to save?
import { ID_PATTERN, decodeMarker, markerIds } from './marker.ts';
import { nativeText, type RoutinePayload, type SavedExercise, type SavedWorkout, type Unreadable, type WorkoutPayload } from './hevy.ts';

export interface SavedRoutine { id: string; title: string; created_at: string; exercises: SavedExercise[]; unreadable?: Unreadable[] }
/**
 * same: it is ours.
 * maybe: what can be read looks like ours, so nothing may be written. The athlete can decide.
 * unclear: what would tell it apart cannot be read, so nothing may be written either.
 * null: it is something else. That is a claim too, and it needs something that was read.
 */
export type Evidence = 'same' | 'maybe' | 'unclear' | null;

type Row = SavedWorkout | SavedRoutine;
const hides = (x: Row, ...fields: Unreadable[]) => !!x.unreadable?.some((f) => fields.includes(f));
/** Without these nobody can say "it is this one", the athlete included. */
export const isVague = (x: Row) => hides(x, 'title', 'start_time', 'created_at', 'exercises');

const SECOND = 1000, DAY = 86_400_000;
const sameWork = (a: readonly SavedExercise[], b: readonly SavedExercise[]) => a.length > 0 && nativeText(a) === nativeText(b);

/**
 * Same start and same work, without our id. Two blocks can have both and differ only in times that
 * Hevy has no field for, so the rest has to agree too. A whole marker of another id has all the times:
 * it is the same record saved from another tab, or it is another block. Without one there is only the
 * length, and if that is not the same either, nobody can tell.
 */
function twin(sent: WorkoutPayload, w: SavedWorkout): Evidence {
  const theirs = decodeMarker(w.description), ours = decodeMarker(sent.workout.description);
  if (theirs.ok && ours.ok) return JSON.stringify({ ...theirs.record, id: '' }) === JSON.stringify({ ...ours.record, id: '' }) ? 'same' : null;
  if (markerIds(w.description).length) return 'maybe';
  return Math.abs(Date.parse(w.end_time) - Date.parse(sent.workout.end_time)) <= SECOND ? 'same' : 'maybe';
}

export function workoutEvidence(id: string, sent: WorkoutPayload, w: SavedWorkout): Evidence {
  const ids = markerIds(w.description);
  // The id is enough, even if the rest of the marker was cut or the workout was edited later.
  if (ids.includes(id)) return 'same';
  const apart = Math.abs(Date.parse(w.start_time) - Date.parse(sent.workout.start_time));
  const work = sameWork(sent.workout.exercises, w.exercises), ours = work || w.title.startsWith('No Sled');
  if (Number.isNaN(apart)) return ours ? 'maybe' : 'unclear';
  if (apart <= SECOND && work) return twin(sent, w);
  // It carries the code of another session.
  if (ids.length) return null;
  if (apart <= SECOND) return 'maybe';
  // The marker is gone and the start was moved, but it still looks like ours.
  if (apart <= DAY && ours) return 'maybe';
  const hidden = hides(w, 'title', 'exercises');
  if (apart <= DAY && hidden) return 'unclear';
  // The marker may be in the description that we could not read, and nothing else says that it is not.
  return hides(w, 'description') && (ours || hidden || !w.exercises.length) ? 'unclear' : null;
}

/** Every code in a title, each one whole: a longer one is not cut to make it fit. */
const codesIn = (title: string) => [...title.matchAll(/#([\p{L}\p{N}\p{M}]+(?:[-_]+[\p{L}\p{N}\p{M}]+)*)/gu)].map((m) => m[1]!);
/** The whole ids in our own notes of a routine. Nothing else in a note is read as a code. */
const notedIn = (r: SavedRoutine) => r.exercises.flatMap((e) => [...(e.notes ?? '').matchAll(/Roxcost code #([a-z0-9]{10})(?![\p{L}\p{N}\p{M}_-])/gu)].map((m) => m[1]!));
/** Our id cut short, or inside something longer. Close, and no proof. */
export const nearCode = (id: string, title: string) => title.toLowerCase().includes(id) || codesIn(title).some((c) => id.startsWith(c));
/**
 * Hevy does not return the notes of a routine, where a marker would fit. The id is in the note of an
 * exercise, and in the title of the ones saved before that. Only the whole id proves that it is ours,
 * wherever it is in the title. The start of it, the same exercises or a good date are a doubt, and the
 * athlete decides. Other codes prove nothing, except a whole id in our note, or a code with the form of
 * one in one of our titles: that is another routine. `sentAt` is in milliseconds.
 */
export function routineEvidence(id: string, sent: RoutinePayload, sentAt: number, r: SavedRoutine): Evidence {
  const codes = codesIn(r.title), noted = notedIn(r), titled = r.title.startsWith('No Sled');
  if (codes.includes(id) || noted.includes(id)) return 'same';
  if (nearCode(id, r.title)) return 'maybe';
  if (titled && codes.some((c) => ID_PATTERN.test(c))) return null;
  if (noted.length) return null;
  const created = Date.parse(r.created_at);
  // A minute of margin for clocks that disagree.
  if (created < sentAt - 60 * SECOND) return null;
  // The title is where the id is. Without it, a routine created since then could be ours.
  if (hides(r, 'title')) return 'unclear';
  const ours = new Set(sent.routine.exercises.map((e) => e.exercise_template_id));
  // A routine without exercises is not one with other exercises.
  if (titled || !r.exercises.length || r.exercises.some((e) => ours.has(e.exercise_template_id))) return 'maybe';
  return Number.isNaN(created) || hides(r, 'exercises') ? 'unclear' : null;
}
