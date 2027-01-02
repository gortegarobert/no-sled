import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPlan } from '../src/core/plan.ts';
import { FORMATS } from '../src/core/rules.ts';
import { ALL_GEAR, AUX_GEAR, optionByCode, type Gear } from '../src/core/stations.ts';
import { RPE_VALUES } from '../src/core/marker.ts';
import { buildRoutine, buildWorkout, matchOption, matchTemplate, readWorkout, verifySaved, type SavedWorkout, type WorkoutPayload } from '../src/core/hevy.ts';
import { DEFINITE_REFUSALS, reduceSave, type SaveState } from '../src/core/save.ts';
import { analyse } from '../src/core/netblock.ts';
import { CATALOGUE, MAPPING, T, byId, session } from './helpers.ts';

const stored = (p: WorkoutPayload): SavedWorkout => structuredClone({ id: 'w1', ...p.workout });

test('workout payload: private, in order, integers only, documented fields only', () => {
  const p = buildWorkout(session(), MAPPING).workout;
  assert.equal(p.is_private, true);
  assert.equal(p.exercises.length, 16);
  assert.deepEqual(p.exercises.map((e) => e.exercise_template_id).filter((_, i) => i % 2 === 0), Array(8).fill('MOCK-RUN'));
  for (const e of p.exercises) {
    assert.deepEqual(Object.keys(e).sort(), ['exercise_template_id', 'sets', 'superset_id']);
    for (const s of e.sets) {
      for (const k of ['reps', 'distance_meters', 'duration_seconds'] as const) assert.ok(s[k] === null || Number.isInteger(s[k]), k);
      assert.ok(s.rpe == null || (RPE_VALUES as readonly number[]).includes(s.rpe));
    }
  }
  assert.ok(p.description.length < 1400, `${p.description.length} characters`);
});

test('the treadmill push is disclosed and its level never becomes a weight', () => {
  const p = buildWorkout(session(), MAPPING).workout;
  assert.deepEqual(p.exercises[3]!.sets[0], { type: 'normal', weight_kg: null, reps: null, distance_meters: 25, duration_seconds: null, custom_metric: null, rpe: null });
  assert.match(p.description, /2\. Treadmill Sled Push: 25 m, machine level 8, machine GYM-A in 1:26 \(in place of Sled Push; logged under "Sled Push"\)/);
  assert.match(p.description, /Not an official race time/);
});

test('12.5 m is never rounded up', () => {
  const p = buildWorkout(session({ format: 'Q' }), MAPPING).workout;
  assert.equal(p.exercises[3]!.sets[0]!.distance_meters, 12);
  assert.match(p.description, /Treadmill Sled Push: 12\.5 m/);
});

test('work that was not done is not written', () => {
  const r = session();
  r.splits = r.splits.map((s, i) => (i < 8 ? s : null));
  r.stations = r.stations.map((s, i) => (i < 2 ? s : null));
  const p = buildWorkout(r, MAPPING).workout;
  assert.equal(p.exercises.length, 4); // run, ski, run, push
  assert.match(p.description, /partial/);
  assert.throws(() => buildWorkout({ ...r, splits: r.splits.map(() => null) }, MAPPING), /Nothing/);
});

test('stations without a Hevy exercise stay in the description', () => {
  const p = buildWorkout(session(), { ...MAPPING, stations: { ...MAPPING.stations, 2: null } }).workout;
  assert.equal(p.exercises.length, 15);
  assert.match(p.description, /Treadmill Sled Push: .*not in the exercise list/);
  assert.throws(() => buildWorkout(session(), { ...MAPPING, stations: { ...MAPPING.stations, 8: byId('MOCK-RUN') } }), /cannot store reps/);
});

test('catalogue matching: exact titles only, and the treadmill push always asks', () => {
  assert.equal(matchOption(optionByCode('ski')!, CATALOGUE).exact!.id, 'MOCK-SKI');
  const push = matchOption(optionByCode('tsp')!, CATALOGUE);
  assert.deepEqual([push.exact, push.suggestions[0]!.id, push.mustConfirm], [null, 'MOCK-SLED', true]);
  assert.equal(matchTemplate(['Wall Ball'], 'm', CATALOGUE).exact, null);
  assert.equal(matchTemplate(['Wall Ball'], 'reps', [{ ...T('C', 'Wall Ball', 'weight_reps'), isCustom: true }]).exact, null);
  assert.deepEqual(matchTemplate(['Nope'], 'reps', CATALOGUE), { exact: null, suggestions: [], mustConfirm: false });
});

test('save, forget, read back: same results and same comparison', () => {
  const a = session({ id: 'before0000', block2: [12, 86, 12, 152] }), b = session({ id: 'after00000', day: 7, block2: [12, 78, 12, 167] });
  const ra = readWorkout(stored(buildWorkout(a, MAPPING))), rb = readWorkout(stored(buildWorkout(b, MAPPING)));
  assert.ok(ra.ok && rb.ok);
  assert.deepEqual(rb.record, b);
  assert.deepEqual(analyse(rb.record, [ra.record]), analyse(b, [a]));
});

test('a workout edited in Hevy overrules its marker; a new title does not', () => {
  const p = buildWorkout(session(), MAPPING);
  const edit = (f: (w: SavedWorkout) => void) => { const w = stored(p); f(w); const r = readWorkout(w); return r.ok ? 'ok' : r.why; };
  assert.equal(edit((w) => { w.exercises[0]!.sets[0]!.duration_seconds = 999; }), 'contradicted');
  assert.equal(edit((w) => { w.end_time = '2030-01-01T00:00:00Z'; }), 'contradicted');
  assert.equal(edit((w) => { w.description = 'gone'; }), 'missing');
  assert.equal(edit((w) => { w.exercises.pop(); }), 'contradicted');
  assert.equal(edit((w) => { w.exercises[3]!.sets[0]!.type = 'warmup'; }), 'contradicted');
  assert.equal(edit((w) => { w.title = 'Renamed'; w.exercises[0]!.title = 'Carrera'; }), 'ok');
  assert.equal(edit((w) => { w.description = `Felt great\n${w.description}`; }), 'ok');
  // Hevy may leave out the type of a normal set, or return a weight with float noise.
  assert.equal(edit((w) => { for (const e of w.exercises) for (const s of e.sets) { delete s.type; if (s.weight_kg) s.weight_kg += 1e-9; } }), 'ok');
});

test('an NS1 workout can be read but not used: nothing proves that its exercises are the original ones', () => {
  const old = JSON.parse(readFileSync('test/ns1-workout.json', 'utf8')) as SavedWorkout;
  const r = readWorkout(old);
  assert.ok(!r.ok && r.why === 'unproven');
  assert.equal(r.record.splits.length, 31);
  const moved = readWorkout({ ...old, start_time: '2026-01-01T00:00:00Z' });
  assert.equal(moved.ok ? 'ok' : moved.why, 'contradicted');
});

test('verification names the field that changed', () => {
  const p = buildWorkout(session(), MAPPING);
  const problems = (f: (w: SavedWorkout) => void) => { const w = stored(p); f(w); return verifySaved(p, w).filter((x) => x !== 'marker_not_recovered'); };
  assert.deepEqual(problems((w) => { w.exercises[1]!.sets[0]!.rpe = 7; }), ['exercise_1_rpe']);
  assert.deepEqual(problems((w) => { w.exercises[1]!.sets.push({ ...w.exercises[1]!.sets[0]! }); }), ['exercise_1_sets']);
  assert.deepEqual(problems((w) => { w.end_time = 'x'; }), ['end_time']);
});

test('verification lists every difference', () => {
  const p = buildWorkout(session(), MAPPING);
  assert.deepEqual(verifySaved(p, stored(p)), []);
  const w = stored(p);
  w.description = w.description!.slice(0, 200);
  w.exercises[1]!.sets[0]!.distance_meters = 1;
  assert.deepEqual(verifySaved(p, w), ['description_changed', 'marker_not_recovered', 'exercise_1_distance_meters']);
});

test('routine payload: planned targets, no results, no machine weight', () => {
  const plan = buildPlan({ division: 'MO', format: 'H', minutes: 60, gear: ALL_GEAR.filter((g) => g !== 'sled'), runMode: 'treadmill' });
  const p = buildRoutine(plan, MAPPING, 'k3f9aaaaaa', { 2: 999, 3: 45 }).routine;
  assert.equal(p.title, 'No Sled Half · Men Open'); assert.match(p.exercises.at(-1)!.pinned_notes.at(-1)!.content, /#k3f9aaaaaa\./, 'the whole id: a shorter code could belong to another routine');
  assert.equal(p.folder_id, null);
  assert.equal(p.exercises.length, 16);
  assert.equal(p.exercises[3]!.sets[0]!.weight_kg, null);
  assert.equal(p.exercises[5]!.sets[0]!.weight_kg, 45);
  for (const e of p.exercises) assert.ok(!('rpe' in e.sets[0]!), 'rpe is not part of the routine schema');
  assert.match(p.notes, /own target, not a conversion/);
});

test('no routine or workout carries a decimal where Hevy expects an integer', () => {
  for (const format of FORMATS) for (const gear of [[], [...AUX_GEAR], [...ALL_GEAR]] as Gear[][]) {
    const plan = buildPlan({ division: 'MO', format, minutes: 90, gear, runMode: 'outdoor' });
    for (const code of [undefined, 'dsq', 'lpr'] as const) {
      if (code && !gear.includes(code === 'dsq' ? 'dumbbells' : 'legPress')) continue;
      const p = code ? buildPlan(plan.input, { 2: code }) : plan;
      const mapping = { run: MAPPING.run, stations: Object.fromEntries(p.stations.map((s) => [s.station, s.target && { id: 'X', title: 'X', type: { m: 'distance_duration', reps: 'weight_reps', s: 'duration' }[s.target.unit] }])) };
      for (const e of buildRoutine(p, mapping, 'k3f9aaaaaa').routine.exercises) for (const s of e.sets) {
        for (const k of ['reps', 'distance_meters', 'duration_seconds'] as const) assert.ok(s[k] === null || Number.isInteger(s[k]), `${format} ${k}`);
      }
    }
  }
  const half = buildPlan({ division: 'MO', format: 'H', minutes: 90, gear: [...AUX_GEAR], runMode: 'outdoor' }, { 2: 'dsq' });
  half.stations[1]!.target!.value = 12.5;
  assert.throws(() => buildRoutine(half, { run: null, stations: { 2: { id: 'X', title: 'X', type: 'weight_reps' } } }, 'k3f9aaaaaa'), /whole number/);
});

test('save safety: one request at a time and no silent retry', () => {
  const send = { e: 'send', kind: 'workout', id: 'aaaaaaaaaa', at: 1 } as const;
  const sending = reduceSave({ s: 'idle' }, send);
  assert.equal(reduceSave(sending, { ...send, id: 'bbbbbbbbbb' }), sending);
  for (const e of ['lost', 'reloaded'] as const) {
    const pending = reduceSave(sending, { e });
    assert.equal(pending.s, 'pending');
    assert.equal(reduceSave(pending, send), pending);
    assert.equal(reduceSave(pending, { e: 'retry_confirmed', at: 2 }), pending, 'retry needs a check first');
    const checked = reduceSave(pending, { e: 'not_found' });
    assert.equal(reduceSave(checked, { e: 'retry_confirmed', at: 2 }).s, 'sending');
    assert.deepEqual(reduceSave(pending, { e: 'found', hevyId: 'w' }), { s: 'saved', kind: 'workout', id: 'aaaaaaaaaa', hevyId: 'w' });
  }
  const saved: SaveState = { s: 'saved', kind: 'workout', id: 'a', hevyId: 'w' };
  assert.equal(reduceSave(saved, send), saved);
  assert.ok(!(DEFINITE_REFUSALS as readonly string[]).includes('unknown_outcome'));
});
