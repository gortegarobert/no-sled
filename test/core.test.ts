// The first audit of the product (commit a42e215) in the engine and in what the browser keeps. The same
// findings, with the steps of the report and in a real browser, are in scripts/core-flows.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoutine, buildWorkout, matchOption, matchTemplate, RUN_TITLES, readWorkout, routineGaps, verifyRoutine, type Mapping, type SavedExercise } from '../src/core/hevy.ts';
import { analyse } from '../src/core/netblock.ts';
import { proposeNext } from '../src/core/next.ts';
import { buildPlan, type Plan } from '../src/core/plan.ts';
import { DIVISIONS, FORMATS, STATIONS } from '../src/core/rules.ts';
import { routineEvidence, type SavedRoutine } from '../src/core/reconcile.ts';
import { activeS, elapsedS, type SessionRecord } from '../src/core/segments.ts';
import { ALL_GEAR, OPTIONS, type Gear } from '../src/core/stations.ts';
import { MIN_TAP_GAP_MS, newLog, next, parseLog, pause, readClock, resume, start, stop, toSplits, undo, type RaceLog, type Result } from '../src/core/timer.ts';
import { AFTER, BEFORE, compared } from '../src/web/example.ts';
import { again, claim, fresh, leave, loadsOf, planOf, recordOf, release, type Draft } from '../src/web/session.ts';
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
  const a = claim(s, b, 'A', T0); assert.deepEqual([a.owner, a.log, a.routine!.id], ['A', null, 'routinea01']);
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
  assert.equal(claim(s, left, 'B', T0).routine, null); assert.equal(claim(s, left, 'A', T0).routine!.id, 'routinea01');
  s.full = true; const kept = leave(s, trained('sessiona01', { owner: 'A', workout: saved, routine: pendingRoutine('routinea01') }), T0); assert.deepEqual([kept.log, kept.owner, kept.routine!.id], [null, 'A', 'routinea01'], 'without room, the only trace of the routine was dropped');
});

// ---------------------------------------------------------------- A3
const NO_SLED = ALL_GEAR.filter((g) => g !== 'sled');
const ROWER: Gear[] = ['rowerg', 'wallball', 'space', 'treadmill', 'kettlebells', 'cable'];
const timed = (seconds: number, id: string, at: number, fields: Draft['fields'] = {}): SessionRecord => {
  const l = raced([150, 12, seconds, 12, 150], id), d = { ...fresh(), log: l, fields }; d.setup = { ...d.setup, gear: ROWER }; return { ...recordOf(d), startedAt: recordOf(d).startedAt + at };
};
test('core A3 work by time is what the station took, in the record, the description and the exercise', () => {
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
