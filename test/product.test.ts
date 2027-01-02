// The product without a browser: what a session is, what is kept, what is said, and what goes to Hevy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { buildRoutine, buildWorkout, canHold, matchOption, readWorkout } from '../src/core/hevy.ts';
import { analyse } from '../src/core/netblock.ts';
import { proposeNext } from '../src/core/next.ts';
import { ALL_GEAR, OPTIONS, optionByCode, type Gear } from '../src/core/stations.ts';
import { activeS, elapsedS, isPartial } from '../src/core/segments.ts';
import { newLog, next, pause, resume, start, stop, undo, type RaceLog } from '../src/core/timer.ts';
import { AFTER, BEFORE, compared } from '../src/web/example.ts';
import { KEEP_MS, again, canStart, claim, fresh, isLocked, leave, loadsOf, paceOf, parse, performed, planOf, read, recordOf, segmentName, stageOf, sweep, unresolved, write, type Draft } from '../src/web/session.ts';
import * as V from '../src/web/views.ts';
import { CATALOGUE, MAPPING, T, session } from './helpers.ts';
import { REAL } from './real-catalogue.ts';

class Memory implements Storage {
  m = new Map<string, string>(); full = false;
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { if (this.full) throw new Error('full'); this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}
const T0 = 1_798_000_000_000, DAY = 86_400_000;
/** A race with one tap after each of these seconds. */
function raced(seconds: readonly number[], log: RaceLog = newLog('bbbbbbbbbb')): RaceLog {
  let at = T0, l = start(log, at).log;
  for (const s of seconds) l = next(l, (at += s * 1000)).log;
  return l;
}
const gym = (gear: Gear[], more: Partial<Draft> = {}): Draft => { const d = fresh(); return { ...d, setup: { ...d.setup, division: 'MO', gear }, ...more }; };
const NO_SLED = ALL_GEAR.filter((g) => g !== 'sled');

test('product: 31 taps are 31 times, and the record survives the trip to Hevy', () => {
  const d = gym(NO_SLED, { log: raced(AFTER.splits as number[]) }), r = recordOf(d);
  assert.deepEqual(r.splits, AFTER.splits); assert.equal(stageOf(d, T0 + DAY), 'result'); assert.equal(activeS(r), activeS(AFTER));
  const back = readWorkout({ id: 'w', ...buildWorkout(r, MAPPING).workout } as any);
  assert.ok(back.ok); assert.deepEqual(back.record, r);
});
test('product: pauses and undo do not change what was trained', () => {
  let l = raced([100, 10]);
  l = pause(l, T0 + 120_000).log; l = resume(l, T0 + 420_000).log; l = next(l, T0 + 430_000).log;
  l = undo(l, T0 + 435_000).log; l = next(l, T0 + 440_000).log; l = stop(pause(l, T0 + 441_000).log, T0 + 442_000).log;
  const r = recordOf(gym(NO_SLED, { log: l }));
  assert.deepEqual(r.splits.slice(0, 4), [100, 10, 30, null]); assert.ok(isPartial(r)); assert.ok(r.pausedS >= 300);
  assert.equal(r.stations.filter(Boolean).length, 1, 'work that was not reached is not logged');
});
test('product: a station without an option is not work, and the session says it is partial', () => {
  const d = gym(['skierg', 'treadmill']), p = planOf(d.setup), none = p.stations.filter((s) => !s.option);
  assert.ok(none.length > 0 && canStart(p)); assert.match(V.plannedAll(p, {}), /the session will be partial/);
  const r = recordOf({ ...d, log: raced(AFTER.splits as number[]) }), n = none[0]!.station;
  assert.equal(r.stations[n - 1], null); assert.ok(isPartial(r));
  assert.equal(elapsedS(r), AFTER.splits.reduce((a, b) => a! + b!, 0), 'the end of the session does not move');
});
test('product: what was typed is checked, and nothing is filled in for the athlete', () => {
  const tsp = optionByCode('tsp')!, cbr = optionByCode('cbr')!, plan = { value: 25, loadKg: null };
  assert.deepEqual(performed(tsp, plan), { code: 'tsp', unit: 'm', value: 25, loadKg: null, level: null, machine: null, rpe: null });
  assert.deepEqual([performed(tsp, plan, { level: '8,5', machine: 'gym a' }).level, performed(tsp, plan, { machine: 'gym a' }).machine], [8.5, 'GYM-A']);
  assert.equal(performed(cbr, { value: 30, loadKg: null }, { load: '' }).loadKg, null);
  for (const [o, f] of [[tsp, { value: 'x' }], [tsp, { value: '' }], [tsp, { value: '0' }], [cbr, { value: '30.5' }], [cbr, { load: '45.55' }], [cbr, { load: '900' }], [tsp, { level: '-1' }]] as const) assert.throws(() => performed(o, plan, f), /^TypeError: Station \d, /, JSON.stringify(f));
});
test('product: a correction only touches a time that exists, and it is disclosed', () => {
  const d = gym(NO_SLED, { log: raced(AFTER.splits as number[]), edits: { 0: 140 } }), r = recordOf(d);
  assert.deepEqual([r.splits[0], r.edited], [140, [0]]); assert.match(buildWorkout(r, MAPPING).workout.description, /1 split corrected by hand/);
  const cut = recordOf(gym(NO_SLED, { log: stop(pause(raced([100]), T0 + 101_000).log, T0 + 102_000).log, edits: { 9: 50 } }));
  assert.deepEqual([cut.splits[9], cut.edited], [null, []]);
});
test('product: a swap goes with its gear, and never takes the load of another exercise', () => {
  const d = gym(NO_SLED); d.setup.swaps = { 2: 'gsq' }; d.fields = { tsp: { level: '8' }, gsq: { load: '20' } };
  assert.equal(planOf(d.setup).stations[1]!.option!.code, 'gsq'); assert.equal(loadsOf(d, planOf(d.setup))[2], 20);
  d.setup.gear = d.setup.gear.filter((g) => g !== 'kettlebells' && g !== 'dumbbells');
  assert.doesNotThrow(() => planOf(d.setup)); assert.equal(planOf(d.setup).stations[1]!.option!.code, 'tsp'); assert.equal(loadsOf(d, planOf(d.setup))[2], undefined, 'a level sent as a load');
});
test('product: the next session keeps the plan, and not what was done', () => {
  const routine = { state: { s: 'pending', kind: 'routine', id: 'r', at: 1, checked: 0 }, id: 'r' } as any;
  const d = { ...gym(NO_SLED, { owner: 'A', log: raced([1]), edits: { 0: 9 }, routine }), fields: { tsp: { value: '20', rpe: '8', level: '8', machine: 'X' } } }, n = again(d);
  assert.deepEqual([n.log, n.edits, n.workout, n.fields, n.owner], [null, {}, null, { tsp: { level: '8', machine: 'X' } }, 'A']);
  assert.equal(n.routine, routine, 'a save without an answer was dropped');
});

test('pace: blank is our assumption, and what cannot be a pace is explained and not used', () => {
  assert.deepEqual(paceOf({ min: '', sec: ' ' }), {}); assert.deepEqual([paceOf({ min: '4', sec: '' }).s, paceOf({ min: '4', sec: '45' }).s, paceOf({ min: '15', sec: '0' }).s, paceOf({ min: '2', sec: '00' }).s], [240, 285, 900, 120]);
  for (const [min, sec] of [['1', '59'], ['15', '1'], ['4', '60'], ['x', '0'], ['', '30'], ['4.5', ''], ['-4', '0']] as const) { const r = paceOf({ min, sec }); assert.equal(r.s, undefined, `${min}:${sec}`); assert.match(r.why!, /from 2:00 to 15:00.*uses 5:30/); }
});
test('pace: it stays with the next session, and damaged storage only loses the pace', () => {
  const d = { ...gym(NO_SLED, { log: raced([100]) }), at: T0, pace: { min: '4', sec: '45' } };
  assert.deepEqual(again(d).pace, d.pace); assert.deepEqual(parse(JSON.stringify(d)), d);
  const { pace: _, ...old } = d;
  for (const x of [old, { ...d, pace: null }, { ...d, pace: { min: 4 } }]) { const r = parse(JSON.stringify(x))!; assert.deepEqual([r.pace, r.log], [{ min: '', sec: '' }, d.log]); }
  assert.deepEqual(planOf(d.setup, 285).stations, planOf(d.setup).stations);
});
test('words: the estimate says its parts and the pace, and whose pace it is', () => {
  const s = gym(NO_SLED).setup, text = (pace?: number) => V.fit(planOf(s, pace)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(text(), /Runs, 4 km at 5:30\/km 22:00 Stations \d+:\d\d Transitions, 15 of 20 s 5:00 Estimated total \d+:\d\d 5:30\/km is our assumption/);
  assert.match(text(285), /Runs, 4 km at 4:45\/km 19:00 .*4:45\/km is the pace you gave/);
  assert.match(text(), /About \d+ min of 60/); assert.match(text(600), /It does not fit/);
});
// ------------------------------------------------------------------ one session on its own
const flat = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const alone = (r: typeof AFTER, known = false) => flat(V.baseline(analyse(r, []), r, known));
test('baseline: every block with its station, its Roxzone, the next run and the total, without an account', () => {
  const text = alone(AFTER), t = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  for (const b of analyse(AFTER, []).blocks) assert.ok(text.includes(`Block ${t(b.block!.totalS)} Station ${t(b.block!.stationS)} Roxzone ${t(b.block!.transitionS)}${b.block!.nextRunS === null ? '' : ` Next run ${t(b.block!.nextRunS)}`}`), `station ${b.station}: ${text}`);
  assert.equal(text.match(/Next run /g)!.length, 7); assert.match(text, /Run 1, 2:25, comes before the first block/);
  assert.match(text, /Treadmill Sled Push .*In place of Sled Push\. It is not the race station/);
});
test('baseline: one session blames nothing and compares nothing', () => {
  for (const known of [false, true]) { const text = alone(AFTER, known); assert.match(text, /this is your baseline/i); assert.match(text, /not why/); assert.doesNotMatch(text, /faster|slower|\bcost|because|biggest|lost|First session/i); }
  assert.doesNotMatch(alone(AFTER), /before it in Hevy/, 'nobody has looked in Hevy'); assert.match(alone(AFTER, true), /Nothing equal before it in Hevy/);
});
test('baseline: what was not completed has no total, and what is missing to compare it is said', () => {
  const cut = { ...AFTER, splits: AFTER.splits.map((s, i) => (i < 8 ? s : null)), stations: AFTER.stations.map((s, i) => (i < 2 ? s : null)), edited: [2] }, text = alone(cut);
  assert.match(text, /Block 5:\d\d .*No block Station 1:18 Roxzone 0:24 Next run No time/); assert.match(text, /Not completed this time/); assert.match(text, /corrected by hand/);
  const blank = structuredClone(AFTER); blank.stations[1]!.level = null; assert.match(alone(blank), /add the machine level/);
});
test('example: its details cannot be confused with those of the athlete on the same page', () => {
  const html = V.blocks(compared(), AFTER, 'example', false); assert.doesNotMatch(html, /\byour\b/i); assert.ok(html.match(/<details id="/g)!.length > 1); assert.doesNotMatch(html, /<details id="b-/);
});

// ------------------------------------------------------------------ what the browser keeps
const saved = (s: string) => ({ state: { s, kind: 'workout', id: 'a', hevyId: 'w', at: 1, checked: 0, why: 'x' }, record: session(), mapping: MAPPING }) as any;
test('kept: one that nobody owns goes to whoever connects, and one with an owner only to its own', () => {
  const s = new Memory(), mine = gym(NO_SLED, { log: raced([100]) });
  const a = claim(s, mine, 'A', T0); assert.deepEqual([a.owner, a.log], ['A', mine.log]);
  const b = claim(s, a, 'B', T0); assert.deepEqual([b.owner, b.log], ['B', null]);
  const back = claim(s, b, 'A', T0); assert.deepEqual(back.log, mine.log); assert.equal(s.length, 0, 'a copy stays behind');
  s.full = true; assert.throws(() => claim(s, a, 'B', T0), /not stored/, 'the session would be lost');
});
test('kept: Disconnect removes what Hevy already has, and keeps what it does not', () => {
  const log = raced([100]), d = gym(NO_SLED, { owner: 'A', log, picks: { tsp: T('X', 'X', 'weight_reps') } });
  const s = new Memory(); assert.deepEqual(leave(s, { ...d, workout: saved('saved') }, T0), fresh());
  for (const x of [d, { ...d, workout: saved('pending') }, { ...d, workout: saved('rejected') }]) { const l = leave(s, x, T0); assert.deepEqual([l.log, l.owner, l.picks], [log, 'A', {}]); }
  assert.ok(unresolved({ ...d, workout: saved('pending') })); assert.ok(isLocked({ ...d, workout: saved('pending') })); assert.ok(!isLocked({ ...d, workout: saved('rejected') }));
});
test('kept: damaged, blocked and old storage', () => {
  const s = new Memory(), d = { ...gym(NO_SLED, { log: raced([100]) }), at: T0 };
  assert.ok(write(s, d)); assert.deepEqual(read(s), d);
  for (const bad of [null, 'x', '{}', '{"v":2}', JSON.stringify({ ...d, log: { ev: 3 } }), JSON.stringify({ ...d, setup: null })]) assert.equal(parse(bad), null, String(bad).slice(0, 30));
  s.setItem('ns_race.A', JSON.stringify(d)); s.setItem('other', 'x');
  sweep(s, T0 + KEEP_MS - 1); assert.equal(s.length, 3); sweep(s, T0 + KEEP_MS + 1); assert.deepEqual([...s.m.keys()], ['other']);
  s.full = true; assert.equal(write(s, d), false);
  const no = new Proxy(s, { get() { throw new Error('blocked'); } }); assert.deepEqual([read(no), write(no, d)], [null, false]); sweep(no, T0);
});

// ------------------------------------------------------------------ what it says
test('words: no substitute is presented as the race, or as equal to its weight', () => {
  for (const o of OPTIONS.filter((o) => o.basis !== 'race')) {
    const text = V.standing(o);
    assert.match(text, /^In place of /, o.code); assert.doesNotMatch(text.replace(/Not equal to race weight/g, ''), /equal|equivalent|same as|converts?/i, o.code);
  }
  assert.match(V.standing(optionByCode('tsp')!), /Not equal to race weight/);
});
test('words: with nothing equal before, no figure is given', () => {
  const other = structuredClone(BEFORE); for (const s of other.stations) if (s) s.value += 1;
  const a = analyse(AFTER, [{ ...other, id: 'cccccccccc' }]);
  assert.equal(V.headline(a), 'Nothing equal before it to compare with'); assert.doesNotMatch(V.blocks(a, AFTER), /faster|slower/);
  assert.match(V.blocks(a, AFTER), /another amount of work here last time\. Not compared/);
  assert.match(V.blocks(analyse(BEFORE, []), BEFORE), /First session of this kind/); assert.equal(proposeNext(BEFORE, analyse(BEFORE, [])).kind, 'repeat');
});
test('words: a comparison names the exercise that was really done, and the session it is against', () => {
  const a = analyse(AFTER, [BEFORE]), t = V.blocks(a, AFTER).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(t, /8s faster on the push.*15s slower on the next run.*7s slower overall/); assert.match(t, /Done with Treadmill Sled Push, in both sessions\. It is not the race station/); assert.match(t, /Compared with \d+ \w+ \d{4}/);
});
test('words: text of the athlete and of Hevy cannot become HTML', () => {
  const p = planOf(gym(NO_SLED).setup), bad = '"><img src=x>';
  for (const html of [V.plannedAll(p, { tsp: { level: bad, machine: bad } }), V.did(p.stations[1]!, { value: bad }), V.pick('k', bad, null, T(bad, bad, 'weight_reps'), [T(bad, bad, 'weight_reps')], [])]) assert.doesNotMatch(html, /<img/);
});
test('demo: the script of the home page cannot reach Hevy or store anything', () => {
  const code = buildSync({ entryPoints: ['src/web/home.ts'], bundle: true, write: false, format: 'esm' }).outputFiles[0]!.text;
  assert.doesNotMatch(code, /fetch\(|XMLHttpRequest|sendBeacon|\/api\/|localStorage|sessionStorage|indexedDB|cookie/);
});
test('segments: every one has a name, also where there is nothing to do', () => {
  const p = planOf(gym(['skierg', 'treadmill']).setup), names = Array.from({ length: 31 }, (_, i) => segmentName(i, p));
  assert.equal(new Set(names).size, 8 + 8 + 2); assert.ok(names.some((n) => /nothing to do/.test(n)));
});
test('the privacy page says what the product keeps, and for how long', () => {
  const page = readFileSync('src/web/privacy.html', 'utf8');
  assert.match(page, new RegExp(`session that did not change for ${KEEP_MS / DAY} days is deleted`));
});

// ------------------------------------------------------------------ the real exercise list
// Names and types that Hevy gave on 2 January 2027 (gate B). The ids are invented: the real ones are never stored here.
const EXACT: Record<string, string> = {
  ski: 'Ski Erg', sk5: 'Ski Erg', rw1: 'Rowing Machine', row: 'Rowing Machine', sap: 'Straight Arm Lat Pulldown (Cable)', bkp: 'Air Bike', bk5: 'Air Bike', spu: 'Sled Push', lpr: 'Leg Press (Machine)',
  gsq: 'Goblet Squat', dsq: 'Squat (Dumbbell)', bsq: 'Squat (Bodyweight)', sq8: 'Squat (Bodyweight)', spl: 'Sled Pull', cbr: 'Seated Cable Row - V Grip (Cable)', dbr: 'Dumbbell Row', brp: 'Burpee', kbs: 'Kettlebell Swing',
  fck: 'Farmers Walk', fcd: 'Farmers Walk', sbl: 'Walking Lunge (Sandbag)', dwl: 'Walking Lunge (Dumbbell)', drl: 'Reverse Lunge (Dumbbell)', brl: 'Reverse Lunge', wbl: 'Wall Ball', kth: 'Thruster (Kettlebell)', bbj: 'Burpee Broad Jumps',
};
test('real list: the same exercise is found, and for the rest nothing is chosen', () => {
  for (const o of OPTIONS) assert.equal(matchOption(o, REAL).exact?.title ?? null, EXACT[o.code] ?? null, o.code);
  const tsp = matchOption(optionByCode('tsp')!, REAL); assert.equal(tsp.exact, null, 'a sled on a treadmill is not a sled'); assert.ok(tsp.suggestions.every((t) => canHold(t, 'm')));
});
test('real list: without the same exercise the station is only in the description, and a pick is disclosed', () => {
  const r = recordOf(gym(NO_SLED, { log: raced(AFTER.splits as number[]) })); assert.equal(r.stations[1]!.code, 'tsp');
  const stations = Object.fromEntries(r.stations.map((s, i) => [i + 1, matchOption(optionByCode(s!.code)!, REAL).exact])), run = REAL.find((t) => t.title === 'Running')!;
  const none = buildWorkout(r, { run, stations }).workout;
  assert.match(none.description, /Treadmill Sled Push: 25 m.*not in the exercise list/); assert.ok(!none.exercises.some((e) => e.exercise_template_id === REAL.find((t) => t.title === 'Sled Push')!.id));
  const sled = REAL.find((t) => t.title === 'Sled Push')!, some = buildWorkout(r, { run, stations: { ...stations, 2: sled } }).workout;
  assert.match(some.description, /Treadmill Sled Push: 25 m.*in place of Sled Push.*logged under "Sled Push"/);
});
test('routine: another name is disclosed there too, and the same routine is still the same', () => {
  const p = planOf(gym(NO_SLED).setup), sled = CATALOGUE.find((t) => t.title === 'Sled Push')!, made = buildRoutine(p, { ...MAPPING, stations: { ...MAPPING.stations, 2: sled } }, 'aaaaaaaaaa', {}).routine;
  assert.match(JSON.stringify(made), /logged under \\"Sled Push/);
});
