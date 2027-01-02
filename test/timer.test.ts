import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_TAP_GAP_MS, newLog, next, parseLog, pause, readClock, resume, start, stop, toSplits, undo, type RaceLog, type Result } from '../src/core/timer.ts';

const T0 = 1_798_000_000_000;
const ok = (r: Result): RaceLog => { assert.ok(r.ok, r.ok ? '' : r.why); return r.log; };
const at = (s: number) => T0 + s * 1000;
const begin = () => ok(start(newLog('aaaaaaaaaa'), T0));

test('pause keeps active, paused and elapsed time apart', () => {
  let log = ok(pause(begin(), at(60)));
  assert.deepEqual([readClock(log, at(90)).phase, readClock(log, at(90)).activeMs, readClock(log, at(90)).pausedMs], ['paused', 60_000, 30_000]);
  log = ok(resume(log, at(100)));
  const s = readClock(log, at(130));
  assert.deepEqual([s.activeMs, s.pausedMs, s.elapsedMs], [90_000, 40_000, 130_000]);
});

test('double tap counts once', () => {
  const log = ok(next(begin(), at(50)));
  const again = next(log, at(50) + MIN_TAP_GAP_MS - 1);
  assert.deepEqual([again.ok, !again.ok && again.why, readClock(again.log, at(51)).segment], [false, 'double_tap', 1]);
  assert.equal(readClock(ok(next(log, at(50) + MIN_TAP_GAP_MS)), at(52)).segment, 2);
});

test('undo returns the time to the previous segment, even across a pause', () => {
  let log = ok(next(begin(), at(50)));
  log = ok(pause(log, at(55)));
  log = ok(resume(log, at(65)));
  log = ok(undo(log, at(68)));
  const s = readClock(log, at(70));
  assert.deepEqual([s.segment, s.segmentMs, s.pausedMs, s.phase], [0, 60_000, 10_000, 'running']);
  assert.equal(undo(begin(), at(1)).ok, false);
});

test('next is refused while paused', () => {
  const r = next(ok(pause(begin(), at(10))), at(20));
  assert.equal(!r.ok && r.why, 'paused');
});

test('reload in any state gives the same clock', () => {
  let log = begin();
  for (let i = 1; i <= 12; i++) {
    log = ok(next(log, at(i * 60)));
    if (i === 5) log = ok(resume(ok(pause(log, at(305))), at(320)));
    assert.deepEqual(readClock(parseLog(JSON.stringify(log))!, at(1000)), readClock(log, at(1000)));
  }
});

test('a locked phone or a 20 minute gap without ticks loses nothing', () => {
  const log = ok(next(begin(), at(120)));
  assert.equal(readClock(log, at(1320)).segmentMs, 1_200_000);
});

test('a device clock that jumps back never produces negative time', () => {
  const log = ok(next(begin(), at(120)));
  assert.equal(readClock(log, at(-500)).segmentMs, 0);
  const r = ok(pause(log, at(-500)));
  assert.ok(parseLog(JSON.stringify(r)));
});

test('90 minute session: 31 segments and an exact total', () => {
  let log = begin(), t = 0;
  for (let i = 0; i < 31; i++) {
    t += 174_193.55; // about 90 minutes in total, never on a whole second
    log = ok(next(log, T0 + t));
  }
  const s = readClock(log, at(99_999));
  assert.deepEqual([s.phase, s.segment], ['finished', 31]);
  const { splits, pausedS } = toSplits(log);
  assert.equal(splits.reduce<number>((a, b) => a + b!, 0), Math.round(t / 1000));
  assert.equal(pausedS, 0);
  assert.equal(readClock(ok(undo(log, at(6000))), at(6000)).phase, 'running');
});

test('stopping early gives a partial record and can be undone', () => {
  let log = ok(next(ok(next(begin(), at(100))), at(115)));
  log = ok(stop(log, at(140)));
  const { splits } = toSplits(log);
  assert.deepEqual(splits.slice(0, 3), [100, 15, null]);
  assert.equal(next(log, at(150)).ok, false);
  assert.equal(readClock(ok(undo(log, at(150))), at(150)).phase, 'running');
});

test('damaged drafts are rejected', () => {
  for (const bad of ['', '{}', 'null', '{"v":1,"id":"a","ev":[{"k":"next","t":1}]}', '{"v":1,"id":"a","ev":[{"k":"start","t":5},{"k":"next","t":2}]}', '{"v":2,"id":"a","ev":[]}']) {
    assert.equal(parseLog(bad), null, bad);
  }
});
