import test from 'node:test';
import assert from 'node:assert/strict';
import { STATIONS } from '../src/core/rules.ts';
import { activeS, correctSplit, elapsedS, SEGMENTS, roxzoneS } from '../src/core/segments.ts';
import { analyse, block, describe, missingData, versusTarget } from '../src/core/netblock.ts';
import { OPTIONS, optionByCode } from '../src/core/stations.ts';
import { proposeNext } from '../src/core/next.ts';
import { session } from './helpers.ts';

const before = session({ id: 'before0000', day: 0, block2: [12, 86, 12, 152] });
const after = session({ id: 'after00000', day: 7, block2: [12, 78, 12, 167] });

test('reference case: 8s faster push, 15s slower run, 7s slower overall', () => {
  const b = analyse(after, [before]).blocks[1]!;
  assert.equal(b.reference!.block.totalS, 262);
  assert.equal(b.block!.totalS, 269);
  assert.deepEqual(b.delta, { station: -8, transition: 0, nextRun: 15, net: 7 });
  assert.deepEqual(describe(b.delta!, 'push'), ['8s faster on the push.', '15s slower on the next run.', '7s slower overall.']);
});

test('31 segments: 8 runs, 8 stations, 15 transitions, ending at station 8', () => {
  const count = (k: string) => SEGMENTS.filter((s) => s.kind === k).length;
  assert.deepEqual([SEGMENTS.length, count('run'), count('station'), count('in') + count('out')], [31, 8, 8, 15]);
  assert.deepEqual(SEGMENTS.at(-1), { index: 30, kind: 'station', n: 8 });
});

test('run 1 plus every block equals active time, for 500 random sessions', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) % 400;
  for (let k = 0; k < 500; k++) {
    const r = { ...before, splits: SEGMENTS.map(() => rnd()) };
    assert.equal(r.splits[0]! + STATIONS.reduce((a, n) => a + block(r, n)!.totalS, 0), activeS(r));
  }
});

test('the finishing block has no next run', () => {
  const b = block(before, 8)!;
  assert.deepEqual([b.nextRunS, b.totalS], [null, 15 + 140]);
  const d = analyse(after, [before]).blocks[7]!.delta!;
  assert.equal(d.nextRun, null);
  assert.deepEqual(describe(d, 'wall balls'), ['Same time on the wall balls.', 'No net change overall.']);
});

test('transitions are separated from station and run', () => {
  const d = analyse(session({ id: 'b000000000', day: 1, block2: [20, 86, 9, 152] }), [before]).blocks[1]!.delta!;
  assert.deepEqual(d, { station: 0, transition: 5, nextRun: 0, net: 5 });
});

test('net zero is reported as no change and is not a loss', () => {
  const a = analyse(session({ id: 'c000000000', day: 1, block2: [12, 80, 12, 158] }), [before]);
  assert.equal(a.blocks[1]!.delta!.net, 0);
  assert.equal(a.biggestLoss, null);
  assert.equal(describe(a.blocks[1]!.delta!, 'push').at(-1), 'No net change overall.');
});

test('incompatible sessions are refused with the right reason', () => {
  const on = (o: Parameters<typeof session>[0]) => analyse(after, [session({ id: 'old0000000', day: 0, ...o })]);
  const machine = on({ machine: 'GYM-B' });
  assert.deepEqual([machine.blocks[1]!.status, machine.blocks[1]!.reason, machine.blocks[1]!.delta], ['different_machine', 'machine', null]);
  assert.equal(machine.blocks[0]!.status, 'valid');
  assert.equal(machine.sessionDelta, null);
  assert.equal(on({ format: 'Q' }).status, 'incompatible_format');
  assert.equal(on({ division: 'MP' }).blocks[1]!.reason, 'division');
  assert.equal(on({ runMode: 'outdoor' }).blocks[1]!.reason, 'run_mode');
  assert.deepEqual([on({ level: 6 }).blocks[1]!.status, on({ level: 6 }).blocks[1]!.reason], ['incompatible_protocol', 'level']);

  const change = (f: (p: NonNullable<typeof before.stations[1]>) => object) =>
    analyse(after, [{ ...before, stations: before.stations.map((s, i) => (i === 1 ? { ...s!, ...f(s!) } : s)) }]).blocks[1]!;
  assert.equal(change(() => ({ value: 50 })).reason, 'work');
  assert.equal(change(() => ({ code: 'dsq', unit: 'reps', value: 30, machine: null, level: null })).reason, 'exercise');
  const heavier = { ...before, stations: before.stations.map((s, i) => (i === 5 ? { ...s!, loadKg: 32 } : s)) };
  assert.equal(analyse(after, [heavier]).blocks[5]!.reason, 'load');
});

test('a block without its level, load or machine is not comparable, and says what is missing', () => {
  const at2 = (o: object, p: object = {}) => { const r = session(o); return { ...r, stations: r.stations.map((s, i) => (i === 1 ? { ...s!, ...p } : s)) }; };
  const now = (o: object, p?: object) => analyse(at2({ id: 'd000000000', day: 2, ...o }, p), [at2({ id: 'e000000000', ...o }, p)]).blocks[1]!;
  assert.deepEqual([now({ machine: null }).status, now({ machine: null }).reason], ['missing_data', 'machine_unknown']);
  assert.deepEqual([now({ level: null }).status, now({ level: null }).reason], ['missing_data', 'level_unknown']);
  assert.equal(now({}, { code: 'dsq', unit: 'reps', value: 30, level: null, machine: null }).reason, 'load_unknown');
  // The level is known now and was not before: still not comparable, and not "a different level".
  assert.deepEqual([analyse(after, [session({ id: 'e000000000', level: null })]).blocks[1]!.reason], ['level_unknown']);
  // It is said from the first session, before there is anything to compare with.
  const first = analyse(session({ machine: null }), []);
  assert.deepEqual([first.status, first.blocks[1]!.status, first.blocks[0]!.status], ['baseline', 'missing_data', 'baseline']);
  assert.match(proposeNext(session({ machine: null }), first).why, /machine at stations 2, 3\.$/);
});

test('every option states what it needs; only bodyweight, ergs and bikes need nothing', () => {
  const blank = (code: string) => { const o = optionByCode(code)!; return missingData({ code, unit: o.unit, value: 1, loadKg: null, level: null, machine: null, rpe: null }); };
  const free = OPTIONS.filter((o) => !blank(o.code).length).map((o) => o.code);
  assert.deepEqual(free, ['ski', 'rw1', 'bkp', 'mtc', 'bsq', 'bbj', 'brp', 'row', 'sk5', 'bk5', 'sqt', 'bwl', 'brl', 'sq8']);
  assert.deepEqual(blank('tsp'), ['level_unknown', 'machine_unknown']);
  assert.deepEqual(blank('spu'), ['load_unknown', 'machine_unknown']);
  assert.deepEqual(blank('bdr'), ['machine_unknown']); // a band has no measurable load, so it has to be the same band
});

test('an earlier station with missing data is unknown, not changed', () => {
  const a = analyse(session({ id: 'after00000', day: 7, level: null }), [session({ id: 'before0000', level: null })]).blocks[3]!;
  assert.deepEqual([a.status, a.earlierChanged, a.earlierUnknown], ['valid', false, true]);
  const b = analyse(after, [before]).blocks[3]!;
  assert.deepEqual([b.earlierChanged, b.earlierUnknown], [false, false]);
});

test('first session sets a baseline and proposes a repeat', () => {
  const a = analyse(after, []);
  assert.equal(a.status, 'baseline');
  assert.equal(proposeNext(after, a).kind, 'repeat');
  // Sessions in the future, and the session itself, are not history.
  assert.equal(analyse(before, [after, before]).status, 'baseline');
});

test('partial sessions compare finished blocks only', () => {
  const half = { ...after, splits: after.splits.map((s, i) => (i <= 9 ? s : null)), stations: after.stations.map((s, i) => (i < 3 ? s : null)) };
  const a = analyse(half, [before]);
  assert.equal(a.partial, true);
  assert.equal(a.blocks[1]!.status, 'valid');
  assert.equal(a.blocks[2]!.status, 'insufficient');
  assert.equal(a.sessionDelta, null);
  const none = analyse({ ...after, splits: after.splits.map(() => null), stations: after.stations.map(() => null) }, [before]);
  assert.equal(none.status, 'insufficient');
});

test('corrected splits recalculate everything and are flagged', () => {
  const fixed = correctSplit(after, 8, 150);
  const a = analyse(fixed, [before]);
  assert.deepEqual(a.blocks[1]!.delta, { station: -8, transition: 0, nextRun: -2, net: -10 });
  assert.equal(activeS(fixed), activeS(after) - 17);
  assert.equal(elapsedS(fixed), activeS(fixed) + 30);
  assert.deepEqual([a.corrected, a.blocks[1]!.corrected, a.blocks[0]!.corrected], [true, true, false]);
  assert.deepEqual(after.edited, []);
  assert.throws(() => correctSplit(after, 8, -1));
  assert.throws(() => correctSplit(after, 8, 1.5));
  assert.equal(roxzoneS(fixed), roxzoneS(after));
});

test('the latest comparable session is the reference, and the median needs three', () => {
  const hist = [[86, 152], [84, 150], [90, 160], [60, 100]].map(([s, r], i) =>
    session({ id: `h${i}00000000`, day: 6 - i, block2: [12, s!, 12, r!] }));
  const two = analyse(after, hist.slice(0, 2)).blocks[1]!;
  assert.deepEqual([two.comparable, two.medianOf3], [2, null]);
  const four = analyse(after, [...hist].reverse()).blocks[1]!;
  assert.equal(four.reference!.id, 'h000000000');
  assert.equal(four.comparable, 4);
  assert.deepEqual(four.medianOf3, { totalS: 262, net: 7 });
});

test('a change earlier in the session is disclosed', () => {
  const other = { ...before, stations: before.stations.map((s, i) => (i === 0 ? { ...s!, value: 400 } : s)) };
  const a = analyse(after, [other]);
  assert.equal(a.blocks[0]!.reason, 'work');
  assert.equal(a.blocks[1]!.earlierChanged, true);
  assert.equal(analyse(after, [before]).blocks[1]!.earlierChanged, false);
});

test('next session targets the block that lost most, using recorded times only', () => {
  const a = analyse(after, [before]);
  assert.deepEqual(a.biggestLoss, { station: 2, net: 7, component: 'nextRun', componentS: 15 });
  const n = proposeNext(after, a);
  assert.ok(n.kind === 'block_practice');
  assert.deepEqual([n.station, n.stationTargetS, n.runM, n.runTargetS, n.focus], [2, 86, 500, 152, 'nextRun']);
  assert.doesNotMatch(n.why, /because|caused|due to/i);
  assert.equal(a.sessionDelta, 7);
});

test('goal comparison is separate from history', () => {
  const targets = SEGMENTS.map((s) => (s.index === 8 ? 155 : s.index === 6 ? 80 : null));
  assert.deepEqual(versusTarget(after, targets), { index: 8, overS: 12 });
  assert.equal(versusTarget(after, SEGMENTS.map(() => null)), null);
});
