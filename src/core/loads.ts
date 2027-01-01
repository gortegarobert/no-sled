// Starting load from the athlete's own Hevy history. An editable product heuristic.
export interface HistorySet {
  workout_id: string; workout_start_time: string; exercise_template_id: string;
  weight_kg: number | null; reps: number | null; set_type: string;
}
export interface LoadSuggestion { kg: number; from: { kg: number; reps: number; date: string }; rule: 'same_load' | 'sixty_percent' }

export const HISTORY_WEEKS = 8;
const STEP = 2.5;

export function suggestLoad(history: readonly HistorySet[], templateId: string, now: Date): LoadSuggestion | null {
  const since = now.getTime() - HISTORY_WEEKS * 7 * 86_400_000;
  const sets = history
    .map((s) => ({ ...s, at: Date.parse(s.workout_start_time) }))
    .filter((s) => s.exercise_template_id === templateId && s.set_type === 'normal'
      && Number.isFinite(s.at) && s.at >= since && s.at <= now.getTime()
      && typeof s.weight_kg === 'number' && Number.isFinite(s.weight_kg) && s.weight_kg > 0
      && Number.isInteger(s.reps) && s.reps! > 0)
    // Newest first. Within one workout the lighter set wins, which is the cautious reading.
    .sort((a, b) => b.at - a.at || a.weight_kg! - b.weight_kg!);
  const long = sets.find((s) => s.reps! >= 12);
  const mid = sets.find((s) => s.reps! >= 6 && s.reps! <= 11);
  const ref = long ?? mid;
  if (!ref) return null;
  const kg = long ? ref.weight_kg! : Math.floor((ref.weight_kg! * 0.6) / STEP + 1e-9) * STEP;
  if (kg <= 0) return null;
  return { kg, from: { kg: ref.weight_kg!, reps: ref.reps!, date: ref.workout_start_time }, rule: long ? 'same_load' : 'sixty_percent' };
}
