import { DIVISION_LABEL, FORMAT_LABEL, STATIONS, STATION_NAME, isPracticeFormat, runDistanceM, type Format, type StationNo, type Unit } from './rules.ts';
import { optionByCode, type StationOption } from './stations.ts';
import type { Plan } from './plan.ts';
import { SEGMENTS, activeS, elapsedS, isPartial, roxzoneS, type Performed, type SessionRecord } from './segments.ts';
import { checksum, decodeMarker, encodeMarker } from './marker.ts';

export interface Template { id: string; title: string; type: string; equipment?: string | null; isCustom?: boolean }
export interface Mapping { run: Template | null; stations: Partial<Record<StationNo, Template | null>> }

// ---------------------------------------------------------------- catalogue matching
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Which Hevy exercise types can store each unit. Types come from the public API schema. */
const HOLDS: Record<Unit, readonly string[]> = {
  m: ['distance_duration', 'short_distance_weight'],
  reps: ['weight_reps', 'reps_only', 'bodyweight_reps'],
  s: ['duration', 'weight_duration', 'distance_duration'],
};
export const canHold = (t: Template, unit: Unit) => HOLDS[unit].includes(t.type);
export const RUN_TITLES = ['Running', 'Treadmill'] as const;

export interface Match { exact: Template | null; suggestions: Template[]; mustConfirm: boolean }
/**
 * Looks for titles in the athlete's own live catalogue. Only an exact title that can store
 * the unit is preselected. Everything else is a suggestion the athlete has to pick.
 */
export function matchTemplate(titles: readonly string[], unit: Unit, catalogue: readonly Template[], mustConfirm = false): Match {
  const usable = catalogue.filter((t) => canHold(t, unit));
  const exact = titles.map((w) => usable.find((t) => !t.isCustom && norm(t.title) === norm(w))).find(Boolean) ?? null;
  const words = new Set(titles.flatMap((t) => norm(t).split(' ')).filter((w) => w.length > 2));
  const suggestions = usable
    .map((t) => ({ t, score: norm(t.title).split(' ').filter((w) => words.has(w)).length }))
    .filter((x) => x.score > 0 && x.t !== exact)
    .sort((a, b) => b.score - a.score || a.t.title.length - b.t.title.length)
    .slice(0, 6).map((x) => x.t);
  return mustConfirm && exact
    ? { exact: null, suggestions: [exact, ...suggestions].slice(0, 6), mustConfirm }
    : { exact, suggestions, mustConfirm };
}
export const matchOption = (o: StationOption, catalogue: readonly Template[]) =>
  matchTemplate(o.hevyTitles, o.unit, catalogue, o.confirmMapping ?? false);

// ---------------------------------------------------------------- payloads
export interface HevySet {
  type: 'normal'; weight_kg: number | null; reps: number | null; distance_meters: number | null;
  duration_seconds: number | null; custom_metric: null; rpe?: number | null;
}
export interface WorkoutPayload {
  workout: {
    title: string; description: string; start_time: string; end_time: string; is_private: true;
    exercises: { exercise_template_id: string; superset_id: null; sets: HevySet[] }[];
  };
}
export interface RoutinePayload {
  routine: {
    title: string; folder_id: null; notes: string;
    exercises: { exercise_template_id: string; superset_id: null; rest_seconds: number; sets: HevySet[] }[];
  };
}

/** Hevy stores whole metres. 12.5 m is written as 12 and the exact value stays in the description. */
const wholeMetres = (m: number) => Math.floor(m);
/** Repetitions and seconds are integers in Hevy. They are never rounded: a decimal is a mistake. */
const whole = (n: number | null, name: string) => {
  if (n !== null && !Number.isInteger(n)) throw new TypeError(`${name} must be a whole number`);
  return n;
};
function setFor(t: Template, p: { unit: Unit; value: number; loadKg: number | null }, seconds: number | null): HevySet {
  const weight = ['weight_reps', 'weight_duration', 'short_distance_weight', 'bodyweight_reps'].includes(t.type);
  const time = ['duration', 'weight_duration', 'distance_duration'].includes(t.type);
  return {
    type: 'normal',
    weight_kg: weight ? p.loadKg : null,
    reps: p.unit === 'reps' ? whole(p.value, 'Repetitions') : null,
    distance_meters: p.unit === 'm' ? wholeMetres(p.value) : null,
    duration_seconds: time ? whole(seconds ?? (p.unit === 's' ? p.value : null), 'Seconds') : null,
    custom_metric: null,
  };
}

export const clock = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = String(Math.round(s % 60)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};
const amount = (unit: Unit, value: number) => (unit === 'm' ? `${value} m` : unit === 'reps' ? `${value} reps` : clock(value));
const perHandText = (o: StationOption) => (o.perHand ? ' per hand' : '');

export function performedText(p: Performed): string {
  const o = optionByCode(p.code)!;
  return [`${o.name}: ${amount(p.unit, p.value)}`, p.loadKg === null ? '' : `${p.loadKg} kg${perHandText(o)}`,
    p.level === null ? '' : `machine level ${p.level}`, p.machine === null ? '' : `machine ${p.machine}`,
    p.rpe === null ? '' : `RPE ${p.rpe}`].filter(Boolean).join(', ');
}

export function buildDescription(r: SessionRecord, mapping: Mapping, native: string): string {
  const stationS = (n: number) => r.splits[SEGMENTS.find((s) => s.kind === 'station' && s.n === n)!.index] ?? null;
  const lines = [
    `No Sled · ${FORMAT_LABEL[r.format]}${isPracticeFormat(r.format) ? ' practice' : ''} simulation · ${DIVISION_LABEL[r.division]}${isPartial(r) ? ' · partial' : ''}`,
    `Active ${clock(activeS(r))} · Elapsed ${clock(elapsedS(r))} · Roxzone ${clock(roxzoneS(r))}`,
    'Training result with my own equipment. Not an official race time.', '',
  ];
  for (const n of STATIONS) {
    const p = r.stations[n - 1], s = stationS(n);
    if (!p || s === null) continue;
    const o = optionByCode(p.code)!;
    const t = mapping.stations[n];
    const notes = [
      o.basis === 'race' ? '' : `in place of ${STATION_NAME[n]}`,
      otherName(o, t) ? `logged under "${t!.title}"` : '',
      t ? '' : 'not in the exercise list',
    ].filter(Boolean);
    lines.push(`${n}. ${performedText(p)} in ${clock(s)}${notes.length ? ` (${notes.join('; ')})` : ''}`);
  }
  if (r.edited.length) lines.push('', `${r.edited.length} split${r.edited.length > 1 ? 's' : ''} corrected by hand.`);
  return [...lines, '', encodeMarker(r, native)].join('\n');
}

export const workoutTitle = (r: SessionRecord) => `No Sled ${FORMAT_LABEL[r.format]} Simulation`;

/** An exercise with another name is never passed off as the one of the plan. */
export const otherName = (o: StationOption, t: Template | null | undefined) => !!t && norm(t.title) !== norm(o.name);

/** Only completed segments become exercises. Planned work is never written as done. */
export function buildWorkout(r: SessionRecord, mapping: Mapping): WorkoutPayload {
  const exercises: WorkoutPayload['workout']['exercises'] = [];
  for (const s of SEGMENTS) {
    const seconds = r.splits[s.index];
    if (seconds == null || s.kind === 'in' || s.kind === 'out') continue;
    if (s.kind === 'run') {
      if (!mapping.run) continue;
      if (mapping.run.type !== 'distance_duration') throw new TypeError('The running exercise must store distance and time');
      exercises.push({ exercise_template_id: mapping.run.id, superset_id: null, sets: [{ ...setFor(mapping.run, { unit: 'm', value: runDistanceM(r.format), loadKg: null }, seconds), rpe: null }] });
    } else {
      const p = r.stations[s.n - 1], t = mapping.stations[s.n];
      if (!p || !t) continue;
      if (!canHold(t, p.unit)) throw new TypeError(`"${t.title}" cannot store ${p.unit} for station ${s.n}`);
      exercises.push({ exercise_template_id: t.id, superset_id: null, sets: [{ ...setFor(t, p, seconds), rpe: p.rpe }] });
    }
  }
  if (!exercises.length) throw new TypeError('Nothing in this session matches a Hevy exercise yet');
  const iso = (s: number) => new Date(s * 1000).toISOString().replace('.000Z', 'Z');
  return {
    workout: {
      title: workoutTitle(r), description: buildDescription(r, mapping, nativeCheck(exercises)),
      start_time: iso(r.startedAt), end_time: iso(r.startedAt + elapsedS(r)), is_private: true, exercises,
    },
  };
}

/**
 * Hevy does not return routine notes, so the code in the title is what makes a routine findable
 * later. It is the whole id: with only four characters, two routines could carry the same one.
 */
export const routineTitle = (plan: Plan, id: string) => `No Sled ${FORMAT_LABEL[plan.input.format]} #${id}`;

/**
 * The content of a save as one text, for its fingerprint in the register. It is built with an id of
 * zeros, so the same workout is recognised under another id.
 *
 * The titles are not content. They are written here as commit 5d07e2f wrote them, whatever they look
 * like today, because rows with that fingerprint are on record and any other text would turn those
 * saves into a conflict. Do not change this: test/reaudit2.test.ts holds fingerprints of that version.
 */
/** Added to the notes of routines after that commit. Names have no brackets (see template() in app.ts). */
const LOGGED = / \[logged under [^\]\n]*\]/g;
const TITLED: Record<Format, string> = { F: 'Full', H: 'Half', Q: 'Quarter' };
export const contentText = (p: WorkoutPayload | RoutinePayload, format: Format): string => 'workout' in p
  ? `workout:${JSON.stringify({ workout: { ...p.workout, title: `No Sled ${TITLED[format]} Simulation` } })}`
  : `routine:${JSON.stringify({ routine: { ...p.routine, notes: p.routine.notes.replace(LOGGED, ''), title: `No Sled ${TITLED[format]} #0000` } })}`;

export function buildRoutine(plan: Plan, mapping: Mapping, id: string, loads: Partial<Record<StationNo, number | null>> = {}): RoutinePayload {
  const exercises: RoutinePayload['routine']['exercises'] = [];
  const notes = ['Created by No Sled. Targets are editable starting points.', ''];
  for (const s of plan.stations) {
    if (mapping.run) exercises.push({ exercise_template_id: mapping.run.id, superset_id: null, rest_seconds: 0, sets: [setFor(mapping.run, { unit: 'm', value: plan.runM, loadKg: null }, null)] });
    if (!s.option || !s.target) { notes.push(`${s.station}. ${STATION_NAME[s.station]}: no option with this gear`); continue; }
    const t = mapping.stations[s.station];
    const loadKg = s.option.load === 'level' || s.option.load === 'none' ? null : loads[s.station] ?? s.loadKg;
    notes.push(`${s.station}. ${s.option.name}: ${amount(s.target.unit, s.target.value)}${s.target.basis === 'independent' ? ' (own target, not a conversion)' : ''}${t ? '' : ' (not in the exercise list)'}${otherName(s.option, t) ? ` [logged under ${t!.title}]` : ''}`);
    if (!t) continue;
    if (!canHold(t, s.target.unit)) throw new TypeError(`"${t.title}" cannot store ${s.target.unit} for station ${s.station}`);
    exercises.push({ exercise_template_id: t.id, superset_id: null, rest_seconds: 0, sets: [setFor(t, { ...s.target, loadKg }, null)] });
  }
  if (!exercises.length) throw new TypeError('Nothing in this plan matches a Hevy exercise yet');
  return { routine: { title: routineTitle(plan, id), folder_id: null, notes: notes.join('\n'), exercises } };
}

// ---------------------------------------------------------------- reading back
export interface SavedSet {
  type?: string | null; distance_meters: number | null; duration_seconds: number | null; reps: number | null;
  weight_kg: number | null; rpe?: number | null;
}
export interface SavedExercise { exercise_template_id: string; title?: string; sets: SavedSet[] }
/** What Hevy sent without a value that can be read. Absent if everything could be. */
export type Unreadable = 'title' | 'description' | 'start_time' | 'created_at' | 'exercises';
export interface SavedWorkout {
  id: string; title: string; description: string | null; start_time: string; end_time: string;
  exercises: SavedExercise[]; unreadable?: Unreadable[];
}

const SPORT_FIELDS = ['type', 'weight_kg', 'reps', 'distance_meters', 'duration_seconds', 'rpe'] as const;
/**
 * One set as text, in a fixed order. For the history, weights count to 10 g: our loads are tenths of
 * a kilo, so less than 5 g is a unit conversion or a float, never another plate. `perKg` is finer
 * when the question is whether Hevy changed anything at all.
 */
const setText = (s: SavedSet, perKg = 100) => SPORT_FIELDS.map((k) => {
  const v = k === 'type' ? s.type ?? 'normal' : s[k] ?? null;
  return v === null ? '-' : typeof v === 'number' ? String(Math.round(v * perKg) / perKg) : v;
}).join(',');
/** Everything that describes the work: which exercises, in which order, and every set. Titles and notes are left out. */
export const nativeText = (exercises: readonly SavedExercise[]) =>
  exercises.map((e) => `${e.exercise_template_id}:${e.sets.map((s) => setText(s)).join('/')}`).join(';');
/** Goes into the marker when saving. If it differs when reading, the workout was edited. */
export const nativeCheck = (exercises: readonly SavedExercise[]) => checksum(nativeText(exercises));

export type ReadBack =
  | { ok: true; record: SessionRecord }
  | { ok: false; why: 'missing' | 'unsupported_version' | 'ambiguous' | 'damaged' | 'contradicted' }
  /** An NS1 marker: readable, but nothing proves that the exercises are still the original ones. */
  | { ok: false; why: 'unproven'; record: SessionRecord };

/** An invalid date gives NaN, which is never close to anything. */
const near = (a: number, b: number) => Math.abs(a - b) <= 1;
/**
 * Which times differ by more than a second. A second is what Hevy could add or drop if it stored the
 * instants in another way. The length is checked too: a start one second earlier and an end one
 * second later are each within the margin, and together they are two seconds more of work.
 */
function timesChanged(w: SavedWorkout, startS: number, endS: number): ('start_time' | 'end_time' | 'duration')[] {
  const start = Date.parse(w.start_time) / 1000, end = Date.parse(w.end_time) / 1000;
  const moved = [...(near(start, startS) ? [] : ['start_time' as const]), ...(near(end, endS) ? [] : ['end_time' as const])];
  return moved.length || near(end - start, endS - startS) ? moved : ['duration'];
}

/**
 * A marker counts only while the workout around it still says the same: same start, same length
 * and exactly the same exercises and sets. If the athlete edits the work in Hevy, the native data
 * wins and the session is left out of every comparison. A new title or a note changes nothing.
 */
export function readWorkout(w: SavedWorkout): ReadBack {
  const m = decodeMarker(w.description);
  if (!m.ok) return m;
  const r = m.record;
  if (timesChanged(w, r.startedAt, r.startedAt + elapsedS(r)).length) return { ok: false, why: 'contradicted' };
  if (m.native === null) return { ok: false, why: 'unproven', record: r };
  return nativeCheck(w.exercises) === m.native ? { ok: true, record: r } : { ok: false, why: 'contradicted' };
}

/** Confirms that what Hevy returned is what was sent, with weights to the gram. Empty means identical. */
export function verifySaved(sent: WorkoutPayload, got: SavedWorkout): string[] {
  const problems: string[] = [];
  const a = decodeMarker(sent.workout.description), b = readWorkout(got);
  if (got.description !== sent.workout.description) problems.push('description_changed');
  if (!a.ok || !b.ok || JSON.stringify(a.record) !== JSON.stringify(b.record)) problems.push('marker_not_recovered');
  problems.push(...timesChanged(got, Date.parse(sent.workout.start_time) / 1000, Date.parse(sent.workout.end_time) / 1000));
  if (got.exercises.length !== sent.workout.exercises.length) problems.push('exercise_count');
  sent.workout.exercises.forEach((e, i) => {
    const g = got.exercises[i];
    if (!g) return;
    if (g.exercise_template_id !== e.exercise_template_id) problems.push(`exercise_${i}`);
    if (g.sets.length !== e.sets.length) problems.push(`exercise_${i}_sets`);
    e.sets.forEach((s, j) => {
      const was = setText(s, 1000).split(','), is = g.sets[j] && setText(g.sets[j]!, 1000).split(',');
      if (is) SPORT_FIELDS.forEach((k, n) => { if (was[n] !== is[n]) problems.push(`exercise_${i}_${k}`); });
    });
  });
  return problems;
}
