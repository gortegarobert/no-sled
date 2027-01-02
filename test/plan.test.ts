import test from 'node:test';
import assert from 'node:assert/strict';
import { DIVISIONS, FORMATS, FRACTION, MINUTES, STATIONS, raceStandard, type StationNo } from '../src/core/rules.ts';
import { ALL_GEAR, AUX_GEAR, OPTIONS, canUse, type Gear } from '../src/core/stations.ts';
import { buildPlan, DEFAULT_PACE_S_PER_KM } from '../src/core/plan.ts';

const SIX: Gear[] = ['sled', 'skierg', 'rowerg', 'sandbag', 'wallball', 'space'];
// Expected first choice per station, written independently of the engine.
function expected(g: Set<Gear>): Record<StationNo, string> {
  const space = g.has('space');
  return {
    1: g.has('skierg') ? 'ski' : g.has('rowerg') ? 'rw1' : 'sap',
    2: g.has('sled') && space ? 'spu' : g.has('sledTreadmill') ? 'tsp' : 'lpr',
    3: g.has('sled') && space ? 'spl' : 'cbr',
    4: space ? 'bbj' : 'brp',
    5: g.has('rowerg') ? 'row' : g.has('skierg') ? 'sk5' : 'bk5',
    6: space ? 'fck' : 'fhk',
    7: g.has('sandbag') ? (space ? 'sbl' : 'sbr') : space ? 'dwl' : 'drl',
    8: g.has('wallball') ? 'wbl' : 'dth',
  };
}

test('6,144 gear, division, time and format cases', () => {
  let cases = 0, fits = 0;
  for (const division of DIVISIONS) for (let mask = 0; mask < 64; mask++) for (const minutes of MINUTES) for (const format of FORMATS) for (const mode of [false, true]) {
    cases++;
    const gear: Gear[] = [...AUX_GEAR, ...SIX.filter((_, i) => mask & (1 << i)), ...(mode ? ['sledTreadmill' as const] : [])];
    const has = new Set(gear);
    const want = expected(has);
    const p = buildPlan({ division, format, minutes, gear, runMode: 'treadmill' });
    const at = `${division} ${mask} ${minutes} ${format} ${mode}`;

    assert.deepEqual(p.stations.map((s) => s.station), [...STATIONS], at);
    assert.equal(p.runM, 1000 * FRACTION[format], at);
    for (const s of p.stations) {
      const o = s.option!;
      assert.equal(o.code, want[s.station], `${at} station ${s.station}`);
      assert.ok(canUse(o, has), `${at} uses absent gear`);
      for (const c of s.alternatives) assert.ok(canUse(OPTIONS.find((x) => x.code === c)!, has), `${at} offers absent gear`);
      assert.equal(s.target!.value, o.full * FRACTION[format], at);
      const race = raceStandard(s.station, division, format);
      // Weight never shrinks with the format, and never appears on a machine level.
      assert.equal(s.loadKg, o.load === 'race' ? raceStandard(s.station, division, 'F').loadKg : null, at);
      if (o.basis === 'race') assert.equal(s.target!.value, race.value, at);
      if (o.code === 'tsp') { assert.equal(s.loadKg, null); assert.match(o.changes, /Not equal to race weight/); }
    }
    // The treadmill replaces the push and never the pull.
    assert.notEqual(p.stations[2]!.option!.code, 'tsp');
    const byHand = 8 * FRACTION[format] * DEFAULT_PACE_S_PER_KM + 300 + p.stations.reduce((a, s) => a + s.estimateS, 0);
    assert.equal(p.estimateS, Math.round(byHand), at);
    const tooLong = p.estimateS > minutes * 60;
    assert.equal(p.conflicts.some((c) => c.kind === 'time'), tooLong, at);
    assert.equal(p.ready, !tooLong, at);
    if (!tooLong) { fits++; assert.equal(p.alternatives.length, 0, at); }
    for (const a of p.alternatives) {
      const q = buildPlan({ ...p.input, ...(a.kind === 'format' ? { format: a.format } : { minutes: a.minutes }) });
      assert.ok(q.ready, `${at} offers an alternative that does not fit`);
    }
    assert.equal(p.targetS, null, `${at} invents a goal`);
  }
  assert.equal(cases, 6144);
  assert.ok(fits > 0 && fits < 6144);
});

test('time available never changes the work, the weight or the estimate', () => {
  for (const format of FORMATS) {
    const plans = MINUTES.map((minutes) => buildPlan({ division: 'WP', format, minutes, gear: [...ALL_GEAR], runMode: 'track', targetS: 2400 }));
    for (const p of plans) {
      assert.deepEqual(p.stations, plans[0]!.stations);
      assert.equal(p.estimateS, plans[0]!.estimateS);
      assert.equal(p.targetS, 2400);
    }
  }
});

test('the estimate is the sum of its parts, and a pace changes only the runs and whether it fits', () => {
  const input = { division: 'MO', format: 'H', minutes: 45, gear: ALL_GEAR, runMode: 'outdoor' } as const, base = buildPlan(input);
  assert.equal(base.paceSPerKm, DEFAULT_PACE_S_PER_KM); assert.deepEqual([base.parts.runS, base.parts.transitionsS], [1320, 300]);
  for (const format of FORMATS) for (const paceSPerKm of [120, 241, 330, 900]) {
    const p = buildPlan({ ...input, format, paceSPerKm }), q = buildPlan({ ...input, format });
    assert.equal(p.parts.runS + p.parts.stationsS + p.parts.transitionsS, p.estimateS);
    assert.equal(p.parts.stationsS, p.stations.reduce((a, s) => a + s.estimateS, 0));
    assert.deepEqual([p.stations, p.runM, p.volume, p.targetS, p.parts.stationsS, p.parts.transitionsS], [q.stations, q.runM, q.volume, q.targetS, q.parts.stationsS, q.parts.transitionsS]);
    assert.equal(p.estimateS - q.estimateS, Math.round(8 * FRACTION[format] * paceSPerKm) - q.parts.runS);
    assert.equal(p.conflicts.some((c) => c.kind === 'time'), p.estimateS > 45 * 60);
  }
  const slow = buildPlan({ ...input, paceSPerKm: 600 }); assert.equal(slow.conflicts[0]!.kind, 'time'); assert.ok(slow.alternatives.every((a) => buildPlan({ ...slow.input, ...(a.kind === 'format' ? { format: a.format } : { minutes: a.minutes }) }).ready), 'a way out that ignores the pace');
});

test('race standards match the 26/27 Singles rulebook', () => {
  const load = (n: StationNo) => DIVISIONS.map((d) => raceStandard(n, d, 'F').loadKg);
  assert.deepEqual(load(2), [102, 152, 152, 202]);
  assert.deepEqual(load(3), [78, 103, 103, 153]);
  assert.deepEqual(load(6), [16, 24, 24, 32]);
  assert.deepEqual(load(7), [10, 20, 20, 30]);
  assert.deepEqual(load(8), [4, 6, 6, 9]);
  assert.deepEqual(DIVISIONS.map((d) => raceStandard(8, d, 'F').targetHeightM), [2.7, 3, 2.7, 3]);
  assert.deepEqual(STATIONS.map((n) => raceStandard(n, 'MO', 'F').value), [1000, 50, 50, 80, 1000, 200, 100, 100]);
});

test('no equipment at all: unsafe stations are left open, not improvised', () => {
  const p = buildPlan({ division: 'MO', format: 'Q', minutes: 90, gear: [], runMode: 'outdoor' });
  assert.deepEqual(p.stations.filter((s) => !s.option).map((s) => s.station), [3, 6]);
  assert.equal(p.conflicts.filter((c) => c.kind === 'no_option').length, 2);
  assert.equal(p.ready, false);
  for (const s of p.stations) if (s.option) assert.deepEqual(s.option.needs, []);
});

test('missing auxiliary gear removes the alternatives that need it', () => {
  for (const missing of AUX_GEAR) {
    const gear = ALL_GEAR.filter((g) => g !== missing);
    const p = buildPlan({ division: 'WO', format: 'H', minutes: 60, gear, runMode: 'outdoor' });
    for (const s of p.stations) for (const c of [s.option!.code, ...s.alternatives]) {
      assert.ok(!OPTIONS.find((o) => o.code === c)!.needs.includes(missing), `${c} needs ${missing}`);
    }
  }
  // A sled without a lane cannot be used.
  const p = buildPlan({ division: 'MO', format: 'H', minutes: 60, gear: ['sled', 'cable'], runMode: 'outdoor' });
  assert.equal(p.stations[1]!.option!.code, 'bsq');
  assert.equal(p.stations[2]!.option!.code, 'cbr');
});

test('treadmill runs need a treadmill', () => {
  const run = (gear: Gear[]) => buildPlan({ division: 'MO', format: 'Q', minutes: 90, gear, runMode: 'treadmill' }).conflicts.some((c) => c.kind === 'run_mode');
  assert.equal(run(['cable', 'kettlebells']), true);
  assert.equal(run(['cable', 'kettlebells', 'sledTreadmill']), false);
});

test('swaps are allowed only with gear the athlete has', () => {
  const input = { division: 'MO', format: 'H', minutes: 60, gear: ['dumbbells', 'cable', 'sledTreadmill'] as Gear[], runMode: 'outdoor' } as const;
  assert.equal(buildPlan(input, { 2: 'dsq' }).stations[1]!.option!.code, 'dsq');
  assert.throws(() => buildPlan(input, { 2: 'spu' }), /cannot use/);
  assert.throws(() => buildPlan(input, { 3: 'tsp' }), /cannot use/);
  assert.throws(() => buildPlan(input, { 2: 'zzz' }), /cannot use/);
});

test('option codes are unique and every option explains itself', () => {
  assert.equal(new Set(OPTIONS.map((o) => o.code)).size, OPTIONS.length);
  for (const o of OPTIONS) {
    assert.ok(o.trains && o.changes && o.hevyTitles.length, o.code);
    assert.equal((o.full * 0.25 * 10) % 1, 0, `${o.code} quarter volume`);
    if (o.unit !== 'm') assert.ok(Number.isInteger(o.full * 0.25), `${o.code} quarter volume`);
  }
});
