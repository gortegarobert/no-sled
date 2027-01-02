import { DIVISION_LABEL, FORMAT_LABEL, STATIONS, STATION_NAME, isPracticeFormat, runDistanceM, type Format, type StationNo, type Unit } from './rules.ts';
import { optionByCode, type StationOption } from './stations.ts';
import type { Plan, PlannedStation } from './plan.ts';
import { SEGMENTS, activeS, elapsedS, isPartial, roxzoneS, type Performed, type SessionRecord } from './segments.ts';
import { checksum, decodeMarker, encodeMarker } from './marker.ts';
import { findOwn, ownExercise, readsWell, type OwnExercise } from './own.ts';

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
/**
 * For a routine, where the exercise itself has to say what to do. Only those that can be read count: the
 * one Hevy has, or the athlete's own. `own` is the one to create if there is neither.
 */
export function matchRoutine(o: StationOption, catalogue: readonly Template[]): Match & { own: OwnExercise | null } {
  const list = catalogue.filter((t) => readsWell(o, t)), m = matchOption(o, list), own = ownExercise(o.code), mine = own && findOwn(own, list);
  if (m.exact || !mine) return { ...m, own: m.exact ? null : own };
  return { ...m, exact: mine, suggestions: m.suggestions.filter((t) => t !== mine), own: null };
}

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
    exercises: { exercise_template_id: string; superset_id: null; rest_seconds: number; pinned_notes: { content: string }[]; sets: HevySet[] }[];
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

/** What a routine cannot carry as an exercise, and why. Nobody saves one without being told this first. */
export interface Gap { station: StationNo | null; name: string; why: 'no_option' | 'not_chosen' }
export function routineGaps(plan: Plan, mapping: Mapping): Gap[] {
  return [
    ...(mapping.run ? [] : [{ station: null, name: 'the eight runs', why: 'not_chosen' as const }]),
    ...plan.stations.flatMap((s): Gap[] => (!s.option || !s.target ? [{ station: s.station, name: STATION_NAME[s.station], why: 'no_option' }]
      : mapping.stations[s.station] ? [] : [{ station: s.station, name: s.option.name, why: 'not_chosen' }])),
  ];
}
/** Without one of these, the title says so too, because it is what Hevy shows in the list. */
export const routineTitle = (plan: Plan, incomplete: boolean) => `No Sled ${FORMAT_LABEL[plan.input.format]} · ${DIVISION_LABEL[plan.input.division]}${incomplete ? ' · incomplete' : ''}`;
/**
 * Hevy does not return the notes of a routine, but it does return those of its exercises. The id goes
 * in a note of its own at the last exercise, so that the routine can be found later and its title can
 * be read. It is the whole id: with only four characters, two routines could carry the same one.
 */
export const codeNote = (id: string) => `Roxcost code #${id}. It only helps Roxcost find this routine.`;

const plannedText = (unit: Unit, value: number) => (unit === 'm' ? `${value.toLocaleString('en-US')} m` : unit === 'reps' ? `${value} reps` : `${clock(value)} min of work`);
type Loads = Partial<Record<StationNo, number | null>>;
/** A load that was given counts as it is, also when the athlete left it blank. */
const loadFor = (s: PlannedStation, loads: Loads) => (!s.option || s.option.load === 'level' || s.option.load === 'none' ? null : s.station in loads ? loads[s.station] ?? null : s.loadKg);
function stationText(s: PlannedStation, loads: Loads): string {
  const o = s.option!, kg = loadFor(s, loads);
  return `${o.name}, ${plannedText(s.target!.unit, s.target!.value)}${kg !== null ? ` at ${kg} kg${perHandText(o)}` : o.load === 'race' || o.load === 'self' ? ', no load set' : ''}`;
}
/** Seconds for the exercises that Hevy shows with distance and time: the pace of the plan for a run, and its estimate for a machine. */
const runTime = (plan: Plan) => Math.round((plan.runM * plan.paceSPerKm) / 1000);
const stationTime = (s: PlannedStation, t: Template | null | undefined) => (s.target?.unit === 'm' && t?.type === 'distance_duration' ? s.estimateS : null);
const inAbout = (seconds: number | null) => (seconds === null ? '' : ` in about ${clock(seconds)}`);
/** One exercise of a routine. `target` is what the athlete confirms: the amount and the load, or that there is none. */
export interface Step { name: string; target: string; template: Template; set: HevySet; notes: string[] }
/**
 * Run, station, run, station, in race order. A station that is not an exercise stays in the note of its
 * run. `timed`: with the time of runs and machines. Routines from before 2 January 2027 went without it.
 */
export function routineSteps(plan: Plan, mapping: Mapping, loads: Loads, timed = false): Step[] {
  const runS = timed ? runTime(plan) : null;
  const steps: Step[] = [], run = plannedText('m', plan.runM) + inAbout(runS);
  for (const s of plan.stations) {
    const t = s.option && s.target ? mapping.stations[s.station] : null;
    const lost = t ? '' : s.option && s.target ? `Then station ${s.station}: ${stationText(s, loads)}. It is not an exercise in this routine, so do it from this note.` : `Station ${s.station}, ${STATION_NAME[s.station]}, has nothing to do with this gear.`;
    if (mapping.run) steps.push({ name: `Run ${s.station}`, target: run, template: mapping.run, set: setFor(mapping.run, { unit: 'm', value: plan.runM, loadKg: null }, runS), notes: [[`Run ${s.station} of 8: ${run}.`, lost].filter(Boolean).join(' ')] });
    if (!t || !s.option || !s.target) continue;
    if (!canHold(t, s.target.unit)) throw new TypeError(`"${t.title}" cannot store ${s.target.unit} for station ${s.station}`);
    const about = timed ? stationTime(s, t) : null, text = stationText(s, loads) + inAbout(about);
    steps.push({
      name: `${s.option.name}, station ${s.station}`, target: text.slice(s.option.name.length + 2), template: t, set: setFor(t, { ...s.target, loadKg: loadFor(s, loads) }, about),
      notes: [[mapping.run ? '' : `First run ${run}.`, `Station ${s.station} of 8: ${text}.`, s.option.basis === 'race' ? '' : `In place of ${STATION_NAME[s.station]}. Own target, not a conversion.`].filter(Boolean).join(' ')],
    });
  }
  return steps;
}
function routineNotes(plan: Plan, mapping: Mapping, loads: Loads, gaps: readonly Gap[], timed: boolean): string {
  const run = plannedText('m', plan.runM) + inAbout(timed ? runTime(plan) : null);
  return [
    // First, because Hevy folds the notes after two lines.
    ...(gaps.length ? [`INCOMPLETE. Not an exercise in this routine: ${gaps.map((g) => (g.station ? `${g.station}. ${g.name}` : g.name)).join('; ')}.`, ''] : []),
    `Roxcost ${FORMAT_LABEL[plan.input.format]}${isPracticeFormat(plan.input.format) ? ' practice' : ''} simulation, ${DIVISION_LABEL[plan.input.division]}. A run and then a station, eight times, in this order. Targets are editable starting points${timed ? ', and times are the estimate of your plan, not a goal' : ''}.`, '',
    ...plan.stations.map((s) => {
      if (!s.option || !s.target) return `${s.station}. Run ${run}, then ${STATION_NAME[s.station]}: no option with this gear`;
      const t = mapping.stations[s.station];
      const notes = [s.option.basis === 'race' ? '' : `in place of ${STATION_NAME[s.station]}`, s.target.basis === 'independent' ? 'own target, not a conversion' : '', !t ? 'not an exercise in this routine' : otherName(s.option, t) ? `logged under "${t.title}"` : ''].filter(Boolean);
      return `${s.station}. Run ${run}, then ${stationText(s, loads)}${inAbout(timed ? stationTime(s, t) : null)}${notes.length ? ` (${notes.join('; ')})` : ''}`;
    }),
  ].join('\n');
}
export function buildRoutine(plan: Plan, mapping: Mapping, id: string, loads: Loads = {}, timed = false): RoutinePayload {
  const steps = routineSteps(plan, mapping, loads, timed), gaps = routineGaps(plan, mapping);
  if (!steps.length) throw new TypeError('Nothing in this plan matches a Hevy exercise yet');
  steps.at(-1)!.notes.push(codeNote(id));
  return { routine: { title: routineTitle(plan, gaps.length > 0), folder_id: null, notes: routineNotes(plan, mapping, loads, gaps, timed),
    exercises: steps.map((s) => ({ exercise_template_id: s.template.id, superset_id: null, rest_seconds: 0, pinned_notes: s.notes.map((content) => ({ content })), sets: [s.set] })) } };
}
/**
 * What Hevy did not keep of a routine that it said it had created: exercises that are not there, in
 * their order, and targets that came back different. Both empty means that it has all of them.
 */
export function verifyRoutine(plan: Plan, mapping: Mapping, loads: Loads, got: { exercises: readonly SavedExercise[] }, timed = false): { sent: number; missing: string[]; changed: string[]; extra: number } {
  const steps = routineSteps(plan, mapping, loads, timed), missing: string[] = [], changed: string[] = [];
  let at = 0;
  for (const s of steps) {
    const g = got.exercises[at];
    if (g?.exercise_template_id !== s.template.id) { missing.push(s.name); continue; }
    at++;
    if (g.sets.length !== 1 || setText(g.sets[0]!) !== setText(s.set)) changed.push(s.name);
  }
  return { sent: steps.length, missing, changed, extra: got.exercises.length - at };
}

/**
 * The content of a save as one text, for its fingerprint in the register. It is built with an id of
 * zeros, so the same workout is recognised under another id.
 *
 * Titles and the notes of a routine are not content. They are written here as commit 5d07e2f wrote
 * them, whatever they look like today, because rows with that fingerprint are on record and any other
 * text would turn those saves into a conflict. Do not change this: test/reaudit2.test.ts holds
 * fingerprints of that version.
 */
const TITLED: Record<Format, string> = { F: 'Full', H: 'Half', Q: 'Quarter' };
export const workoutContent = (p: WorkoutPayload, format: Format): string => `workout:${JSON.stringify({ workout: { ...p.workout, title: `No Sled ${TITLED[format]} Simulation` } })}`;
/** With times, the exercises are others and so is the content: it is not taken for an older routine of the same plan. */
export function routineContent(plan: Plan, mapping: Mapping, loads: Loads = {}, timed = false): string {
  const p = buildRoutine(plan, mapping, '0000000000', loads, timed).routine, format = plan.input.format;
  const notes = ['Created by No Sled. Targets are editable starting points.', '', ...plan.stations.map((s) => (!s.option || !s.target ? `${s.station}. ${STATION_NAME[s.station]}: no option with this gear`
    : `${s.station}. ${s.option.name}: ${amount(s.target.unit, s.target.value)}${s.target.basis === 'independent' ? ' (own target, not a conversion)' : ''}${mapping.stations[s.station] ? '' : ' (not in the exercise list)'}`))].join('\n');
  return `routine:${JSON.stringify({ routine: { title: `No Sled ${TITLED[format]} #0000`, folder_id: p.folder_id, notes, exercises: p.exercises.map(({ pinned_notes: _, ...e }) => e) } })}`;
}

// ---------------------------------------------------------------- reading back
export interface SavedSet {
  type?: string | null; distance_meters: number | null; duration_seconds: number | null; reps: number | null;
  weight_kg: number | null; rpe?: number | null;
}
export interface SavedExercise { exercise_template_id: string; title?: string; sets: SavedSet[]; /** Only in routines. */ notes?: string }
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
