// The first audit of the product (commit a42e215) in the engine and in what the browser keeps. The same
// findings, with the steps of the report and in a real browser, are in scripts/core-flows.ts.
import { described } from '../src/worker/hevy.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildRoutine, buildWorkout, matchOption, matchRoutine, matchTemplate, routineContent, RUN_TITLES, readWorkout, routineGaps, verifyRoutine, type Mapping, type SavedExercise } from '../src/core/hevy.ts';
import { analyse } from '../src/core/netblock.ts';
import { proposeNext } from '../src/core/next.ts';
import { OWN_CODES, ownExercise, toBeMade } from '../src/core/own.ts';
import { buildPlan, type Plan } from '../src/core/plan.ts';
import { DIVISIONS, FORMATS, STATIONS } from '../src/core/rules.ts';
import { routineEvidence, type SavedRoutine } from '../src/core/reconcile.ts';
import { activeS, elapsedS, type SessionRecord } from '../src/core/segments.ts';
import { ALL_GEAR, OPTIONS, type Gear } from '../src/core/stations.ts';
import { MIN_TAP_GAP_MS, newLog, next, parseLog, pause, readClock, resume, start, stop, toSplits, undo, type RaceLog, type Result } from '../src/core/timer.ts';
import { AFTER, BEFORE, compared } from '../src/web/example.ts';
import { again, claim, fresh, leave, loadsOf, parse, planOf, recordOf, release, toCheck, type Draft } from '../src/web/session.ts';
import * as V from '../src/web/views.ts';
import { Browser } from './browser.ts';
import { MAPPING, session } from './helpers.ts';
import { REAL } from './real-catalogue.ts';

const T0 = 1_798_000_000_000;
const ok = (r: Result): RaceLog => { assert.ok(r.ok, r.ok ? '' : r.why); return r.log; };
const raced = (seconds: number[], id = 'aaaaaaaaaa') => { let at = T0, l = ok(start(newLog(id), at)); for (const s of seconds) l = ok(next(l, (at += s * 1000))); return l; };
const flat = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
class Memory implements Storage {
  m = new Map<string, string>(); full = false;
  get length() { return this.m.size; }
  key = (i: number) => [...this.m.keys()][i] ?? null; getItem = (k: string) => this.m.get(k) ?? null; removeItem = (k: string) => void this.m.delete(k); clear = () => this.m.clear();
  setItem = (k: string, v: string) => { if (this.full) throw new Error('full'); this.m.set(k, v); };
}
const pendingRoutine = (id: string) => ({ state: { s: 'pending', kind: 'routine', id, at: 1, checked: 0 }, id, plan: fresh().setup, mapping: MAPPING, loads: {} }) as unknown as Draft['routine'];
const trained = (id: string, more: Partial<Draft> = {}): Draft => ({ ...fresh(), log: raced([100], id), ...more });

// ---------------------------------------------------------------- A1, A2
test('core A1 the session after a deleted one has no account until somebody connects', () => {
  const s = new Memory(), d = release(s, again(trained('sessiona01', { owner: 'A', routine: pendingRoutine('routinea01'), picks: { ski: null } })), T0);
  assert.deepEqual([d.owner, d.routine, d.picks], [null, null, {}]);
  const b = claim(s, { ...d, log: raced([160], 'sessionb01') }, 'B', T0); assert.deepEqual([b.owner, b.log!.id, b.routine], ['B', 'sessionb01', null]);
  const a = claim(s, b, 'A', T0); assert.deepEqual([a.owner, a.log, a.routine?.id], ['A', null, 'routinea01']);
  assert.equal(claim(s, a, 'B', T0).log!.id, 'sessionb01');
});
test('core A1 no session of an account takes the place of another one of the same account', () => {
  const s = new Memory(); let d = claim(s, trained('first00001', { owner: 'A' }), 'B', T0);
  d = claim(s, trained('second0001'), 'A', T0 + 1); assert.equal(d.log!.id, 'second0001', 'what is on screen is not replaced');
  d = claim(s, claim(s, d, 'B', T0 + 2), 'A', T0 + 3); assert.equal(d.log!.id, 'second0001'); assert.equal(claim(s, { ...fresh(), owner: 'A' }, 'A', T0 + 4).log!.id, 'first00001');
});
test('core A1 guard: what an earlier version put aside is still given back', () => {
  const s = new Memory(); s.setItem('ns_race.A', JSON.stringify({ ...trained('before0001', { owner: 'A', routine: pendingRoutine('routinea01') }), at: T0 }));
  assert.equal(claim(s, fresh(), 'B', T0).log, null); const a = claim(s, fresh(), 'A', T0); assert.deepEqual([a.log!.id, a.routine!.id, s.length], ['before0001', 'routinea01', 0]);
});
test('core A2 after Disconnect a saved session is gone, and a routine without an answer waits for its account', () => {
  const s = new Memory(), saved = { state: { s: 'saved', kind: 'workout', id: 'a', hevyId: 'w' }, record: session(), mapping: MAPPING } as Draft['workout'];
  const left = leave(s, trained('sessiona01', { owner: 'A', workout: saved, routine: pendingRoutine('routinea01') }), T0); assert.deepEqual(left, fresh());
  assert.equal(claim(s, left, 'B', T0).routine, null); assert.equal(claim(s, left, 'A', T0).routine?.id, 'routinea01');
  s.full = true; const kept = leave(s, trained('sessiona01', { owner: 'A', workout: saved, routine: pendingRoutine('routinea01') }), T0); assert.deepEqual([kept.log, kept.owner, kept.routine!.id], [null, 'A', 'routinea01'], 'without room, the only trace of the routine was dropped');
});

// ---------------------------------------------------------------- A3
const NO_SLED = ALL_GEAR.filter((g) => g !== 'sled');
const ROWER: Gear[] = ['rowerg', 'wallball', 'space', 'treadmill', 'kettlebells', 'cable'];
const timed = (seconds: number, id: string, at: number, fields: Draft['fields'] = {}): SessionRecord => {
  const l = raced([150, 12, seconds, 12, 150], id), d = { ...fresh(), log: l, fields }; d.setup = { ...d.setup, gear: ROWER }; return { ...recordOf(d), startedAt: recordOf(d).startedAt + at };
};
test('core A3 work by time is what the station took, in the record, the description and the exercise', () => {
  assert.doesNotThrow(() => timed(60, 'aaaaaaaaaa', 0), 'the target takes the place of the work');
  const r = timed(60, 'aaaaaaaaaa', 0), { workout } = buildWorkout(r, MAPPING_ROW); assert.equal(r.stations[0]!.code, 'rw1'); assert.equal(r.stations[0]!.value, 60);
  assert.match(workout.description, /RowErg in place of SkiErg: 1:00 in 1:00/); assert.equal(workout.exercises[1]!.sets[0]!.duration_seconds, 60);
  const back = readWorkout({ id: 'w', ...workout } as any); assert.ok(back.ok); assert.equal(back.record.stations[0]!.value, 60);
  assert.equal(timed(60, 'aaaaaaaaaa', 0, { rw1: { value: '50' } }).stations[0]!.value, 50, 'a rest in the middle can be said'); assert.throws(() => timed(60, 'aaaaaaaaaa', 0, { rw1: { value: '150' } }), /Station 1, seconds of work: 60 at most/);
});
test('core A3 two amounts of time give no change, no median and no recommendation, and the same amount does', () => {
  const day = 86_400, old = [60, 75, 80].map((s, i) => timed(s, `old000000${i}`, i * day)), now = timed(90, 'now0000000', 5 * day), a = analyse(now, old), b = a.blocks[0]!;
  assert.deepEqual([b.status, b.reason, b.delta, b.medianOf3, a.biggestLoss], ['incompatible_protocol', 'work', null, null, null]); assert.equal(proposeNext(now, a).kind, 'repeat');
  assert.equal(analyse(now, [timed(90, 'same000000', 0)]).blocks[0]!.status, 'valid');
});
test('core A3 a session saved with the target as its work is not compared either', () => {
  const wrong = (r: SessionRecord): SessionRecord => ({ ...r, stations: r.stations.map((s, i) => (i === 0 ? { ...s!, value: 150 } : s)) });
  const a = analyse(wrong(timed(90, 'now0000000', 86_400)), [wrong(timed(60, 'old0000000', 0))]); assert.deepEqual([a.blocks[0]!.delta, a.blocks[0]!.reason, a.biggestLoss], [null, 'work', null]);
  assert.equal(analyse(timed(150, 'now0000000', 86_400), [wrong(timed(60, 'old0000000', 0))]).blocks[0]!.delta, null);
});
const MAPPING_ROW: Mapping = { ...MAPPING, stations: { ...MAPPING.stations, 1: MAPPING.stations[5]! } };

// ---------------------------------------------------------------- A4, A5
test('core A4 a second tap does nothing after Resume, after Next or after Undo', () => {
  const in2 = raced([150, 12]), at = T0 + 162_000;
  let l = ok(resume(ok(pause(in2, at + 240)), at + 15_240)); const twice = next(l, at + 15_360); assert.deepEqual([twice.ok, readClock(twice.log, at + 16_000).segment], [false, 2]);
  assert.ok(next(l, at + 15_240 + MIN_TAP_GAP_MS + 200).ok);
  l = raced([150, 12, 100, 12, 150]); const end = T0 + 424_000, once = ok(undo(l, end)), dup = undo(once, end + 120); assert.deepEqual([dup.ok, readClock(dup.log, end).completed], [false, 4]);
  assert.equal(readClock(ok(undo(once, end + MIN_TAP_GAP_MS)), end).completed, 3); assert.equal(undo(parseLog(JSON.stringify(once))!, end + 120).ok, false, 'a reload forgets the tap');
});
test('core A4 no segment is completed in zero seconds, whatever the pauses', () => {
  for (let ms = 0; ms < 3000; ms += 7) { const l = raced([150, 12]), t = T0 + 162_000; const p = ok(resume(ok(pause(l, t + 100)), t + 9000)), r = next(p, t + 9000 + ms); if (r.ok) assert.ok(toSplits(r.log).splits[2]! >= 1, `${ms} ms`); }
  // Without a pause too: 0.9 s can begin and end in the same second of the record.
  for (let ms = 0; ms < 1000; ms += 50) { const l = raced([150, 12 + ms / 1000]), r = next(l, T0 + 162_000 + ms + 900); if (r.ok) assert.ok(toSplits(r.log).splits[2]! >= 1, `from ${ms} ms`); }
  // One that began with an earlier version can already have it. It is not work.
  const l: RaceLog = { v: 1, id: 'aaaaaaaaaa', ev: [{ k: 'start', t: T0 }, { k: 'next', t: T0 + 150_000 }, { k: 'next', t: T0 + 162_000 }, { k: 'next', t: T0 + 162_300 }, { k: 'stop', t: T0 + 170_000 }] };
  const r = recordOf({ ...fresh(), log: l }); assert.deepEqual([r.splits[2], r.stations[0]], [null, null]);
});
test('core A5 after an early stop the elapsed time is the real one, with the segment that was left', () => {
  const l = raced([150, 12]), t = T0 + 162_000;
  for (const [log, real] of [[ok(stop(ok(pause(l, t + 60_000)), t + 70_000)), 232], [ok(stop(l, t + 60_000)), 222], [ok(stop(ok(resume(ok(pause(l, t + 5000)), t + 8000)), t + 20_400)), 182]] as const) {
    const r = recordOf({ ...fresh(), log }); assert.deepEqual([activeS(r), elapsedS(r), r.splits.filter((s) => s !== null).length, r.stations.filter(Boolean).length], [162, real, 2, 0]);
    const w = buildWorkout(r, MAPPING).workout; assert.equal(Date.parse(w.end_time), T0 + real * 1000); assert.equal(w.exercises.length, 1);
  }
});

// ---------------------------------------------------------------- A6 and the routine
test('core A6 a load that was cleared is sent as no load, and one that was not touched is the one of the plan', () => {
  const d = fresh(); d.setup = { ...d.setup, division: 'MO', gear: NO_SLED }; const p = planOf(d.setup), sets = (x: Draft) => buildRoutine(p, MAPPING, 'aaaaaaaaaa', loadsOf(x, p)).routine.exercises.at(-1)!;
  assert.equal(sets(d).sets[0]!.weight_kg, 6); assert.match(sets(d).pinned_notes[0]!.content, /50 reps at 6 kg/);
  const cleared = { ...d, fields: { wbl: { load: '' } } }; assert.equal(loadsOf(cleared, p)[8], null); assert.equal(sets(cleared).sets[0]!.weight_kg, null); assert.match(sets(cleared).pinned_notes[0]!.content, /50 reps, no load set/);
});
const real = (p: Plan): Mapping => ({ run: matchTemplate(RUN_TITLES, 'm', REAL).exact, stations: Object.fromEntries(p.stations.map((s) => [s.station, s.option && matchOption(s.option, REAL).exact])) });
test('core routine: with the real exercise list, every station of a Full without a sled is in, or is said to be missing', () => {
  for (const gear of [NO_SLED, NO_SLED.filter((g) => g !== 'sledTreadmill'), ROWER, ['treadmill'] as Gear[]]) for (const division of DIVISIONS) for (const format of FORMATS) {
    const p = buildPlan({ division, format, minutes: 90, gear, runMode: 'treadmill' }), m = real(p), gaps = routineGaps(p, m), r = buildRoutine(p, m, 'aaaaaaaaaa').routine;
    const inside = p.stations.filter((s) => m.stations[s.station] && s.option).map((s) => s.station); assert.deepEqual([...inside, ...gaps.map((g) => g.station)].sort(), [...STATIONS], `${gear}`);
    assert.equal(/^INCOMPLETE/.test(r.notes), gaps.length > 0); assert.equal(/incomplete/.test(r.title), gaps.length > 0); for (const g of gaps) assert.ok(r.notes.includes(`${g.station}. ${g.name}`) && r.exercises.some((e) => e.pinned_notes.some((n) => new RegExp(`station ${g.station}\\b`, 'i').test(n.content))), `station ${g.station} is not said`);
  }
  const p = buildPlan({ division: 'MO', format: 'F', minutes: 90, gear: NO_SLED, runMode: 'treadmill' }); assert.deepEqual(routineGaps(p, real(p)).map((g) => g.name), ['Treadmill Sled Push']);
});
test('core routine: a run and then its station, eight times, and each target in the unit of its station', () => {
  const p = buildPlan({ division: 'MO', format: 'F', minutes: 90, gear: NO_SLED, runMode: 'treadmill' }), m = { ...real(p) }; m.stations = { ...m.stations, 2: REAL.find((t) => t.title === 'Sled Push')! };
  const { exercises, title, notes } = buildRoutine(p, m, 'aaaaaaaaaa', { 3: 45 }).routine; assert.equal(exercises.length, 16); assert.doesNotMatch(title + notes, /#|aaaaaaaaaa/);
  exercises.forEach((e, i) => { const s = p.stations[i >> 1]!, set = e.sets[0]!; if (i % 2 === 0) { assert.equal(e.exercise_template_id, m.run!.id); assert.equal(set.distance_meters, 1000); return; }
    assert.equal(e.exercise_template_id, m.stations[s.station]!.id); assert.equal({ m: set.distance_meters, reps: set.reps, s: set.duration_seconds }[s.target!.unit], s.target!.value); assert.match(e.pinned_notes[0]!.content, new RegExp(`^Station ${s.station} of 8: `)); });
  assert.match(notes, /2\. Run 1,000 m, then Treadmill Sled Push, 50 m \(in place of Sled Push; own target, not a conversion; logged under "Sled Push"\)/);
  for (const o of OPTIONS) if (o.unit === 's') assert.ok(o.full > 0);
});
test('core routine: what Hevy gives back is compared one by one, and every loss has a name', () => {
  const p = buildPlan({ division: 'MO', format: 'F', minutes: 90, gear: NO_SLED, runMode: 'treadmill' }), sent = buildRoutine(p, MAPPING, 'aaaaaaaaaa').routine.exercises as unknown as SavedExercise[], check = (exercises: SavedExercise[]) => verifyRoutine(p, MAPPING, {}, { exercises });
  assert.deepEqual(check(sent), { sent: 16, missing: [], changed: [], extra: 0 });
  // The first real routine came back whole. This is the case in which it does not.
  assert.deepEqual(check(sent.filter((e) => !['MOCK-SKI', 'MOCK-SLED', 'MOCK-BBJ', 'MOCK-ROW'].includes(e.exercise_template_id))).missing, ['SkiErg, station 1', 'Treadmill Sled Push, station 2', 'Burpee Broad Jumps, station 4', 'RowErg, station 5']);
  const other = structuredClone(sent); other[15]!.sets[0]!.reps = 7; assert.deepEqual(check(other).changed, ['Wall Balls, station 8']); assert.equal(check([...sent, sent[0]!]).extra, 1); assert.equal(check([]).missing.length, 16);
});
test('core routine: it is found by the code in its note, also with another name, and the code of another one proves that it is another', async () => {
  const sent = buildRoutine(buildPlan({ division: 'MO', format: 'H', minutes: 60, gear: NO_SLED, runMode: 'treadmill' }), MAPPING, 'k3f9aaaaaa'), at = Date.parse('2027-01-08T12:00:00Z');
  const r = (code: string | null, title = 'Race day'): SavedRoutine => ({ id: 'r', title, created_at: '2027-01-08T12:00:01Z', exercises: sent.routine.exercises.map((e, i, all) => ({ exercise_template_id: e.exercise_template_id, sets: e.sets, notes: i === all.length - 1 && code ? `mine\nRoxcost code #${code}. It only helps` : '' })) });
  assert.equal(routineEvidence('k3f9aaaaaa', sent, at, r('k3f9aaaaaa')), 'same'); assert.equal(routineEvidence('k3f9aaaaaa', sent, at, r('k3f9bbbbbb')), null); assert.equal(routineEvidence('k3f9aaaaaa', sent, at, r(null)), 'maybe', 'without notes the athlete decides'); assert.equal(routineEvidence('k3f9aaaaaa', sent, at, r('k3f9aaaaaab')), 'maybe');
  const b = new Browser(), s = await b.connect(), op = { account: s.account, confirmed: true, id: 'k3f9aaaaaa', plan: { division: 'MO', format: 'H', minutes: 60, gear: NO_SLED, runMode: 'treadmill' }, mapping: MAPPING };
  b.mock.fault = 'drop_after'; await b.post('/api/routines', s, op); b.mock.fault = null; b.mock.routines[0].title = 'Race day'; b.time += 121_000;
  assert.equal((await b.post('/api/routines/check', s, op)).body.state, 'saved'); assert.equal((await b.go('/api/routines/routine-1')).body.exercises.length, 16);
});

// ---------------------------------------------------------------- what the judge saw
test('core judge: Run 1 and the eight blocks add up to the whole session, and the loss is said next to the gain', () => {
  const a = compared(), t = flat(V.blocks(a, AFTER)); assert.deepEqual([a.run1Delta, a.blocks.reduce((x, b) => x + b.delta!.net, 0), a.sessionDelta], [-1, -10, -11]);
  assert.match(t, /Whole session: 11s faster , in active time\. You improved overall, but the sled push cost you 7 seconds in its block\./); assert.match(t, /Run 1, before the first block 1s faster The eight blocks together 10s faster Whole session 11s faster/);
  assert.doesNotMatch(flat(V.blocks(analyse({ ...BEFORE, startedAt: AFTER.startedAt + 1, id: 'cccccccccc' }, [AFTER]), BEFORE)), /You improved/, 'a slower session did not improve');
});

// ---------------------------------------------------------------- the target inside each exercise
const TYPES = ['weight_reps', 'reps_only', 'bodyweight_reps', 'bodyweight_assisted_reps', 'duration', 'weight_duration', 'distance_duration', 'short_distance_weight'];
const EQUIPMENT = ['none', 'barbell', 'dumbbell', 'kettlebell', 'machine', 'plate', 'resistance_band', 'suspension', 'other'];
const MUSCLES = ['abdominals', 'shoulders', 'biceps', 'triceps', 'forearms', 'quadriceps', 'hamstrings', 'calves', 'glutes', 'abductors', 'adductors', 'lats', 'upper_back', 'traps', 'lower_back', 'chest', 'cardio', 'neck', 'full_body', 'other'];
/** What a routine would use with the real list: the one of Hevy, or the one that would be added. */
const readable = (p: Plan): Mapping => ({ run: matchTemplate(RUN_TITLES, 'm', REAL).exact, stations: Object.fromEntries(p.stations.map((s) => { const m = s.option && matchRoutine(s.option, REAL); return [s.station, m && (m.exact ?? (m.own && toBeMade(s.option!.code, m.own)))]; })) });
test('core own: with the real list, the 31 segments of exercise have one that shows the target in its own unit', () => {
  for (const o of OPTIONS) {
    const m = matchRoutine(o, REAL), type = m.exact?.type ?? m.own?.exercise_type; assert.ok(type, `${o.code} has no exercise`);
    const short = o.unit === 'm' && !['ski', 'row'].includes(o.code); if (short) assert.equal(type, 'short_distance_weight', `${o.code} would be read in kilometres`);
  }
  for (const code of OWN_CODES) { const x = ownExercise(code)!; assert.ok(OPTIONS.some((o) => o.code === code)); assert.ok(TYPES.includes(x.exercise_type) && EQUIPMENT.includes(x.equipment_category) && [x.muscle_group, ...x.other_muscles].every((g) => MUSCLES.includes(g)), code); }
  assert.equal(new Set(OWN_CODES.map((c) => ownExercise(c)!.title)).size, OWN_CODES.length); assert.equal(ownExercise('constructor'), null);
});
test('core own: one of the athlete is used only with the same name and type, and Hevy\'s own goes first', () => {
  const o = (code: string) => OPTIONS.find((x) => x.code === code)!, mine = (title: string, type: string) => ({ id: 'mine', title, type, isCustom: true });
  assert.equal(matchRoutine(o('tsp'), [...REAL, mine('treadmill sled push ', 'short_distance_weight')]).exact!.id, 'mine'); assert.equal(matchRoutine(o('tsp'), [...REAL, mine('Treadmill Sled Push', 'weight_reps')]).exact, null);
  assert.equal(matchRoutine(o('tsp'), [{ ...mine('Treadmill Sled Push', 'short_distance_weight'), isCustom: false }]).exact, null); assert.equal(matchRoutine(o('kbr'), [...REAL, mine('Kettlebell Row', 'weight_reps'), { id: 'hevy', title: 'Kettlebell Row', type: 'weight_reps' }]).exact!.id, 'hevy');
});
test('core own: runs and machines carry distance and time, at the pace of the plan, and nothing else carries a time', () => {
  for (const [format, pace, run, erg] of [['F', undefined, 330, 300], ['H', 285, 143, 150], ['Q', 300, 75, 75]] as const) {
    const p = buildPlan({ division: 'MO', format, minutes: 90, gear: NO_SLED, runMode: 'treadmill', ...(pace ? { paceSPerKm: pace } : {}) }), m = readable(p), made = buildRoutine(p, m, 'aaaaaaaaaa', {}, true).routine;
    assert.deepEqual(routineGaps(p, m), []); assert.equal(made.exercises.length, 16);
    made.exercises.forEach((e, i) => assert.equal(e.sets[0]!.duration_seconds, i % 2 === 0 ? run : [1, 9].includes(i) ? erg : null, `${format} exercise ${i}`));
    assert.deepEqual([made.exercises[3]!.sets[0]!.distance_meters, made.exercises[7]!.sets[0]!.distance_meters], [{ F: 50, H: 25, Q: 12 }[format], { F: 80, H: 40, Q: 20 }[format]]);
  }
});
test('core own: a routine from before has no times and keeps its fingerprint, and the time is checked when it is read back', () => {
  const p = buildPlan({ division: 'MO', format: 'F', minutes: 90, gear: NO_SLED, runMode: 'treadmill' }), before = buildRoutine(p, MAPPING, 'aaaaaaaaaa').routine.exercises, now = buildRoutine(p, MAPPING, 'aaaaaaaaaa', {}, true).routine.exercises;
  assert.ok(before.every((e) => e.sets[0]!.duration_seconds === null)); assert.notEqual(routineContent(p, MAPPING), routineContent(p, MAPPING, {}, true));
  assert.deepEqual(verifyRoutine(p, MAPPING, {}, { exercises: now as unknown as SavedExercise[] }, true).changed, []); assert.equal(verifyRoutine(p, MAPPING, {}, { exercises: before as unknown as SavedExercise[] }, true).changed.length, 11);
});

// ---------------------------------------------------------------- what the athlete chose
test('core choices: the plan is put aside with its account and comes back, unless there is a newer one or a session on screen', () => {
  const s = new Memory(), setup = { ...fresh().setup, division: 'MO', gear: ['sledTreadmill', 'sandbag', 'cable'], swaps: { 4: 'brp' } } as Draft['setup'], mine: Draft = { ...fresh(setup, { cbr: { load: '45', machine: 'gym', value: '50', rpe: '8' } }), chose: true, owner: 'A', pace: { min: '5', sec: '10' } };
  const left = leave(s, mine, T0); assert.deepEqual(left, fresh()); assert.deepEqual([claim(s, left, 'B', T0).setup, s.length], [fresh().setup, 1]);
  const raced1 = claim(s, { ...left, log: raced([100]) }, 'A', T0); assert.deepEqual([raced1.setup, s.length], [fresh().setup, 1], 'a session that is being done does not change');
  const back = claim(s, left, 'A', T0); assert.deepEqual([back.setup, back.chose, back.pace, back.fields, s.length], [setup, true, mine.pace, { cbr: { load: '45' } }, 0], 'the name of a machine and what was done are not kept');
  leave(s, mine, T0); const other = { ...left, chose: true }; assert.deepEqual([claim(s, other, 'A', T0).setup, s.length], [fresh().setup, 0], 'the newer one is on screen'); leave(s, left, T0); assert.equal(s.length, 0);
  const old = (gear: string[]) => { const { chose: _, ...d } = { ...fresh({ ...fresh().setup, gear } as Draft['setup']), at: T0 }; return parse(JSON.stringify(d))!.chose; }; assert.deepEqual([old([...fresh().setup.gear].reverse()), old(['cable'])], [false, true]);
});
test('core choices: each exercise in place of another and each blank load is named, and nothing else', () => {
  const d = { ...fresh({ ...fresh().setup, division: 'MO', format: 'F' }) }, of = (x: Draft) => toCheck(x, planOf(x.setup)).map((c) => [c.station, c.name, c.load, /You chose/.test(c.why.join())]);
  assert.deepEqual(of(d), [[2, 'Goblet Squat', 'gsq', false], [3, 'Seated Cable Row', 'cbr', false], [7, 'Dumbbell Walking Lunges', 'dwl', false]]);
  assert.deepEqual(of({ ...d, setup: { ...d.setup, gear: [...d.setup.gear, 'sledTreadmill', 'sandbag'], swaps: { 3: 'dbr' } }, fields: { dbr: { load: '20' }, sbl: { load: '' } } }), [[2, 'Treadmill Sled Push', null, false], [3, 'Dumbbell Row', null, true], [7, 'Sandbag Lunges', 'sbl', false]]);
});
test('core choices: what is read back is compared field by field', () => {
  const plan = planOf({ ...fresh().setup, division: 'MO', format: 'F', gear: NO_SLED as any }), sent = buildRoutine(plan, MAPPING, 'routinea01', { 3: 45 }, true).routine.exercises, check = (i: number, change: object) => verifyRoutine(plan, MAPPING, { 3: 45 }, { exercises: sent.map((e, j) => (j === i ? { ...e, sets: [{ ...e.sets[0], ...change }] } : e)) as any }, true).changed;
  assert.deepEqual(check(0, {}), []); for (const [i, change] of [[0, { distance_meters: 999 }], [0, { duration_seconds: null }], [5, { reps: 59 }], [5, { weight_kg: null }]] as const) assert.equal(check(i, change).length, 1, JSON.stringify(change));
});

// ---------------------------------------------------------------- exercises of the athlete's own
const add = (b: Browser, s: any, code = 'tsp', more: object = {}) => b.post('/api/exercises', s, { account: s.account, confirmed: true, code, ...more });
test('core own: five requests at once add one exercise, and every later one gets the same', async () => {
  const b = new Browser(), s = await b.connect(), all = await Promise.all([1, 2, 3, 4, 5].map(() => add(b, s)));
  assert.equal(b.mock.added().length, 1); assert.ok(all.every((r) => [200, 201].includes(r.res.status) || r.body.error === 'pending'));
  const again = await add(b, s); assert.deepEqual([again.res.status, again.body.template?.id, b.mock.added().length], [200, 'own-1', 1]);
  assert.deepEqual(b.mock.added()[0], { title: 'Treadmill Sled Push', exercise_type: 'short_distance_weight', equipment_category: 'machine', muscle_group: 'quadriceps', other_muscles: ['glutes', 'calves'] });
  // One that the athlete added by hand is not in our register. The list is what knows it.
  const c = new Browser(), t = await c.connect(); c.mock.hasOwn(); assert.deepEqual([(await add(c, t)).res.status, c.mock.added().length], [200, 0], 'one that was there is added again');
});
test('core own: two routines in a row with the treadmill push add it once, and both have their 16 exercises', async () => {
  assert.match(readFileSync('wrangler.jsonc', 'utf8'), /^  "vars": \{ "HEVY_ADDS_EXERCISES": "yes" \}/m, 'it is off in production');
  const b = new Browser(), s = await b.connect(), plan = { division: 'MO', format: 'F', minutes: 90, gear: NO_SLED, runMode: 'treadmill' } as const;
  for (const id of ['routinea01', 'routinea02']) {
    const push = (await add(b, s, 'tsp')).body.template, jumps = (await add(b, s, 'bbj')).body.template, mapping = { ...MAPPING, stations: { ...MAPPING.stations, 2: push, 4: jumps } };
    assert.equal((await b.post('/api/routines', s, { account: s.account, confirmed: true, id, plan, mapping, timed: true })).res.status, 201); b.time += 300_000;
  }
  assert.deepEqual(b.mock.own.map((x: any) => [x.title, x.type]), [['Treadmill Sled Push', 'short_distance_weight'], ['Burpee Broad Jumps (metres)', 'short_distance_weight']]); assert.equal(b.mock.added().length, 2);
  for (const r of b.mock.routines) { assert.equal(r.exercises.length, 16); assert.doesNotMatch(r.title, /incomplete/); assert.deepEqual([r.exercises[3].exercise_template_id, r.exercises[3].sets[0].distance_meters, r.exercises[7].exercise_template_id, r.exercises[7].sets[0].distance_meters], ['own-1', 50, 'own-2', 80]); }
});
test('core own: a lost answer is looked up, and only two minutes later can it be tried again', async () => {
  const b = new Browser(), s = await b.connect(); b.mock.listsOwn = false; b.mock.fault = 'drop_after'; assert.equal((await add(b, s)).body.error, 'unknown_outcome'); b.mock.fault = null; b.mock.listsOwn = true;
  const [x] = b.mock.own.splice(0); let r = await add(b, s); assert.deepEqual([r.res.status, r.body.error], [409, 'pending']); assert.ok(r.body.waitS > 0 && r.body.waitS <= 120);
  b.mock.own.push(x); r = await add(b, s); assert.deepEqual([r.res.status, r.body.template?.id, b.mock.added().length], [200, x.id, 1]);
  b.mock.own = []; b.time += 119_000; assert.equal((await add(b, s)).body.error, 'pending'); b.time += 2_000; assert.equal((await add(b, s)).res.status, 201); assert.deepEqual([b.mock.own.length, b.mock.added().length], [1, 2]);
  b.mock.own = []; b.time += 121_000; assert.equal((await add(b, s)).res.status, 201, 'one that the athlete deleted in Hevy'); assert.equal(b.mock.added().length, 3);
});
test('core own: an answer of success means created, whatever its body, also when the list is late', async () => {
  for (const as of ['text', 'quoted', 'object', 'number', 'empty', 'html'] as const) {
    const b = new Browser(), s = await b.connect(); b.mock.createdAs = as; b.mock.createdStatus = 201;
    const r = await add(b, s); assert.deepEqual([r.res.status, r.body.template?.id, r.body.template?.type], [201, 'own-1', 'short_distance_weight'], as); assert.equal((await add(b, s)).body.template?.id, 'own-1'); assert.equal(b.mock.added().length, 1);
  }
  const b = new Browser(), s = await b.connect(); b.mock.listsOwn = false;
  assert.equal((await add(b, s)).body.template?.id, 'own-1'); b.time += 600_000; assert.equal((await add(b, s)).body.template?.id, 'own-1', 'its id is in the register'); assert.equal(b.mock.added().length, 1);
  b.mock.own = []; assert.equal((await add(b, s)).res.status, 201, 'deleted in Hevy'); assert.equal(b.mock.added().length, 2);
  const c = new Browser(), t = await c.connect(); c.mock.listsOwn = false; c.mock.createdAs = 'empty'; assert.equal((await add(c, t)).body.error, 'pending'); c.mock.listsOwn = true; assert.equal((await add(c, t)).body.template?.id, 'own-1'); assert.equal(c.mock.added().length, 1);
});
test('core own: what Hevy answered is said as a status and a shape, and never its contents', async () => {
  const b = new Browser(), s = await b.connect(); let r = await add(b, s); const line = (start: string): string => r.body.seen?.find((x: string) => x.startsWith(start)) ?? '';
  assert.match(line('list:'), /^list: \d+ exercises, 0 of your own, 0 with this name$/); assert.equal(line('create:'), 'create: 200, text/plain, not JSON, text of 5 characters that looks like an id'); assert.match(line('read by id:'), /^read by id: 200, application\/json, JSON, \{id: text of 5 characters, title: /);
  const c = new Browser(), t = await c.connect(); c.mock.createFails = 500; r = await add(c, t); assert.deepEqual([r.res.status, r.body.error], [502, 'unknown_outcome']);
  assert.equal(line('create:'), 'create: 500, application/json, JSON, {error: "Internal error", message: "Failed for … …"}'); assert.equal(c.mock.own.length, 0);
  c.mock.createFails = 400; c.time += 121_000; r = await add(c, t); assert.equal(r.body.error, 'invalid'); assert.match(line('create:'), /^create: 400/);
  c.mock.createFails = null; c.mock.canAddExercises = false; r = await add(c, t); assert.equal(r.body.error, 'forbidden'); assert.match(line('create:'), /^create: 403.*insufficient_scope/);
  assert.equal(described(200, null, ''), '200, no type, empty'); assert.doesNotMatch(described(500, 'text/html', 'Bearer abc of ana@example.com'), /abc|ana/); assert.doesNotMatch(described(500, 'application/json', JSON.stringify({ message: 'see https://x.test/?code=abc for ana@example.com', user: 'ana' })), /abc|ana|x\.test/);
});
test('core own: one with our name and another type is not copied', async () => {
  const b = new Browser(), s = await b.connect(); await add(b, s); b.mock.own[0].type = 'weight_reps'; const r = await add(b, s); assert.deepEqual([r.res.status, r.body.error, b.mock.added().length], [409, 'exercise_type', 1]); assert.match((r.body.seen ?? []).join(), /1 with this name \(weight_reps, your own\)/);
});
test('core own: the exercise that Hevy is late to list goes in the routine of the same save, and it is added once', async () => {
  // The real case of 2 January 2027: Hevy added Kettlebell Walking Lunges, the look just after did not find it, and the routine was not created.
  for (const [as, fault, reads] of [['text', null, 99], ['empty', null, 3], ['text', 'drop_after', 1]] as const) {
    const b = new Browser(), s = await b.connect(), what = `${as}, ${fault}`; b.mock.listsLate = reads; b.mock.createdAs = as; b.mock.fault = fault;
    const r = await add(b, s, 'kwl'); b.mock.fault = null; assert.deepEqual([r.res.status, r.body.template?.id, r.body.template?.title], [201, 'own-1', 'Kettlebell Walking Lunges'], what);
    assert.equal(b.waited, reads === 99 ? 0 : 1000 * [1, 2, 4, 7].slice(0, reads + 1).reduce((x, y) => x + y, 0), what);
    const plan = { division: 'MO', format: 'F', minutes: 90, gear: NO_SLED, runMode: 'treadmill', swaps: { 7: 'kwl' } }, jumps = (await add(b, s, 'bbj')).body.template, { swaps, ...input } = plan;
    b.mock.listsLate = 0; const push = (await add(b, s, 'tsp')).body.template;
    const saved = await b.post('/api/routines', s, { account: s.account, confirmed: true, id: 'routinea01', plan: { ...input, swaps }, mapping: { ...MAPPING, stations: { ...MAPPING.stations, 2: push, 4: jumps, 7: r.body.template } }, loads: { 7: 20 }, timed: true });
    assert.equal(saved.res.status, 201, JSON.stringify(saved.body)); const e = b.mock.routines[0].exercises; assert.deepEqual([e.length, e[13].exercise_template_id, e[13].sets[0].distance_meters, e[13].sets[0].weight_kg], [16, 'own-1', 100, 20]);
    assert.equal(b.mock.added().filter((x: any) => x.title === 'Kettlebell Walking Lunges').length, 1, 'added twice');
  }
});
test('core own: a failure or a doubt always says which check it did not pass', async () => {
  const failed = (r: any): string => (r.body.seen ?? []).filter((x: string) => /^check that failed/.test(x)).join('; ');
  const b = new Browser(), s = await b.connect(); assert.equal(failed(await add(b, s)), '');
  const c = new Browser(), t = await c.connect(); c.mock.listsOwn = false; const late = await add(c, t); assert.equal(failed(late), ''); assert.equal(late.res.status, 201, 'the routine waited for the list');
  const d = new Browser(), u = await d.connect(); d.mock.listsOwn = false; d.mock.createdAs = 'empty'; assert.match(failed(await add(d, u)), /looked for it in the list 4 more times in 14 s, and it is not there; check that failed: Hevy accepted it without an id that can be read/); d.time += 5000; assert.match(failed(await add(d, u)), /asked for 5 s before \(Hevy accepted it\), and not in the list/);
  const e = new Browser(), v = await e.connect(); e.mock.createFails = 500; assert.match(failed(await add(e, v)), /creating it \(unknown_outcome\)/); e.time += 5000; assert.match(failed(await add(e, v)), /without a clear answer/);
  const f = new Browser(), w = await f.connect(); f.mock.read = () => 'x'; assert.match(failed(await add(f, w)), /reading the list \(unreadable\)/); f.mock.read = null; f.ledger.down = true; const r = await add(f, w); assert.deepEqual([r.res.status, r.body.error], [503, 'register_down']); assert.match(failed(r), /the register of Roxcost/);
});
test('core own: without the whole list nothing is added, and a refusal says which one it was', async () => {
  const b = new Browser(), s = await b.connect();
  for (const bad of [{}, { page: 1, page_count: 1 }, { page: 2, page_count: 2, exercise_templates: [] }, { page: 1, page_count: 2, exercise_templates: [] }, { page: 1, page_count: 1, exercise_templates: [{ id: 'x' }] }, { page: 1, page_count: 999, exercise_templates: [] }]) { b.mock.read = (c) => (c.path === '/v1/exercise_templates' ? bad : undefined); assert.equal((await add(b, s)).body.error, 'unreadable'); }
  // An empty page in the middle, with the rest in order.
  b.mock.read = (c, x) => (c.path === '/v1/exercise_templates' ? { page: c.page, page_count: 2, exercise_templates: c.page === 1 ? [] : x.exercise_templates } : undefined); assert.equal((await add(b, s)).body.error, 'unreadable');
  b.mock.read = null; assert.equal(b.mock.added().length, 0);
  b.mock.canAddExercises = false; assert.deepEqual([(await add(b, s)).body.error], ['forbidden']); b.mock.canAddExercises = true; b.mock.exerciseLimit = 0; assert.equal((await add(b, s)).body.error, 'exercise_limit'); b.mock.exerciseLimit = 7;
  assert.equal((await add(b, s)).res.status, 201, 'a refusal proves that nothing was added');
});
test('core own: only a code of ours, confirmed, from our page and for the same account', async () => {
  const b = new Browser(), s = await b.connect();
  delete b.env.HEVY_ADDS_EXERCISES; assert.deepEqual([(await add(b, s)).body.error, (await b.go('/api/session')).body.adds], ['forbidden', false]); b.env.HEVY_ADDS_EXERCISES = 'yes';
  for (const [code, more] of [['gsq', {}], ['toString', {}], ['tsp', { confirmed: false }], ['tsp', { title: 'x' }]] as const) assert.equal((await add(b, s, code, more)).res.status, 422);
  assert.equal((await add(b, s, 'tsp', { account: 'other' })).res.status, 409); assert.equal((await add(b, { ...s, csrf: 'x' })).res.status, 403); b.ledger.down = true; assert.equal((await add(b, s)).res.status, 503); assert.equal(b.mock.added().length, 0);
  // The name that stands for one not created yet is not an id, so it never gets to Hevy.
  b.ledger.down = false; const p = { division: 'MO', format: 'F', minutes: 90, gear: NO_SLED, runMode: 'treadmill' }, op = { account: s.account, confirmed: true, id: 'routinea01', plan: p, mapping: { ...MAPPING, stations: { ...MAPPING.stations, 2: toBeMade('tsp', ownExercise('tsp')!) } }, timed: true };
  assert.equal((await b.post('/api/routines', s, op)).res.status, 422); assert.equal((await b.post('/api/routines', s, { ...op, timed: 'yes', mapping: MAPPING })).res.status, 422); assert.equal((await b.post('/api/routines', s, { ...op, mapping: MAPPING })).res.status, 201); assert.equal(b.mock.routines[0].exercises[0].sets[0].duration_seconds, 330);
});
