// Pieces of the visual system that are drawn from engine results, as HTML text. docs/DESIGN.md says
// how to use them. They only draw: every number comes from src/core.
import { clock } from '../core/hevy.ts';
import { describe, equation, type Block, type Delta } from '../core/netblock.ts';
import { STATION_NAME, STATION_WORD, type StationNo } from '../core/rules.ts';

export const safe = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** Stations always have two digits. Steps have one, so nobody mistakes one for the other. */
export const laneNo = (n: StationNo) => `0${n}`;

export type LaneState = 'todo' | 'now' | 'done';
export const lane = (n: StationNo, detail = '', state: LaneState = 'todo') =>
  `<li class="lane ${state}"${state === 'now' ? ' aria-current="step"' : ''}><span class="lane-n">${laneNo(n)}</span><b>${STATION_NAME[n]}</b>${detail ? `<span class="num">${safe(detail)}</span>` : ''}</li>`;
export const lanes = (items: readonly string[]) => `<ol class="lanes">${items.join('')}</ol>`;

/** Up to this many seconds, each one is its own piece of tape. */
const COUNTABLE = 45;
/** One change in time. The line is the earlier session, and every change starts at it: faster to the left, slower to the right. */
function tape(change: number, slower: string, min: number, max: number): string {
  const size = 10, a = Math.min(0, change), b = Math.max(0, change), cls = change < 0 ? 'gain' : slower;
  const piece = (x: number, end: number) => `<rect class="${cls}" x="${(x - min) * size + 1}" y="0" width="${(end - x) * size - 2}" height="10"/>`;
  const drawn = max - min <= COUNTABLE ? Array.from({ length: b - a }, (_, i) => piece(a + i, a + i + 1)) : b > a ? [piece(a, b)] : [];
  return `<svg class="tape" viewBox="-2 -3 ${(max - min) * size + 4} 16" preserveAspectRatio="none" aria-hidden="true">${drawn.join('')}<rect class="line" x="${-min * size - 1}" y="-3" width="2" height="16"/></svg>`;
}
/** "8s faster on the push." with the figure apart, so that it can be large. */
const sentence = (s: string) => {
  const m = /^(\d+s) (.+)\.$/.exec(s);
  return m ? `<b class="num">${m[1]}</b> <span>${safe(m[2]!)}</span>` : `<span>${safe(s.replace(/\.$/, ''))}</span>`;
};

/** What a station did to its block: the station, the transitions if they changed, the next run and the net. */
export function costBlock(station: StationNo, now: Block, before: Block, d: Delta): string {
  const words = describe(d, STATION_WORD[station]);
  const changes = [
    { s: d.station, was: before.stationS, is: now.stationS },
    ...(d.transition !== 0 ? [{ s: d.transition, was: before.transitionS, is: now.transitionS }] : []),
    ...(d.nextRun !== null ? [{ s: d.nextRun, was: before.nextRunS!, is: now.nextRunS! }] : []),
  ];
  const all = [...changes.map((c) => c.s), d.net], min = Math.min(0, ...all), max = Math.max(1, ...all);
  const row = (text: string, was: number, is: number, s: number, cls: string, slower: string) =>
    `<div class="${cls}"><p>${sentence(text)}</p><p class="was num">${clock(was)} to ${clock(is)}</p>${tape(s, slower, min, max)}</div>`;
  const walks = d.transition === 0 ? `Transitions took ${clock(now.transitionS)} both times, so they add nothing. ` : '';
  return `<div class="cost"><p class="lane now"><span class="lane-n">${laneNo(station)}</span><b>${STATION_NAME[station]}${d.nextRun === null ? '' : ' and the next run'}</b></p><p class="sum num">${equation(d).map((t) => `<span>${t}</span>`).join(' ')}</p>`
    + changes.map((x, i) => row(words[i]!, x.was, x.is, x.s, 'cost-row', 'loss')).join('')
    + row(words.at(-1)!, before.totalS, now.totalS, d.net, `cost-net${d.net > 0 ? ' slower' : ''}`, 'charge')
    + `<p class="small key">${walks}The line is the session before, and every tape starts there: left is faster, right is slower.${max - min <= COUNTABLE ? ' One piece is one second.' : ''}</p></div>`;
}
