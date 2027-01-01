import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { block, delta, type Block } from '../src/core/netblock.ts';
import { AFTER, BEFORE, example, fill } from '../src/web/example.ts';
import { costBlock } from '../src/web/parts.ts';
import { session } from './helpers.ts';

const count = (html: string, cls: string) => html.split(`class="${cls}"`).length - 1;

test('the example of the home page is the reference case, compared by the engine', () => {
  const now = session({ id: 'after00000', day: 7, block2: [12, 78, 12, 167] }), before = session({ id: 'before0000', block2: [12, 86, 12, 152] });
  assert.deepEqual([block(AFTER, 2), block(BEFORE, 2)], [block(now, 2), block(before, 2)]);
  assert.equal(example().status, 'valid');
  assert.deepEqual(example().delta, { station: -8, transition: 0, nextRun: 15, net: 7 });
});
test('the page shows the figures of the engine and none written by hand', () => {
  const html = fill().COST!;
  assert.deepEqual([...html.matchAll(/<b class="num">(\d+s)<\/b> <span>(.+?)</g)].map((m) => `${m[1]} ${m[2]}`), ['8s faster on the push', '15s slower on the next run', '7s slower overall']);
  // One piece of tape for each second: 8 gained, the same 8 given back, and the 7 of the charge, twice with the net.
  assert.deepEqual([count(html, 'gain'), count(html, 'back'), count(html, 'charge')], [8, 8, 14]);
  const page = readFileSync('src/web/index.html', 'utf8');
  assert.match(page, /\{\{COST\}\}/); assert.doesNotMatch(page, /\d+ ?s(ec|\b)/);
});
test('the cost block draws any result: transitions, no next run, no change, a gain and long times', () => {
  const b = (stationS: number, transitionS: number, nextRunS: number | null): Block => ({ station: 2, stationS, transitionS, nextRunS, totalS: stationS + transitionS + (nextRunS ?? 0) });
  const draw = (now: Block, before: Block, n: 2 | 8 = 2) => costBlock(n, now, before, delta(now, before));
  assert.match(draw(b(80, 30, 150), b(80, 24, 150)), /Same time on the push.*6s<\/b> <span>slower on transitions.*Same time on the next run/s);
  assert.doesNotMatch(draw(b(100, 10, null), b(98, 10, null), 8), /next run/);
  const same = draw(b(80, 24, 150), b(80, 24, 150)); assert.match(same, /No net change overall/); assert.equal(count(same, 'charge'), 0);
  const gain = draw(b(70, 24, 150), b(80, 24, 150)); assert.equal(count(gain, 'charge'), 0); assert.doesNotMatch(gain, /cost-net slower/);
  assert.equal(count(draw(b(200, 24, 150), b(80, 24, 150)), 'charge'), 2, 'too long to count: one piece in each row');
  for (const h of [same, gain]) assert.doesNotMatch(h, /NaN|undefined|-\d+" height/);
});
