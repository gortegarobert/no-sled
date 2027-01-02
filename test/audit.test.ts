// One test per finding of the external audit of commit 9cdf8e9, written against the same
// functions and endpoints that commit had. Each one failed there, except those marked "guard",
// which protect behaviour that was already right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkout, readWorkout, verifySaved, type SavedWorkout } from '../src/core/hevy.ts';
import { cleanMachine, decodeMarker, validateRecord } from '../src/core/marker.ts';
import { analyse } from '../src/core/netblock.ts';
import { proposeNext } from '../src/core/next.ts';
import { buildPlan } from '../src/core/plan.ts';
import { ALL_GEAR, type Gear } from '../src/core/stations.ts';
import { elapsedS, type Performed, type SessionRecord } from '../src/core/segments.ts';
import { newLog, next, pause, resume, start, toSplits, type RaceLog, type Result } from '../src/core/timer.ts';
import { Browser, ORIGIN } from './browser.ts';
import type { Fault } from './mock-hevy.ts';
import { MAPPING, session } from './helpers.ts';

const SLEDLESS = ALL_GEAR.filter((g) => g !== 'sled');
const ROUTINE = { id: 'k3f9aaaaaa', plan: { division: 'MO', format: 'H', minutes: 60, gear: SLEDLESS, runMode: 'treadmill' }, mapping: MAPPING };
const both = [
  { kind: 'workout', list: 'workouts', send: (b: Browser, s: any) => b.save(s) },
  { kind: 'routine', list: 'routines', send: (b: Browser, s: any) => b.post('/api/routines', s, { account: s.account, confirmed: true, ...ROUTINE }) },
] as const;
const again = async (b: Browser, code = 'code-a') => { b.jar.clear(); b.mock.used.clear(); return b.connect(code); };

// ---------------------------------------------------------------- A1
for (const { kind, list, send } of both) {
  test(`A1 ${kind}: two identical requests, one after the other, write once`, async () => {
    const b = new Browser(), s = await b.connect();
    await send(b, s); await send(b, s);
    assert.equal(b.mock[list].length, 1);
  });
  test(`A1 ${kind}: two identical requests at the same time write once`, async () => {
    const b = new Browser(), s = await b.connect();
    b.mock.latency = 20;
    await Promise.all([send(b, s), send(b, s), send(b, s)]);
    assert.equal(b.mock[list].length, 1);
  });
  test(`A1 ${kind}: after a lost answer, sending again does not write a second one`, async () => {
    for (const fault of ['drop_after', 'timeout', 'no_json'] as Fault[]) {
      const b = new Browser(), s = await b.connect();
      b.mock.fault = fault;
      await send(b, s);
      b.mock.fault = null;
      await send(b, s);
      assert.equal(b.mock[list].length, 1, String(fault));
    }
  });
  test(`A1 ${kind}: connecting again with the same account does not open the door to a copy`, async () => {
    const b = new Browser();
    b.mock.fault = 'drop_after';
    const first = await b.connect();
    await send(b, first);
    b.mock.fault = null;
    await send(b, await again(b));
    assert.equal(b.mock[list].length, 1);
  });
}
test('A1 workout: 30 later workouts do not hide the first one', async () => {
  const b = new Browser(), s = await b.connect();
  b.mock.fault = 'drop_after';
  await b.save(s);
  b.mock.fault = null;
  b.mock.addLater(30, session().startedAt);
  await b.save(s);
  assert.equal(b.mock.workouts.filter((w) => w.title.startsWith('No Sled')).length, 1);
});
test('A1 workout: a description cut by Hevy does not lead to a copy', async () => {
  const b = new Browser(), s = await b.connect();
  b.mock.descriptionLimit = 120;
  b.mock.fault = 'drop_after';
  await b.save(s);
  b.mock.fault = null;
  await b.save(s);
  assert.equal(b.mock.workouts.length, 1);
});
test('A1 guard: two different workouts, and the same one from another account, are all saved', async () => {
  const b = new Browser(), s = await b.connect();
  assert.equal((await b.save(s)).res.status, 201);
  assert.equal((await b.save(s, { record: session({ id: 'bbbbbbbbbb', day: 1 }) })).res.status, 201);
  const other = await again(b, 'code-b');
  assert.equal((await b.save(other)).res.status, 201);
  assert.deepEqual(b.mock.workouts.map((w) => w.user), ['user-a', 'user-a', 'user-b']);
});

// ---------------------------------------------------------------- A2
const rated = () => { const r = session(); r.stations = r.stations.map((s) => s && { ...s, rpe: 8.5 }); return r; };
const sent = buildWorkout(rated(), MAPPING);
type Edit = (w: SavedWorkout) => void;
const set = (w: SavedWorkout, i: number) => w.exercises[i]!.sets[0]!;
// Exercises 0, 2, 4... are runs. 1 ski, 3 push, 5 row (cable), 7 burpees, 9 row, 11 carry, 13 lunges, 15 wall balls.
const SPORTING: Record<string, Edit> = {
  'run distance 500 to 1,000 m': (w) => { set(w, 0).distance_meters = 1000; },
  'station distance': (w) => { set(w, 11).distance_meters = 200; },
  'weight': (w) => { set(w, 11).weight_kg = 32; },
  'repetitions': (w) => { set(w, 15).reps = 60; },
  'effort 8.5 to 6': (w) => { set(w, 1).rpe = 6; },
  'two runs swap their times': (w) => { [set(w, 2).duration_seconds, set(w, 4).duration_seconds] = [set(w, 4).duration_seconds, set(w, 2).duration_seconds]; },
  'run and station swap their times': (w) => { [set(w, 0).duration_seconds, set(w, 1).duration_seconds] = [set(w, 1).duration_seconds, set(w, 0).duration_seconds]; },
  'every exercise removed': (w) => { w.exercises = []; },
  'one exercise removed': (w) => { w.exercises.splice(3, 1); },
  'one exercise added': (w) => { w.exercises.push(structuredClone(w.exercises[15]!)); },
  'one exercise replaced': (w) => { w.exercises[3]!.exercise_template_id = 'MOCK-BENCH'; },
  'two exercises swap places': (w) => { const [a] = w.exercises.splice(1, 1); w.exercises.splice(3, 0, a!); },
  'set without a time added': (w) => { w.exercises[3]!.sets.push({ distance_meters: null, duration_seconds: null, reps: null, weight_kg: null, rpe: null }); },
  'set removed': (w) => { w.exercises[3]!.sets = []; },
  'start date invalid': (w) => { w.start_time = 'not a date'; },
  'end date invalid': (w) => { w.end_time = ''; },
};
// Splits that differ, so that swapping two of them changes something.
const splitsDiffer = sent.workout.exercises[2]!.sets[0]!.duration_seconds !== sent.workout.exercises[4]!.sets[0]!.duration_seconds;
for (const [what, edit] of Object.entries(SPORTING)) {
  test(`A2 edited in Hevy: ${what}`, () => {
    assert.ok(splitsDiffer);
    const w: SavedWorkout = structuredClone({ id: 'w1', ...sent.workout });
    edit(w);
    assert.equal(readWorkout(w).ok, false, 'must not count as history');
    assert.notDeepEqual(verifySaved(sent, w), [], 'must not be reported as identical');
  });
}
test('A2 guard: an untouched workout and a new title are accepted, and 12.5 m stays exact', () => {
  const quarter = session({ format: 'Q' });
  const w: SavedWorkout = structuredClone({ id: 'w1', ...buildWorkout(quarter, MAPPING).workout });
  w.title = 'Renamed in Hevy';
  const r = readWorkout(w);
  assert.ok(r.ok);
  assert.deepEqual(r.record, quarter);
  assert.equal(r.record.stations[1]!.value, 12.5);
  assert.equal(w.exercises[3]!.sets[0]!.distance_meters, 12);
});
test('A2 a cut second marker makes the description ambiguous', () => {
  const d = sent.workout.description, marker = d.slice(d.lastIndexOf('[NS'));
  assert.equal(readWorkout({ id: 'w1', ...sent.workout, description: `${d}\n${marker.slice(0, 60)}` }).ok, false);
  assert.equal(decodeMarker(d.slice(0, -20)).ok, false);
});

// ---------------------------------------------------------------- A3
const pair = (o: Parameters<typeof session>[0], f: (p: Performed) => Performed = (p) => p, n = 2) => {
  const make = (id: string, day: number, block2: [number, number, number, number]): SessionRecord => {
    const r = session({ id, day, block2, ...o });
    return { ...r, stations: r.stations.map((s, i) => (s && i === n - 1 ? f(s) : s)) };
  };
  const now = make('after00000', 7, [12, 78, 12, 167]);
  return { now, a: analyse(now, [make('before0000', 0, [12, 86, 12, 152])]) };
};
const refused = (name: string, { now, a }: ReturnType<typeof pair>) => {
  const b = a.blocks[1]!;
  assert.notEqual(b.status, 'valid', name);
  assert.deepEqual([b.delta, b.medianOf3, b.comparable, a.sessionDelta], [null, null, 0, null], name);
  assert.notEqual(a.biggestLoss?.station, 2, name);
  const n = proposeNext(now, a);
  assert.ok(n.kind === 'repeat' || n.station !== 2, name);
};
test('A3 two unknown levels are not the same level', () => {
  refused('level and machine unknown', pair({ level: null, machine: null }));
  refused('level unknown on a known machine', pair({ level: null }));
});
test('A3 two unknown loads, machines or surfaces are not the same', () => {
  const leg = (loadKg: number | null, machine: string | null) => (p: Performed): Performed => ({ ...p, code: 'lpr', unit: 'reps', value: 30, level: null, loadKg, machine });
  refused('leg press, nothing known', pair({}, leg(null, null)));
  refused('leg press, machine unknown', pair({}, leg(100, null)));
  refused('leg press, load unknown', pair({}, leg(null, 'PRESS-1')));
  refused('goblet squat, load unknown', pair({}, (p) => ({ ...p, code: 'gsq', unit: 'reps', value: 30, level: null, loadKg: null, machine: null })));
  refused('real sled, surface unknown', pair({ gear: [...ALL_GEAR], machine: null }));
});
test('A3 long machine names with the same beginning stay different', () => {
  assert.notEqual(cleanMachine('TREADMILL-01-A'), cleanMachine('TREADMILL-01-B'));
});
test('A3 guard: a fully described block is still +7 s, and bodyweight work is comparable', () => {
  assert.equal(pair({}).a.blocks[1]!.delta!.net, 7);
  assert.equal(pair({}, (p) => ({ ...p, code: 'bsq', unit: 'reps', value: 50, level: null, loadKg: null, machine: null })).a.blocks[1]!.delta!.net, 7);
});
test('A3 a sled and a treadmill are never the same block', () => {
  const sled = session({ id: 'before0000', gear: [...ALL_GEAR] }), belt = session({ id: 'after00000', day: 7 });
  assert.equal(sled.stations[1]!.code, 'spu');
  assert.equal(analyse(belt, [sled]).blocks[1]!.status, 'incompatible_protocol');
});
test('A3 advice does not say that nothing was lost when a block could not be compared', () => {
  const { now, a } = pair({ level: null, machine: null });
  assert.doesNotMatch(proposeNext(now, { ...a, biggestLoss: null }).why, /^No block lost time/);
});

// ---------------------------------------------------------------- M2
test('M2 stored by Hevy but the answer is useless: unknown outcome, never "nothing was sent"', async () => {
  for (const fault of ['null_body', 'empty_object', 'no_id', 'bad_id', 'no_json', 'timeout', 500, 503, 408, 409] as Fault[]) {
    const b = new Browser(), s = await b.connect();
    b.mock.fault = fault;
    const first = await b.save(s);
    assert.equal(first.body.error, 'unknown_outcome', String(fault));
    b.mock.fault = null;
    await b.save(s);
    assert.equal(b.mock.posts().length, 1, `${fault}: a second request was sent`);
  }
});

// ---------------------------------------------------------------- M3
test('M3 repetitions and seconds are whole numbers; metres keep their decimals', async () => {
  const push = (p: Partial<Performed>) => { const r = session(); r.stations[1] = { code: 'dsq', unit: 'reps', value: 12, loadKg: 20, level: null, machine: null, rpe: null, ...p }; return r; };
  assert.throws(() => validateRecord(push({ value: 12.5 })), /Invalid session/);
  assert.throws(() => validateRecord({ ...session(), stations: session().stations.map((s, i) => (i === 0 ? { ...s!, code: 'rw1', unit: 's', value: 30.5 } : s)) }), /Invalid session/);
  assert.equal(validateRecord(push({ value: 12 })).stations[1]!.value, 12);
  assert.equal(validateRecord(session({ format: 'Q' })).stations[1]!.value, 12.5);
  const b = new Browser(), s = await b.connect();
  assert.equal((await b.save(s, { record: push({ value: 12.5 }) })).res.status, 422);
  assert.equal(b.mock.posts().length, 0);
});

// ---------------------------------------------------------------- B1, B2, B3, B5, B6
test('B1 20,000 random races with pauses: rebuilt time equals real time, rounded once', () => {
  let seed = 20270101;
  const rnd = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
  const ok = (r: Result): RaceLog => { assert.ok(r.ok); return r.log; };
  for (let k = 0; k < 20_000; k++) {
    const t0 = 1_798_000_000_000 + rnd(1000);
    let t = t0, log = ok(start(newLog('aaaaaaaaaa'), t));
    for (let i = 0, n = 1 + rnd(5); i < n; i++) {
      if (rnd(2)) { t += 1 + rnd(90_000); log = ok(pause(log, t)); t += 1 + rnd(40_000); log = ok(resume(log, t)); }
      // From one second on. A shorter one can round to zero, and then it is not counted (audit 1, A4).
      t += 1000 + rnd(200_000);
      log = ok(next(log, t));
    }
    const { splits, pausedS } = toSplits(log);
    const rebuilt = elapsedS({ ...session(), splits, pausedS });
    assert.equal(rebuilt, Math.round((t - t0) / 1000), `race ${k}`);
    assert.ok(pausedS >= 0);
  }
});
test('B2 an alternative is offered only if it is ready as a whole', () => {
  const noGear = buildPlan({ division: 'MO', format: 'F', minutes: 30, gear: [], runMode: 'outdoor' });
  assert.deepEqual(noGear.alternatives, []);
  for (const gear of [[], ['cable'], ['kettlebells'], ['cable', 'kettlebells'], SLEDLESS, [...ALL_GEAR]] as Gear[][]) for (const minutes of [30, 45, 60, 90] as const) for (const runMode of ['treadmill', 'outdoor', 'track'] as const) {
    const p = buildPlan({ division: 'MO', format: 'F', minutes, gear, runMode });
    for (const a of p.alternatives) assert.equal(buildPlan({ ...p.input, ...(a.kind === 'format' ? { format: a.format } : { minutes: a.minutes }) }).ready, true, `${gear} ${minutes} ${runMode}`);
  }
});
test('B3 the body limit counts bytes, with or without a declared length, and stops reading early', async () => {
  const b = new Browser(), s = await b.connect();
  const body = JSON.stringify({ junk: 'ñ'.repeat(32_000) });
  assert.ok(body.length <= 32_768 && new TextEncoder().encode(body).length > 32_768);
  const headers = { origin: ORIGIN, 'content-type': 'application/json', 'x-ns-csrf': s.csrf };
  assert.equal((await b.go('/api/workouts', { method: 'POST', headers, body })).res.status, 413);

  let pulled = 0;
  const endless = new ReadableStream<Uint8Array>({ pull(c) { pulled++; if (pulled > 1000) c.close(); else c.enqueue(new Uint8Array(4096).fill(32)); } });
  const res = await b.go('/api/workouts', { method: 'POST', headers, body: endless, duplex: 'half' } as RequestInit);
  assert.equal(res.res.status, 413);
  assert.ok(pulled < 20, `${pulled} pieces were read`);
});
test('B5 the same session three times is one session, not a median', () => {
  const now = session({ id: 'after00000', day: 7, block2: [12, 78, 12, 167] }), old = session({ id: 'before0000' });
  const b = analyse(now, [old, structuredClone(old), structuredClone(old)]).blocks[1]!;
  assert.deepEqual([b.comparable, b.medianOf3], [1, null]);
  const three = analyse(now, [0, 1, 2].map((d) => session({ id: `h${d}00000000`, day: d }))).blocks[1]!;
  assert.deepEqual([three.comparable, three.medianOf3?.totalS], [3, 262]);
});
test('B6 a station that neither session did has not changed', () => {
  const only2 = (id: string, day: number): SessionRecord => {
    const r = session({ id, day });
    return { ...r, splits: r.splits.map((s, i) => (i >= 5 && i <= 8 ? s : null)), stations: r.stations.map((s, i) => (i === 1 ? s : null)) };
  };
  const same = analyse(only2('after00000', 7), [only2('before0000', 0)]).blocks[1]!;
  assert.deepEqual([same.status, same.earlierChanged], ['valid', false]);
  const real = analyse(only2('after00000', 7), [session({ id: 'before0000' })]).blocks[1]!;
  assert.deepEqual([real.status, real.earlierChanged], ['valid', true]);
});
