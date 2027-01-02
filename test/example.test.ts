import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { block, delta, equation, type Block } from '../src/core/netblock.ts';
import { AFTER, BEFORE, compared, example, fill } from '../src/web/example.ts';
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
  // One piece of tape for each second: 8 gained, 15 lost and the 7 of the net.
  assert.deepEqual([count(html, 'gain'), count(html, 'loss'), count(html, 'charge')], [8, 15, 7]);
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
  const long = draw(b(200, 24, 150), b(80, 24, 150)); assert.deepEqual([count(long, 'loss'), count(long, 'charge')], [1, 1], 'too long to count: one piece in each row'); assert.doesNotMatch(long, /One piece is one second/);
  for (const h of [same, gain]) assert.doesNotMatch(h, /NaN|undefined|-\d+" height/);
});
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
test('cost: the sum is in sight, it adds up, and transitions are a term of their own only if they changed', () => {
  assert.match(plain(fill().COST!), /−8s station \+ 15s next run = \+7s net/);
  assert.equal(equation({ station: -8, transition: 0, nextRun: 15, net: 7 }).join(' '), '−8s station + 15s next run = +7s net');
  assert.equal(equation({ station: 3, transition: -2, nextRun: -1, net: 0 }).join(' '), '+3s station − 2s transitions − 1s next run = 0s net');
  assert.equal(equation({ station: 0, transition: 4, nextRun: null, net: 4 }).join(' '), '0s station + 4s transitions = +4s net');
  for (const x of compared().blocks) {
    const [terms, net] = equation(x.delta!).join(' ').split(' = '), value = (s: string) => Number(s.replace('−', '-').replace(/\s/g, '').match(/^[+-]?\d+/)![0]);
    assert.equal(terms!.split(/ (?=[+−] )/).reduce((a, s) => a + value(s), 0), value(net!), `station ${x.station}`);
  }
  // The same transitions are inside the totals, so the block says so. Changed ones have their row.
  assert.match(plain(fill().COST!), /Transitions took 0:24 both times, so they add nothing/);
  const walks = plain(fill().COST_WALKS!); assert.match(walks, /1s faster on transitions/); assert.doesNotMatch(walks, /add nothing/);
});
test('cost: every tape starts at the line, and none crosses it', () => {
  for (const html of [fill().COST!, fill().COST_WALKS!]) for (const [, tape] of html.matchAll(/<svg class="tape"(.*?)<\/svg>/g)) {
    const line = Number(/class="line" x="(-?[\d.]+)"/.exec(tape!)![1]) + 1;
    const pieces = [...tape!.matchAll(/class="(gain|loss|charge)" x="(-?[\d.]+)" y="0" width="([\d.]+)"/g)].map(([, cls, x, w]) => ({ cls, from: Number(x) - 1, to: Number(x) + Number(w) + 1 }));
    if (!pieces.length) continue;
    const from = Math.min(...pieces.map((p) => p.from)), to = Math.max(...pieces.map((p) => p.to));
    assert.ok(pieces.every((p) => p.cls === 'gain') ? to === line : from === line, `from ${from} to ${to}, and the line is at ${line}`);
  }
});
