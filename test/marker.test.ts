import test from 'node:test';
import assert from 'node:assert/strict';
import { DIVISIONS, FORMATS } from '../src/core/rules.ts';
import { AUX_GEAR, type Gear } from '../src/core/stations.ts';
import { RUN_MODES } from '../src/core/plan.ts';
import { correctSplit } from '../src/core/segments.ts';
import { ID_PATTERN, cleanMachine, decodeMarker, encodeMarker, newSessionId, validateRecord } from '../src/core/marker.ts';
import { session } from './helpers.ts';

test('round trip for every division, format, run mode and gear set', () => {
  let longest = 0;
  for (const division of DIVISIONS) for (const format of FORMATS) for (const runMode of RUN_MODES) {
    for (const gear of [[...AUX_GEAR], [...AUX_GEAR, 'sled', 'space', 'skierg', 'rowerg', 'sandbag', 'wallball'], [...AUX_GEAR, 'sledTreadmill', 'space']] as Gear[][]) {
      const r = correctSplit(session({ division, format, runMode, gear, level: 12.5, machine: 'TREAD-SLED-1' }), 7, 149);
      r.stations.forEach((s) => { if (s) s.rpe = 8.5; });
      const m = encodeMarker(r);
      longest = Math.max(longest, m.length);
      assert.deepEqual(decodeMarker(`My note\n\n${m}\nAnother note`), { ok: true, record: r });
    }
  }
  assert.ok(longest < 420, `marker is ${longest} characters`);
});

test('partial sessions survive the round trip', () => {
  const r = session();
  r.splits = r.splits.map((s, i) => (i < 8 ? s : null));
  r.stations = r.stations.map((s, i) => (i < 2 ? s : null));
  assert.deepEqual(decodeMarker(encodeMarker(r)), { ok: true, record: r });
});

test('any single changed character is detected', () => {
  const m = encodeMarker(session());
  let accepted = 0;
  for (let i = 1; i < m.length - 1; i++) {
    const c = m[i] === '7' ? '8' : '7';
    if (decodeMarker(m.slice(0, i) + c + m.slice(i + 1)).ok) accepted++;
  }
  assert.equal(accepted, 0);
});

test('missing, cut, duplicated and future markers are refused', () => {
  const m = encodeMarker(session());
  const why = (s: string | null) => { const r = decodeMarker(s); return r.ok ? 'ok' : r.why; };
  assert.equal(why(null), 'missing');
  assert.equal(why('Just a note'), 'missing');
  assert.equal(why(m.slice(0, 80)), 'damaged');
  assert.equal(why(m + m), 'ambiguous');
  assert.equal(why(m.replace('NS1', 'NS2')), 'unsupported_version');
});

test('the closed schema refuses anything unexpected', () => {
  const r = session();
  const bad = (f: (x: any) => void) => { const c = structuredClone(r) as any; f(c); assert.throws(() => validateRecord(c), /Invalid session/); };
  validateRecord(r);
  bad((x) => { x.extra = 1; });
  bad((x) => { x.id = 'NOPE'; });
  bad((x) => { x.splits.pop(); });
  bad((x) => { x.splits[3] = 1.5; });
  bad((x) => { x.stations[1].loadKg = 152; }); // a treadmill level is never a weight
  bad((x) => { x.stations[0].level = 4; });
  bad((x) => { x.stations[1].machine = 'bad]|x'; });
  bad((x) => { x.stations[1].rpe = 6.5; }); // not accepted by the Hevy API
  bad((x) => { x.stations[2].code = 'tsp'; });
  bad((x) => { x.stations[0].note = 'free text'; });
  bad((x) => { x.edited = [40]; });
  bad((x) => { x.startedAt = 5; });
});

test('ids and machine names are safe to embed', () => {
  const ids = new Set(Array.from({ length: 2000 }, newSessionId));
  assert.equal(ids.size, 2000);
  for (const id of ids) assert.match(id, ID_PATTERN);
  assert.equal(cleanMachine(' Gym |North] #2 '), 'GYM-NORTH-2');
  assert.equal(cleanMachine('***'), null);
});
