// The screens of the product as HTML text. They only draw: what they say comes from src/core. The demo
// of the home page is drawn with these same functions, so it cannot look better than the product.
import { clock, otherName, type Template } from '../core/hevy.ts';
import { madeFrom } from '../core/own.ts';
import { RPE_VALUES } from '../core/marker.ts';
import { missingData, type Analysis, type BlockResult, type Mismatch } from '../core/netblock.ts';
import type { NextSession } from '../core/next.ts';
import type { Plan, PlannedStation } from '../core/plan.ts';
import { DEFAULT_PACE_S_PER_KM, TRANSITIONS, TRANSITION_ESTIMATE_S } from '../core/plan.ts';
import { DIVISION_LABEL, FORMAT_LABEL, FRACTION, STATION_NAME, isPracticeFormat, runDistanceM, type StationNo, type Unit } from '../core/rules.ts';
import { SEGMENTS, activeS, elapsedS, isPartial, roxzoneS, segIndex, type Performed, type SessionRecord } from '../core/segments.ts';
import { optionByCode, type StationOption } from '../core/stations.ts';
import { costBlock, laneNo, safe } from './parts.ts';
import { paceOf, segmentName, type Fields, type Pace } from './session.ts';
import { notComparable } from './words.ts';

export const amount = (unit: Unit, value: number) => (unit === 'm' ? `${value.toLocaleString('en-US')} m` : unit === 'reps' ? `${value} reps` : `${clock(value)} of work`);
const opt = (value: string, text: string, chosen: boolean) => `<option value="${safe(value)}"${chosen ? ' selected' : ''}>${safe(text)}</option>`;
/** `figures`: short values that never break. Without it, a long one goes on below. */
export const list = (rows: readonly (readonly [string, string])[], figures = true) => `<ul class="list">${rows.map(([a, b]) => `<li><b>${safe(a)}</b><span${figures ? ' class="num"' : ''}>${safe(b)}</span></li>`).join('')}</ul>`;
export const day = (s: number) => new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** What an exercise is next to the race. A substitute never passes for the station. */
export const standing = (o: StationOption) => (o.basis === 'race' ? o.changes : `In place of ${STATION_NAME[o.station]}. ${o.changes}`);

export const time = clock;
/** One line for a session in a list. */
export const headline = (a: Analysis) => {
  const n = a.blocks.filter((b) => b.status === 'valid').length, loss = a.biggestLoss;
  return !n ? 'Nothing equal before it to compare with' : loss ? `Biggest loss: ${STATION_NAME[loss.station]}, ${loss.net}s` : `${n} ${n === 1 ? 'block' : 'blocks'} compared, none lost time`;
};

// ------------------------------------------------------------------ plan
const field = (o: StationOption, k: keyof Fields, label: string, value: string, more = '') =>
  `<label>${label}<input id="${o.code}-${k}" data-field="${k}" data-code="${o.code}" value="${safe(value)}" autocomplete="off" ${more}></label>`;
/** What makes the work of a station comparable: load, level and machine. */
export function effort(o: StationOption, planned: number | null, f: Fields = {}, note: string | null = null): string {
  const out = [
    ...(o.load === 'race' || o.load === 'self' ? [field(o, 'load', `Load in kg${o.perHand ? ', per hand' : note ? `, ${note}` : ''}`, f.load ?? (planned === null ? '' : String(planned)), 'inputmode="decimal"')] : []),
    ...(o.load === 'level' ? [field(o, 'level', 'Machine level', f.level ?? '', 'inputmode="decimal"')] : []),
    ...(o.machine ? [field(o, 'machine', 'Name for the machine, band or floor', f.machine ?? '', 'placeholder="GYM-A"')] : []),
  ];
  return out.length ? `<div class="two">${out.join('')}</div>` : '';
}
/** One station of the plan. `edit` adds the controls. */
export function planned(s: PlannedStation, f: Record<string, Fields>, edit = true): string {
  const o = s.option;
  const head = `<p class="lane"><span class="lane-n">${laneNo(s.station)}</span><b>${safe(o?.name ?? STATION_NAME[s.station])}</b><span class="num">${o && s.target ? amount(s.target.unit, s.target.value) : 'No option'}</span></p>`;
  if (!o) return `<li class="stop">${head}<p class="small">Nothing safe to do here with this gear. Add equipment, or go on without it: the session will be partial.</p></li>`;
  const swap = edit && s.alternatives.length ? `<label>Exercise at station ${s.station}<select id="swap-${s.station}" data-swap="${s.station}">${[o.code, ...s.alternatives].map((c) => opt(c, optionByCode(c)!.name, c === o.code)).join('')}</select></label>` : '';
  const controls = edit ? swap + effort(o, s.loadKg, f[o.code], o.basis === 'race' ? s.race.loadNote : null) : '';
  return `<li class="stop">${head}<p class="small">${safe(standing(o))}</p>${controls && `<details id="d-${s.station}"><summary>Change exercise or load</summary>${controls}</details>`}</li>`;
}
export const plannedAll = (p: Plan, f: Record<string, Fields>, edit = true) => `<ol class="lanes">${p.stations.map((s) => planned(s, f, edit)).join('')}</ol>`;
/** What the estimate is made of, and the pace it assumes. */
const breakdown = (p: Plan) => list([
  [`Runs, ${8 * FRACTION[p.input.format]} km at ${clock(p.paceSPerKm)}/km`, clock(p.parts.runS)], ['Stations', clock(p.parts.stationsS)],
  [`Transitions, ${TRANSITIONS} of ${TRANSITION_ESTIMATE_S} s`, clock(p.parts.transitionsS)], ['Estimated total', clock(p.estimateS)],
]) + `<p class="small">${p.input.paceSPerKm === undefined ? `${clock(p.paceSPerKm)}/km is our assumption.` : `${clock(p.paceSPerKm)}/km is the pace you gave.`} Each station has a fixed time of ours. An estimate, not your goal.</p>`;
/** Changes the estimate and nothing else of the plan. */
export const paceField = (x: Pace) => `<fieldset><legend>Your run pace per km, optional</legend><div class="two">${([['min', 'Minutes', String(Math.floor(DEFAULT_PACE_S_PER_KM / 60))], ['sec', 'Seconds', String(DEFAULT_PACE_S_PER_KM % 60).padStart(2, '0')]] as const)
  .map(([k, label, hint]) => `<label>${label}<input id="pace-${k}" data-pace="${k}" value="${safe(x[k])}" placeholder="${hint}" inputmode="numeric" maxlength="2" autocomplete="off" aria-describedby="paceWhy"></label>`).join('')}</div><p id="paceWhy" role="status">${safe(paceOf(x).why ?? '')}</p></fieldset>`;
/** Whether it fits, said as it is, with only the ways out that the engine has checked. */
export function fit(p: Plan): string {
  const about = Math.ceil(p.estimateS / 60), time = p.conflicts.find((c) => c.kind === 'time');
  const others = p.conflicts.filter((c) => c !== time).map((c) => `<p class="notice warn"><span>${safe(c.message)}</span></p>`).join('');
  const ways = p.alternatives.map((a) => a.kind === 'format' ? `<button class="quiet" data-do="format" data-to="${a.format}">Change to ${FORMAT_LABEL[a.format]}</button>` : `<button class="quiet" data-do="minutes" data-to="${a.minutes}">Change to ${a.minutes} min</button>`).join('');
  return others + (time
    ? `<p class="notice warn"><span>It does not fit. ${safe(time.message)}${ways ? '' : others ? ' Less volume would not solve the rest.' : ' No shorter format or longer time here fits either.'}</span></p>${ways && `<p class="row">${ways}</p>`}`
    : `<p class="notice"><span>About ${about} min of ${p.input.minutes}.</span></p>`) + breakdown(p);
}

// ------------------------------------------------------------------ race
export interface RaceShown { segment: number; paused: boolean; segmentS: number; activeS: number; canUndo: boolean; ending?: boolean }
const detail = (i: number, p: Plan, f: Record<string, Fields>): string => {
  const s = SEGMENTS[i]!;
  if (s.kind === 'run') return amount('m', runDistanceM(p.input.format));
  if (s.kind !== 'station') return s.kind === 'in' ? `Walk to station ${laneNo(s.n)}` : 'Walk back to the run';
  const x = p.stations[s.n - 1]!, o = x.option;
  if (!o || !x.target) return 'Tap Next to go on. This time is not counted.';
  const g = f[o.code] ?? {}, kg = o.load === 'race' || o.load === 'self' ? g.load ?? (x.loadKg === null ? '' : String(x.loadKg)) : '';
  return [amount(x.target.unit, x.target.value), kg && `${kg} kg${o.perHand ? ' per hand' : ''}`, o.load === 'level' && g.level ? `level ${g.level}` : ''].filter(Boolean).join(' · ');
};
/** `live`: the buttons work. Without it, the same screen is only a picture for the demo. */
export function race(r: RaceShown, p: Plan, f: Record<string, Fields>, live = true): string {
  const s = SEGMENTS[r.segment]!, o = s.kind === 'station' ? p.stations[s.n - 1]!.option : null, next = SEGMENTS[r.segment + 1];
  const h = live ? 'h1' : 'h3';
  return `<section class="race"${live ? '' : ' aria-label="The race clock, as an example"'}>
<${h} class="seg">${s.kind === 'station' ? `<span class="lane-n">${laneNo(s.n)}</span> ` : ''}${safe(segmentName(r.segment, p))}</${h}>
<p class="lead num">${safe(detail(r.segment, p, f))}${o && o.basis !== 'race' ? `<br>In place of ${STATION_NAME[o.station]}` : ''}</p>
<p class="clock"${live ? ' id="segClock" role="timer" aria-live="off"' : ''}>${clock(r.segmentS)}</p>
<p class="num">Total <b${live ? ' id="allClock"' : ''}>${clock(r.activeS)}</b> · ${r.segment + 1} of ${SEGMENTS.length}</p>
${live ? `${r.paused ? '<p class="notice warn"><span>Paused. This time is not counted.</span></p>' : ''}
<div class="pads"><button id="undo" class="quiet" data-do="undo"${r.canUndo ? '' : ' disabled'}>Undo</button>${r.paused ? '<button class="quiet" data-do="end" id="end">End early</button>' : '<button id="pause" class="quiet" data-do="pause">Pause</button>'}</div>
${r.ending ? '<p class="notice warn"><span>End here? What you have not completed is left out, and the session is saved as partial.</span></p><div class="pads"><button id="keep" class="quiet" data-do="keep">Keep going</button><button class="danger" id="endYes" data-do="endYes">End session</button></div>' : ''}
<button id="next" class="next" data-do="${r.paused ? 'resume' : 'next'}">${r.paused ? 'Resume' : `Next<span>${next ? safe(segmentName(next.index, p)) : 'Finish'}</span>`}</button>` : `<p class="next" aria-hidden="true">Next<span>${next ? safe(segmentName(next.index, p)) : 'Finish'}</span></p>`}</section>`;
}

// ------------------------------------------------------------------ result
export const title = (r: SessionRecord) => `${FORMAT_LABEL[r.format]}${isPracticeFormat(r.format) ? ' practice' : ''} · ${DIVISION_LABEL[r.division]}`;
export const totals = (r: SessionRecord) => list([['Active', clock(activeS(r))], ['Elapsed, with pauses', clock(elapsedS(r))], ['Roxzone', clock(roxzoneS(r))], ['Segments completed', `${r.splits.filter((s) => s !== null).length} of ${SEGMENTS.length}`]])
  + (isPartial(r) ? '<p class="small">Partial session. What was not completed is left out.</p>' : '');

const WHY: Partial<Record<Mismatch, string>> = {
  division: 'Your earlier sessions are in another division.', format: 'Your earlier sessions are in another format.', run_mode: 'You ran on another surface.',
  exercise: 'You did another exercise here last time.', work: 'You did another amount of work here last time.', load: 'You used another load last time.', level: 'You used another level last time.',
  machine: 'You used another machine last time.', not_performed: 'It was not completed in both sessions.',
};
/** Why a block has no comparison, without guessing what it would have been. */
export function noComparison(b: BlockResult, mine: Performed | null): string {
  if (b.status === 'baseline') return 'First session of this kind. The next one will be measured against it.';
  if (b.status === 'insufficient' && (!b.block || !mine)) return 'Not completed this time.';
  if (b.status === 'missing_data') { const own = mine ? missingData(mine) : []; return own.length ? notComparable(own) : 'Your earlier session did not say its level, weight or machine.'; }
  return `${WHY[b.reason!] ?? 'There is nothing equal to compare it with.'} Not compared.`;
}
function cost(b: BlockResult, r: SessionRecord): string {
  const o = optionByCode(r.stations[b.station - 1]!.code)!;
  const notes = [
    o.basis === 'race' ? '' : `Done with ${o.name}, in both sessions. It is not the race station.`,
    `Compared with ${day(b.reference!.startedAt)}.`,
    b.medianOf3 ? `Against the median of your last three: ${b.medianOf3.net === 0 ? 'the same' : `${Math.abs(b.medianOf3.net)}s ${b.medianOf3.net < 0 ? 'faster' : 'slower'}`}.` : '',
    b.earlierChanged ? 'An earlier station was different, so you may have arrived more or less tired.' : b.earlierUnknown ? 'An earlier station lacks data, so we do not know if it changed.' : '',
    b.corrected ? 'Includes a time corrected by hand.' : '',
  ].filter(Boolean);
  return `${costBlock(b.station, b.block!, b.reference!.block, b.delta!)}<p class="small">${safe(notes.join(' '))}</p>`;
}
const net = (n: number) => (n === 0 ? 'No change' : `${Math.abs(n)}s ${n < 0 ? 'faster' : 'slower'}`);
const second = (n: number) => `${n} second${n === 1 ? '' : 's'}`;
/** In the middle of a sentence. A brand keeps its capitals. */
const inSentence = (n: StationNo) => (n === 1 ? STATION_NAME[n] : STATION_NAME[n].toLowerCase());
/** The blocks of a session. The one that cost most is first, and it says so. The rest go in race order.
 *  `mine`: false for an example, which is nobody's. */
export function blocks(a: Analysis, r: SessionRecord, key = '', mine = true): string {
  const loss = a.biggestLoss && a.blocks[a.biggestLoss.station - 1]!, valid = a.blocks.filter((b) => b.status === 'valid').length;
  const whole = a.sessionDelta === null ? '' : `<p><b>Whole session: ${net(a.sessionDelta)}</b>, in active time.${a.sessionDelta < 0 && a.biggestLoss ? ` You improved overall, but the ${inSentence(a.biggestLoss.station)} cost you ${second(a.biggestLoss.net)} in its block.` : ''}</p>${
    list([['Run 1, before the first block', net(a.run1Delta!)], ['The eight blocks together', net(a.sessionDelta - a.run1Delta!)], ['Whole session', net(a.sessionDelta)]])}`;
  const top = loss ? `<h3>${mine ? 'Your' : 'The'} biggest loss</h3>${cost(loss, r)}`
    : valid ? `<p class="notice"><span>${valid === 8 ? 'No block lost time.' : valid === 1 ? 'The one block that could be compared lost no time.' : `None of the ${valid} compared blocks lost time.`}</span></p>` : '';
  const rest = a.blocks.filter((b) => b !== loss).map((b) => b.status === 'valid'
    ? `<details id="b${key}-${b.station}"><summary class="lane"><span class="lane-n">${laneNo(b.station)}</span><b>${STATION_NAME[b.station]}</b><span class="num">${net(b.delta!.net)}</span></summary>${cost(b, r)}</details>`
    : `<p class="lane"><span class="lane-n">${laneNo(b.station)}</span><b>${STATION_NAME[b.station]}</b><span class="num">${b.block ? clock(b.block.totalS) : 'No time'}</span></p><p class="small">${safe(noComparison(b, r.stations[b.station - 1]!))}</p>`).join('');
  return `${whole}${top}<h3>${loss ? 'The other blocks, in race order' : 'Blocks, in race order'}</h3>${rest}<p class="small">A block is the walk in, the station, the walk out and the next run. Blocks are compared only if division, format, run surface, exercise, work, load, level and machine are the same.</p>`;
}
/**
 * One session on its own: what each block took, and nothing about why. `known`: the history was read and
 * has nothing equal. Without it, nothing is said about what Hevy may have.
 */
export function baseline(a: Analysis, r: SessionRecord, known: boolean): string {
  const rows = a.blocks.map((b) => {
    const mine = r.stations[b.station - 1] ?? null, o = mine && optionByCode(mine.code), last = b.station === 8;
    const took = (kind: 'in' | 'station' | 'out' | 'run', n: number) => r.splits[segIndex(kind, n)] ?? null;
    const walkIn = took('in', b.station), walkOut = last ? 0 : took('out', b.station);
    const parts: [string, number | null][] = [['Station', took('station', b.station)], ['Roxzone', walkIn === null || walkOut === null ? null : walkIn + walkOut], ...(last ? [] : [['Next run', took('run', b.station + 1)] as [string, number | null]])];
    const notes = [
      o && o.basis !== 'race' ? `In place of ${STATION_NAME[b.station]}. It is not the race station.` : '',
      b.status === 'baseline' ? '' : noComparison(b, mine), b.corrected ? 'Includes a time corrected by hand.' : '',
    ].filter(Boolean).join(' ');
    return `<li class="stop"><p class="lane"><span class="lane-n">${laneNo(b.station)}</span><b>${safe(o?.name ?? STATION_NAME[b.station])}</b><span class="num">${b.block ? `Block ${clock(b.block.totalS)}` : 'No block'}</span></p>
<dl class="parts">${parts.map(([name, s]) => `<div><dt>${name}</dt><dd class="num">${s === null ? 'No time' : clock(s)}</dd></div>`).join('')}</dl>${notes && `<p class="small">${safe(notes)}</p>`}</li>`;
  }).join('');
  return `<p><b>${known ? 'Nothing equal before it in Hevy, so this is your baseline.' : 'This is your baseline.'}</b> One session says how long each block took, not why. Once it is in Hevy, the next equal session is compared with it.</p>
<ol class="lanes">${rows}</ol><p class="small">A block is the walk in, the station, the walk out and the next run. Roxzone is the two walks. The last station has no walk out and no next run.${a.run1S === null ? '' : ` Run 1, ${clock(a.run1S)}, comes before the first block.`}</p>`;
}
export function proposal(n: NextSession): string {
  if (n.kind === 'repeat') return `<p>${safe(n.why)}</p>`;
  const o = optionByCode(n.work.code)!, w = n.work;
  const on = (k: typeof n.focus) => (n.focus === k ? ' · work on this' : '');
  const load = [w.loadKg === null ? '' : `${w.loadKg} kg${o.perHand ? ' per hand' : ''}`, w.level === null ? '' : `level ${w.level}`, w.machine ?? ''].filter(Boolean).join(', ');
  return `<p>${safe(n.why)}</p><p><b>${n.rounds} rounds of block ${n.station}</b>, at the times you already did:</p>${list([
    [`${o.name}, ${amount(w.unit, w.value)}${load && `, ${load}`}`, clock(n.stationTargetS) + on('station')], ['Transitions', clock(n.transitionTargetS) + on('transition')],
    ...(n.runM === null ? [] : [[`Run, ${n.runM} m`, clock(n.runTargetS!) + on('nextRun')] as const]),
  ])}<p class="small">A practice idea from your own times. Not a training prescription.</p>`;
}

// ------------------------------------------------------------------ result: correct it, and what goes to Hevy
/** What was done at a station, to be corrected. */
export function did(s: PlannedStation, f: Fields = {}, tookS: number | null = null): string {
  const o = s.option!;
  return `<details id="w-${s.station}"><summary class="lane"><span class="lane-n">${laneNo(s.station)}</span><b>${safe(o.name)}</b></summary>
<div class="two">${field(o, 'value', { m: 'Metres done', reps: 'Reps done', s: 'Seconds of work' }[o.unit], f.value ?? String(o.unit === 's' ? tookS ?? '' : s.target!.value), `inputmode="${o.unit === 'm' ? 'decimal' : 'numeric'}"`)}
<label>RPE<select id="${o.code}-rpe" data-field="rpe" data-code="${o.code}">${opt('', 'Not set', !f.rpe)}${RPE_VALUES.map((v) => opt(String(v), String(v), f.rpe === String(v))).join('')}</select></label></div>${effort(o, s.loadKg, f, o.basis === 'race' ? s.race.loadNote : null)}</details>`;
}
/** Which Hevy exercise a station is logged under. Without the same one, nothing is chosen for the athlete. */
export function pick(key: string, name: string, o: StationOption | null, chosen: Template | null, close: readonly Template[], rest: readonly Template[], kind: 'workout' | 'routine' = 'workout', own: string | null = null): string {
  const group = (label: string, all: readonly Template[]) => (all.length ? `<optgroup label="${label}">${all.map((t) => opt(t.id, t.title, t.id === chosen?.id)).join('')}</optgroup>` : '');
  const made = madeFrom(chosen) !== null;
  const say = made ? 'It is added to your own exercises in Hevy once, and every routine uses the same one.' : !chosen ? (kind === 'routine' ? 'It stays out of the routine, and only the notes have it.' : 'Goes in the description only. Nothing is logged under another exercise.')
    : o && otherName(o, chosen) ? `Logged under “${chosen.title}”, and the ${kind === 'routine' ? 'notes say that it is' : 'description says that it was'} ${o.name}.` : '';
  return `<label>${safe(name)}<select id="pick-${key}" data-pick="${key}" data-kind="${kind}">${own ? opt('new', `Add “${own}” to my exercises`, made) : ''}${opt('', kind === 'routine' ? 'Not in the routine' : 'Description only', !chosen)}${group('Closest names', close)}${group('Others that can store it', rest)}</select></label>${say && `<p class="small">${safe(say)}</p>`}`;
}
