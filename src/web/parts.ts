// Pieces of the visual system that are drawn from engine results, as HTML text. docs/DESIGN.md says
// how to use them. They only draw: every number comes from src/core.
import { clock } from '../core/hevy.ts';
import { describe, type Block, type Delta } from '../core/netblock.ts';
import { STATION_NAME, STATION_WORD, type StationNo } from '../core/rules.ts';

export const safe = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** Stations always have two digits. Steps have one, so nobody mistakes one for the other. */
export const laneNo = (n: StationNo) => `0${n}`;

export type LaneState = 'todo' | 'now' | 'done';
export const lane = (n: StationNo, detail = '', state: LaneState = 'todo') =>
  `<li class="lane ${state}"${state === 'now' ? ' aria-current="step"' : ''}><span class="lane-n">${laneNo(n)}</span><b>${STATION_NAME[n]}</b>${detail ? `<span class="num">${safe(detail)}</span>` : ''}</li>`;
export const lanes = (items: readonly string[]) => `<ol class="lanes">${items.join('')}</ol>`;

/** One change in time, from where the one before it left the block. Zero is the earlier session. */
interface Tape { from: number; to: number }
/** Up to this many seconds, each one is its own piece of tape. */
const COUNTABLE = 45;
function tape({ from, to }: Tape, min: number, max: number): string {
  const size = 10, slower = to > from, a = Math.min(from, to), b = Math.max(from, to);
  const piece = (x: number, end: number, cls: string) => `<rect class="${cls}" x="${(x - min) * size + 1}" y="0" width="${(end - x) * size - 2}" height="10"/>`;
  const cut = Math.min(Math.max(0, a), b);
  // Seconds past the line are the charge. Those before it only give back what had been gained.
  const parts = slower ? [[a, cut, 'back'], [cut, b, 'charge']] as const : [[a, b, 'gain']] as const;
  const drawn = parts.filter(([x, y]) => y > x).flatMap(([x, y, cls]) =>
    max - min <= COUNTABLE ? Array.from({ length: y - x }, (_, i) => piece(x + i, x + i + 1, cls)) : [piece(x, y, cls)]);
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
  let at = 0;
  const steps = changes.map((c) => ({ ...c, from: at, to: (at += c.s) }));
  const ends = steps.map((x) => x.to), min = Math.min(0, ...ends), max = Math.max(1, ...ends);
  const row = (text: string, was: number, is: number, t: Tape, cls: string) =>
    `<div class="${cls}"><p>${sentence(text)}</p><p class="was num">${clock(was)} to ${clock(is)}</p>${tape(t, min, max)}</div>`;
  return `<div class="cost"><p class="lane now"><span class="lane-n">${laneNo(station)}</span><b>${STATION_NAME[station]}${d.nextRun === null ? '' : ' and the next run'}</b></p>`
    + steps.map((x, i) => row(words[i]!, x.was, x.is, x, 'cost-row')).join('')
    + row(words.at(-1)!, before.totalS, now.totalS, { from: 0, to: d.net }, `cost-net${d.net > 0 ? ' slower' : ''}`) + '</div>';
}
