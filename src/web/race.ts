// The product: plan, race, result and history. What a session is, and what is kept, is in session.ts.
// How it looks is in views.ts. Saving follows the same rules as /check: the server has the last word on
// whether anything is written, and nothing is ever sent again without a check and a tap.
import { RUN_TITLES, buildRoutine, buildWorkout, canHold, matchOption, matchTemplate, readWorkout, verifySaved, type Mapping, type SavedWorkout, type Template } from '../core/hevy.ts';
import { markerIds } from '../core/marker.ts';
import { analyse } from '../core/netblock.ts';
import { proposeNext } from '../core/next.ts';
import { RUN_MODES } from '../core/plan.ts';
import { DIVISIONS, DIVISION_LABEL, FORMATS, FORMAT_LABEL, MINUTES, runDistanceM, type Division, type Format, type Minutes, type StationNo } from '../core/rules.ts';
import { DEFINITE_REFUSALS, reduceSave, type SaveEvent, type SaveKind } from '../core/save.ts';
import { SEGMENTS, type SessionRecord } from '../core/segments.ts';
import { AUX_GEAR, GEAR_LABEL, RACE_GEAR, optionByCode, type Gear, type StationOption } from '../core/stations.ts';
import { newLog, next, pause, readClock, resume, start, stop, undo, type Result } from '../core/timer.ts';
import { AFTER as EXAMPLE, compared } from './example.ts';
import { leave as leaveCheck, load as loadCheck, save as saveCheck } from './keep.ts';
import { safe } from './parts.ts';
import { again, canStart, claim, fresh, isLocked, isOurKey, leave, loadsOf, newId, paceOf, performed, planOf, read, recordOf, segmentName, stageOf, sweep, unresolved, write, type Draft, type Fields, type Pace } from './session.ts';
import * as V from './views.ts';
import { READING, WORDS, unsettled, unverified } from './words.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ------------------------------------------------------------------ what this device keeps
/** If the browser blocks its storage, everything works from memory until the page is closed. */
const memory = (): Storage => { const m = new Map<string, string>(); return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear() }; };
let kept = true;
const disk: Storage = (() => { try { localStorage.setItem('ns_race_try', '1'); localStorage.removeItem('ns_race_try'); return localStorage; } catch { kept = false; return memory(); } })();
sweep(disk, Date.now());
let draft: Draft = read(disk) ?? fresh();
/** Another tab may have gone on with the session, so every change starts from what is stored. */
function update(change: (d: Draft) => Partial<Draft>) {
  const now = (kept && read(disk)) || draft;
  draft = { ...now, ...change(now), at: Date.now() };
  const stored = write(disk, draft);
  if (stored !== kept && disk instanceof Storage) { kept = stored; say(stored ? '' : NOT_KEPT); }
}
const NOT_KEPT = 'This browser does not let us store anything. Keep this tab open until you finish, or the session is lost.';
const say = (text: string) => { $('notice').textContent = text; };

// ------------------------------------------------------------------ Hevy
let me: { connected: boolean; username?: string; account?: string; csrf?: string; since?: number } = { connected: false };
type Reading<T> = { s: 'no' } | { s: 'reading'; text: string } | { s: 'ready'; data: T } | { s: 'failed'; text: string };
interface Past { records: SessionRecord[]; edited: number; whole: boolean }
let catalogue: Reading<Template[]> = { s: 'no' }, past: Reading<Past> = { s: 'no' };
class Fail extends Error { constructor(readonly code: string, readonly body: any = {}) { super(READING[code] ?? READING.server); } }
/** The answer belongs to an account that is no longer on this page. It is dropped. */
class Left extends Error {}
let visit = new AbortController();
const GONE = ['reauth', 'other_account'];
async function call(path: string, init?: RequestInit): Promise<any> {
  const write = init?.method === 'POST', mine = visit;
  const headers = { ...(me.account ? { 'x-ns-account': me.account } : {}), ...init?.headers };
  // Reads are cancelled when the account leaves. A save on its way is not: it is on record as sent.
  const got = await fetch(path, { credentials: 'same-origin', ...init, headers, ...(write ? {} : { signal: mine.signal }) }).then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => null) }), () => null);
  if (mine !== visit) throw new Left();
  if (!got) throw new Fail(write ? 'unknown_outcome' : 'offline');
  if (!got.body) throw new Fail(write ? 'unknown_outcome' : 'server');
  if (!got.ok && !write && GONE.includes(got.body.error)) { part(); say(READING[got.body.error]!); render(); throw new Left(); }
  if (!got.ok) throw new Fail(got.body.error ?? 'server', got.body);
  return got.body;
}
/** Everything that came from Hevy goes with the account. The session of this device stays. */
function part() { visit.abort(); visit = new AbortController(); me = { connected: false }; catalogue = { s: 'no' }; past = { s: 'no' }; ticked = null; }

const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('ns_check') : null;
if (tabs) tabs.onmessage = ({ data: n }: MessageEvent<{ left: string } | { now: string | null }>) => {
  if ('left' in n ? n.left === me.account : n.now !== (me.account ?? null)) void whoIs();
};
let asked = 0;
async function whoIs() {
  const turn = ++asked;
  let now: typeof me;
  try { now = await call('/api/session'); } catch { return; }
  if (turn !== asked || (now.connected === me.connected && now.account === me.account)) { if (turn === asked) me = now; return; }
  part(); me = now;
  if (me.account) {
    try { draft = claim(disk, (kept && read(disk)) || draft, me.account, Date.now()); write(disk, draft = { ...draft, at: Date.now() }); } catch { say('There is a session of another Hevy account on this device, and this browser cannot put it aside. Connect that account first.'); me = { connected: false }; }
    tabs?.postMessage({ now: me.account ?? null, since: me.since ?? 0 });
  }
  render();
}
async function disconnect() {
  const account = me.account;
  let closed: { account?: string | null; at?: number } = {};
  try { closed = await call('/api/logout', { method: 'POST' }); } catch (e) { if (!(e instanceof Fail && e.code === 'other_account')) return say(READING.server!); }
  part();
  if (account) {
    const at = closed.account === account ? closed.at ?? null : null;
    // The connection check keeps its own things. Its rule for Disconnect is applied here too.
    try { saveCheck(localStorage, account, leaveCheck(loadCheck(localStorage, account), Date.now(), at), Date.now()); } catch { /* storage is blocked */ }
    tabs?.postMessage({ left: account, at });
  }
  update((d) => leave(d));
  say(draft.log ? 'Disconnected. Your session is not in Hevy yet, so it stays on this device.' : '');
  render();
}

async function readCatalogue() {
  if (catalogue.s === 'reading' || catalogue.s === 'ready') return;
  catalogue = { s: 'reading', text: 'Reading your exercise list…' }; render();
  try {
    const all: Template[] = [];
    for (let p = 1, n = 1; p <= n && p <= 40; p++) { const x = await call(`/api/templates?page=${p}`); all.push(...x.items); n = x.pageCount; }
    // The server refuses these characters in a name, because of the marker.
    catalogue = { s: 'ready', data: all.filter((t) => !/[[\]\n\r]/.test(t.title)) };
  } catch (e) { if (e instanceof Left) return; catalogue = { s: 'failed', text: (e as Error).message }; }
  render();
}
const MAX_PAGES = 100;
async function readPast() {
  if (past.s === 'reading' || past.s === 'ready') return;
  past = { s: 'reading', text: 'Reading your sessions from Hevy…' }; render();
  try {
    const records: SessionRecord[] = [];
    let edited = 0, n = 1, p = 1;
    for (; p <= n && p <= MAX_PAGES; p++) {
      const x = await call(`/api/workouts?page=${p}`); n = x.pageCount;
      for (const w of x.items as SavedWorkout[]) {
        const r = readWorkout(w);
        if (r.ok) { if (!records.some((y) => y.id === r.record.id)) records.push(r.record); } else if (markerIds(w.description).length) edited++;
      }
      if (n > 1) { past = { s: 'reading', text: `Reading your sessions from Hevy: page ${p} of ${n}…` }; const e = $('pastState'); if (e) e.textContent = past.text; }
    }
    past = { s: 'ready', data: { records: records.sort((a, b) => b.startedAt - a.startedAt), edited, whole: p > n } };
  } catch (e) { if (e instanceof Left) return; past = { s: 'failed', text: (e as Error).message }; }
  render();
}

// ------------------------------------------------------------------ exercises in Hevy
const all = () => (catalogue.s === 'ready' ? catalogue.data : []);
const slim = (t: Template): Template => ({ id: t.id, title: t.title, type: t.type });
const matchOf = (o: StationOption | null) => (o ? matchOption(o, all()) : matchTemplate(RUN_TITLES, 'm', all().filter((t) => t.type === 'distance_duration')));
/** Only the same exercise by name is chosen alone. Anything else is the athlete's choice, or nothing. */
const chosen = (key: string, o: StationOption | null): Template | null => { const p = draft.picks[key]; if (p !== undefined) return p; const m = matchOf(o).exact; return m && slim(m); };
function mappingOf(options: readonly (StationOption | null)[]): Mapping {
  return { run: chosen('run', null), stations: Object.fromEntries(options.map((o, i) => [i + 1, o && chosen(o.code, o)])) };
}
function picker(options: readonly (StationOption | null)[]): string {
  const one = (key: string, name: string, o: StationOption | null) => {
    const m = matchOf(o), close = [...(m.exact ? [m.exact] : []), ...m.suggestions];
    const rest = all().filter((t) => (o ? canHold(t, o.unit) : t.type === 'distance_duration') && !close.includes(t)).sort((a, b) => a.title.localeCompare(b.title));
    return V.pick(key, name, o, chosen(key, o), close, rest);
  };
  const open = options.filter((o) => o && !chosen(o.code, o)).length;
  return `<details id="picks"><summary>Exercises in Hevy${open ? `: ${open} only in the description` : ''}</summary>${one('run', 'Runs', null)}${options.map((o) => (o ? one(o.code, `${o.station}. ${o.name}`, o) : '')).join('')}</details>`;
}

// ------------------------------------------------------------------ screens
/** The tick belongs to one exact content. Any change takes it back. */
let ticked: SaveKind | null = null;
let ending = false, preparing = false;
/** The last answer about a save without one. */
const answers: Partial<Record<SaveKind, { text: string; candidate?: { id: string; title: string; when: string } }>> = {};
const readBack: { text: string; ok: boolean | null } = { text: '', ok: null };
const CONNECT = '/auth/start?to=/';
const inHistory = () => location.hash === '#history';
const stage = () => stageOf(draft, Date.now());
const attempt = <T>(f: () => T): { ok: T; why?: undefined } | { ok?: undefined; why: string } => { try { return { ok: f() }; } catch (e) { return { why: e instanceof Error ? e.message : 'Check the values.' }; } };
const notice = (text: string, kind = '') => `<p class="notice ${kind}"><span>${safe(text)}</span></p>`;
const options = () => planOf(draft.setup).stations.map((s) => s.option);

function choices<T extends string | number>(name: string, legend: string, values: readonly T[], now: T, text: (v: T) => string) {
  return `<fieldset><legend>${legend}</legend><div class="two">${values.map((v) => `<label class="choice"><input type="radio" id="${name}-${v}" name="${name}" value="${v}"${v === now ? ' checked' : ''}>${text(v)}</label>`).join('')}</div></fieldset>`;
}
const gearList = (legend: string, all: readonly Gear[]) => `<fieldset><legend>${legend}</legend>${all.map((g) => `<label class="choice"><input type="checkbox" id="gear-${g}" data-gear="${g}"${draft.setup.gear.includes(g) ? ' checked' : ''}>${GEAR_LABEL[g]}</label>`).join('')}</fieldset>`;
const estimated = () => planOf(draft.setup, paceOf(draft.pace).s);
const startWord = (p: ReturnType<typeof estimated>) => (p.conflicts.length && canStart(p) ? 'Start anyway' : 'Start race');
function planScreen(): string {
  const s = draft.setup, p = estimated();
  return `<h1>Plan your session</h1><p class="lead">All eight stations, in race order, with the gear you have.</p>
<section><h2>You</h2><label>Division<select id="division">${DIVISIONS.map((d) => `<option value="${d}"${d === s.division ? ' selected' : ''}>${DIVISION_LABEL[d]}</option>`).join('')}</select></label>
${choices('format', 'Format', FORMATS, s.format, (f) => `<span>${FORMAT_LABEL[f]}<br><span class="small num">${runDistanceM(f).toLocaleString('en-US')} m runs</span></span>`)}
${choices('minutes', 'Time you have', MINUTES, s.minutes, (m) => `${m} min`)}
<label>Where you run<select id="runMode">${RUN_MODES.map((m) => `<option value="${m}"${m === s.runMode ? ' selected' : ''}>${{ treadmill: 'Treadmill', outdoor: 'Outdoor', track: 'Track' }[m]}</option>`).join('')}</select></label></section>
<section><h2>Your gym</h2><p>Untick what it does not have.</p>${gearList('Race equipment', RACE_GEAR)}${gearList('Other equipment', AUX_GEAR)}</section>
<section id="thePlan"><h2>Your plan</h2><div id="fit" role="status">${V.fit(p)}</div>${V.paceField(draft.pace)}${V.plannedAll(p, draft.fields)}<p class="small">Substitutes have targets of their own. They are starting points, not conversions of the race.</p></section>
<section id="routine"><h2>Keep it as a routine</h2>${routineBox()}</section>
<div class="actionbar"><p id="startWhy" class="small" hidden></p><button id="start" data-do="start"${canStart(p) ? '' : ' disabled'}>${startWord(p)}</button></div>`;
}
function routineBox(): string {
  const r = draft.routine;
  if (r && r.state.s !== 'rejected') return saveBox('routine');
  const refused = r?.state.s === 'rejected' ? notice(WORDS[r.state.why] ?? 'Not saved.', 'error') : '';
  const intro = `${refused}<p>Creates a new routine in Hevy with this plan. It is apart from your results, and changes nothing that is already there.</p>`;
  if (!me.connected) return `${intro}<a class="button quiet" href="${CONNECT}">Connect with Hevy</a>`;
  if (!preparing) return `${intro}<button class="quiet" id="prepare" data-do="prepare">Prepare the routine</button>`;
  if (catalogue.s !== 'ready') return intro + waiting(catalogue, 'catalogue');
  const made = attempt(() => { const p = planOf(draft.setup); return buildRoutine(p, mappingOf(options()), '0000000000', loadsOf(draft, p)).routine; });
  return `${intro}${picker(options())}<h3>This is what will be created</h3>${made.ok ? `<pre>${safe(made.ok.notes)}</pre>${tick('routine', 'Create this new routine in my Hevy account')}<button class="quiet" id="saveRoutine" data-do="saveRoutine" disabled>Save new routine</button>` : notice(made.why, 'warn')}`;
}
const tick = (kind: SaveKind, text: string) => `<label class="check"><input type="checkbox" id="tick-${kind}" data-tick="${kind}">${text}</label>`;
const waiting = (r: Reading<unknown>, what: 'catalogue' | 'past') => r.s === 'failed' ? `${notice(r.text, 'warn')}<button class="quiet" id="retry-${what}" data-do="read-${what}">Try again</button>`
  : `<p role="status"${what === 'past' ? ' id="pastState"' : ''}>${r.s === 'reading' ? safe(r.text) : 'Reading…'}</p>`;

function raceScreen(): string {
  const c = readClock(draft.log!, Date.now());
  return V.race({ segment: c.segment, paused: c.phase === 'paused', segmentS: Math.floor(c.segmentMs / 1000), activeS: Math.floor(c.activeMs / 1000), canUndo: c.completed > 0, ending: ending && c.phase === 'paused' }, planOf(draft.setup), draft.fields);
}

/** What the result is about: what was sent, or what can still be corrected. */
const record = () => (isLocked(draft) ? { ok: draft.workout!.record } : attempt(() => recordOf(draft)));
function costBox(): string {
  const r = record(), known = past.s === 'ready';
  if (!r.ok) return '<h2>Your blocks</h2>';
  const a = analyse(r.ok, past.s === 'ready' ? past.data.records : []);
  const long = past.s === 'ready' && !past.data.whole ? notice('Your list in Hevy is very long, so only the most recent part was read.', 'warn') : '';
  const after = known ? `<h3>Your next session</h3>${V.proposal(proposeNext(r.ok, a))}` : '';
  if (a.blocks.some((b) => b.status === 'valid')) return `<h2>What each station cost</h2>${long}${V.blocks(a, r.ok)}${after}`;
  // The times of this session need nobody's account. Only comparing them does.
  return `<h2>Your blocks</h2>${long}${!known && me.connected ? waiting(past, 'past') : ''}${V.baseline(a, r.ok, known)}${exampleBox()}${after}`;
}
/** Two made-up sessions, compared here and now by the engine. They never mix with those of the athlete. */
let showing = false;
const exampleBox = () => `<p>This is what a second session tells you, with made-up times.</p><p class="row"><button class="quiet" id="seeCompared" data-do="example" aria-expanded="${showing}">${showing ? 'Hide the example' : 'See it compared'}</button></p>${showing ? `<div class="example" id="example"><h3>Example, not your times</h3><p class="small">Two made-up sessions of one plan, a week apart. Not a real athlete. The Roxcost engine compares them as it would compare yours, and nothing here is saved.</p>${V.blocks(compared(), EXAMPLE, 'example', false)}</div>` : ''}`;
function previewBox(): string {
  const r = record();
  if (!r.ok) return notice(r.why!, 'warn');
  const made = attempt(() => buildWorkout(r.ok!, mappingOf(options())).workout);
  return made.ok ? `<h3>This is what will be saved</h3><p class="small">“${safe(made.ok.title)}”, private. ${made.ok.exercises.length} exercises, and this description:</p><pre>${safe(made.ok.description)}</pre>` : notice(made.why, 'warn');
}
function resultScreen(): string {
  const r = record(), p = planOf(draft.setup), locked = isLocked(draft), w = draft.workout;
  const splits = r.ok?.splits ?? [];
  const correct = locked ? '' : `<section id="correct"><h2>Correct it</h2><p>If you tapped late or did something else, write what really happened.</p>
<form id="splitForm" autocomplete="off"><label>Time to correct<select id="split">${SEGMENTS.filter((s) => splits[s.index] != null).map((s) => `<option value="${s.index}">${s.index + 1}. ${safe(segmentName(s.index, p))} · ${V.time(splits[s.index]!)}${r.ok!.edited.includes(s.index) ? ' (corrected)' : ''}</option>`).join('')}</select></label>
<div class="two"><label>Minutes<input id="splitMin" inputmode="numeric" maxlength="3"></label><label>Seconds<input id="splitSec" inputmode="numeric" maxlength="2"></label></div><p id="splitWhy" role="status"></p><button class="quiet">Correct this time</button></form>
<h3>What you did</h3>${p.stations.filter((s) => s.option && (r.ok ? r.ok.stations[s.station - 1] : true)).map((s) => V.did(s, draft.fields[s.option!.code])).join('')}
<p class="row"><button class="quiet" id="backToRace" data-do="undo">Back to the race</button></p><p class="small">Takes back the last tap. The clock has been running since then.</p></section>`;
  const save = !w || w.state.s === 'rejected'
    ? `${w?.state.s === 'rejected' ? notice(WORDS[w.state.why] ?? 'Not saved.', 'error') : ''}${me.connected ? '' : '<p>Save this and compare it next time. If Hevy already has an equal session of yours, it is compared as soon as you connect.</p>'}<p>It goes to your own account as a private workout. Nothing is sent until you confirm it.</p>${!me.connected ? '' : catalogue.s === 'ready' ? `${picker(options())}<div id="preview">${previewBox()}</div>` : waiting(catalogue, 'catalogue')}`
    : saveBox('workout');
  const bar = w?.state.s === 'saved' ? '<div class="actionbar"><button id="again" data-do="again">Plan the next session</button></div>'
    : w && w.state.s !== 'rejected' ? ''
    : !me.connected ? `<div class="actionbar"><p class="small">Save this and compare it next time.</p><a class="button" id="connect" href="${CONNECT}">Connect with Hevy to save</a></div>`
    : `<div class="actionbar">${tick('workout', 'I really did this work')}<button id="saveWorkout" data-do="saveWorkout" disabled>Save completed workout</button></div>`;
  return `<h1>Your result</h1>${r.ok ? `<p class="lead">${V.title(r.ok)} · ${V.day(r.ok.startedAt)}</p>` : ''}<div id="totals">${r.ok ? V.totals(r.ok) : notice(r.why!, 'warn')}</div>
<section><div id="cost">${costBox()}</div></section>${correct}
<section id="saving"><h2>Save to Hevy</h2>${save}</section>
${w && w.state.s !== 'rejected' ? '' : `<section><h2>Leave it</h2>${dropping ? `${notice('This session is not in Hevy. If you delete it, it is gone.', 'warn')}<p class="row"><button class="quiet" id="dropNo" data-do="dropNo">Keep it</button><button class="danger" id="dropYes" data-do="dropYes">Delete this session</button></p>` : '<button class="quiet" id="drop" data-do="drop">Delete without saving</button>'}</section>`}${bar}`;
}
let dropping = false;
/** A save that is on its way, has no answer, or is done. The same for a workout and a routine. */
function saveBox(kind: SaveKind): string {
  const s = draft[kind]!.state, a = answers[kind], mine = me.connected && me.account === draft.owner;
  if (s.s === 'saved') return `${notice(kind === 'workout' ? 'Saved in Hevy.' : 'The new routine is in Hevy.')}${kind === 'workout' ? `${readBack.text ? `<p>${safe(readBack.text)}</p>` : ''}${readBack.ok === null && mine ? '<button class="quiet" id="readBack" data-do="readBack">Read it back</button>' : ''}<p class="small">Open it in Hevy and check by eye that it is private. Hevy does not tell us that setting.</p>` : '<button class="quiet" id="closeRoutine" data-do="closeRoutine">Done</button>'}`;
  if (s.s === 'sending') return '<div class="save" role="status"><p>Saving…</p></div>';
  if (s.s !== 'pending') return '';
  const text = s.checked ? `We looked through every ${kind} in Hevy and it is not there. You can save it again.` : a?.text ?? `We did not get a clear answer from Hevy. Your ${kind} may already be there, so check before saving it again.`;
  const c = a?.candidate;
  return `<div class="save" role="status"><p>${safe(text)}</p>${c ? `<p>“${safe(c.title)}”, ${safe(new Date(c.when).toLocaleString('en-GB'))}</p>` : ''}<p class="row">${!mine ? `<a class="button" href="${CONNECT}">Connect to check</a>` : `${c ? `<button id="accept-${kind}" data-do="accept" data-kind="${kind}" data-to="${safe(c.id)}">It is this one</button>` : ''}<button id="check-${kind}" data-do="check" data-kind="${kind}"${c ? ' class="quiet"' : ''}>Check in Hevy</button>${s.checked ? `<button id="resend-${kind}" class="quiet" data-do="resend" data-kind="${kind}">Save again</button>` : ''}`}${a || !mine ? `<button id="forget-${kind}" class="quiet" data-do="forget" data-kind="${kind}">Stop checking and close it</button>` : ''}</p></div>`;
}

function historyScreen(): string {
  const top = '<h1>History</h1><p class="lead">Your Roxcost sessions, read from your own Hevy account.</p>';
  if (!me.connected) return `${top}<p>Connect to see them. We keep no copy: they live in Hevy.</p><div class="actionbar"><a class="button" href="${CONNECT}">Connect with Hevy</a></div>`;
  if (past.s !== 'ready') return top + waiting(past, 'past');
  const { records, edited, whole } = past.data;
  return `${top}${whole ? '' : notice('Your list in Hevy is very long, so only the most recent part was read.', 'warn')}
${records.length ? records.map((r) => { const a = analyse(r, records); return `<section><h2>${V.day(r.startedAt)}</h2><p class="lead">${V.title(r)}</p>${V.totals(r)}<details id="h-${r.id}"><summary>${V.headline(a)}</summary>${V.blocks(a, r, r.id)}</details></section>`; }).join('') : '<p>There are no Roxcost sessions in this account yet.</p>'}
${edited ? `<p class="small">${edited} more ${edited === 1 ? 'was' : 'were'} changed in Hevy or cannot be read whole, so ${edited === 1 ? 'it is' : 'they are'} left out of every comparison.</p>` : ''}
<button class="quiet" id="reread" data-do="reread">Read again</button>`;
}

const app = $('app');
function render() {
  const focus = document.activeElement?.id, open = new Set([...app.querySelectorAll('details[open]')].map((d) => d.id));
  const now = inHistory() ? 'history' : stage(), same = app.dataset.at === now;
  if (now !== 'race') ending = false;
  ticked = null;
  app.dataset.at = now;
  app.innerHTML = now === 'history' ? historyScreen() : now === 'plan' ? planScreen() : now === 'race' ? raceScreen() : resultScreen();
  for (const d of app.querySelectorAll('details')) if (same && open.has(d.id)) d.open = true;
  if (now === 'result') fillSplit();
  if (same && focus) $(focus)?.focus({ preventScroll: true }); else if (!same) scrollTo(0, 0);
  for (const [id, on] of [['toSession', now !== 'history'], ['toHistory', now === 'history']] as const) if (on) $(id).setAttribute('aria-current', 'page'); else $(id).removeAttribute('aria-current');
  $('account').innerHTML = me.connected ? `Connected as ${safe(me.username ?? '')}. <button class="quiet" id="logout" data-do="logout">Disconnect</button>` : 'Not connected to Hevy.';
  if (me.connected && now === 'result' && !isLocked(draft) && catalogue.s === 'no') void readCatalogue();
  if (me.connected && (now === 'result' || now === 'history') && past.s === 'no') void readPast();
  void keepAwake(now === 'race');
}
/** After typing. Only what depends on it is drawn again, so that nobody loses the field or the next tap. */
function refresh() {
  const r = record();
  if ($('totals')) $('totals').innerHTML = r.ok ? V.totals(r.ok) : notice(r.why!, 'warn');
  if ($('cost')) $('cost').innerHTML = costBox();
  if ($('preview')) $('preview').innerHTML = previewBox();
  untick();
}
function untick() {
  ticked = null;
  for (const t of app.querySelectorAll<HTMLInputElement>('[data-tick]')) t.checked = false;
  for (const id of ['saveWorkout', 'saveRoutine']) if ($(id)) $<HTMLButtonElement>(id).disabled = true;
}
function fillSplit() {
  const i = $<HTMLSelectElement>('split')?.value, r = record();
  if (!i || !r.ok) return;
  const s = r.ok.splits[Number(i)]!;
  $<HTMLInputElement>('splitMin').value = String(Math.floor(s / 60)); $<HTMLInputElement>('splitSec').value = String(s % 60); $('splitWhy').textContent = '';
}

// ------------------------------------------------------------------ race clock
setInterval(() => {
  if (!draft.log || app.dataset.at !== 'race') return;
  const c = readClock(draft.log, Date.now());
  if ($('segClock')) { $('segClock').textContent = V.time(Math.floor(c.segmentMs / 1000)); $('allClock').textContent = V.time(Math.floor(c.activeMs / 1000)); }
}, 200);
/** Every event is stored before anything is drawn. The clock is only what the events say. */
function tap(f: (log: NonNullable<Draft['log']>) => Result) {
  let ok = false;
  update((d) => {
    const r = d.log && f(d.log); ok = !!r?.ok;
    if (!r?.ok) return {};
    // A correction belongs to a time that was completed. If that one is undone, it goes too.
    const done = readClock(r.log, Date.now()).completed;
    return { log: r.log, edits: Object.fromEntries(Object.entries(d.edits).filter(([i]) => Number(i) < done)) };
  });
  if (ok) { ending = false; render(); }
}
let lock: { release(): Promise<void>; released: boolean } | null = null, locking = false;
async function keepAwake(on: boolean) {
  const api = (navigator as { wakeLock?: { request(type: 'screen'): Promise<NonNullable<typeof lock>> } }).wakeLock;
  if (!on) { const l = lock; lock = null; await l?.release().catch(() => {}); return; }
  if (!api || locking || (lock && !lock.released) || document.visibilityState !== 'visible') return;
  locking = true;
  // Refused with low battery, for instance. The clock does not depend on it.
  try { lock = await api.request('screen'); } catch { lock = null; }
  locking = false;
  if (app.dataset.at !== 'race') void keepAwake(false);
}

// ------------------------------------------------------------------ saving
const PATH = { workout: '/api/workouts', routine: '/api/routines' } as const;
const idOf = (d: Draft, kind: SaveKind) => (kind === 'workout' ? d.workout?.record.id : d.routine?.id);
const step = (kind: SaveKind, e: SaveEvent) => update((d) => { const s = d[kind]; return s ? { [kind]: { ...s, state: reduceSave(s.state, e) } } : {}; });
/** The same workout may be on record under the id of another tab. From then on, that is its id. */
const adopt = (kind: SaveKind, id: unknown) => { if (typeof id === 'string') update((d) => (kind === 'workout' && d.workout ? { workout: { ...d.workout, record: { ...d.workout.record, id } } } : {})); };
/** An answer counts only while that save is the one on record here. */
const current = (kind: SaveKind, id: string | undefined) => idOf((kept && read(disk)) || draft, kind) === id;
const post = (kind: SaveKind, path: string, extra: object = {}) => {
  const body = kind === 'workout' ? { performed: true, record: draft.workout!.record, mapping: draft.workout!.mapping } : { id: draft.routine!.id, plan: draft.routine!.plan, mapping: draft.routine!.mapping, loads: draft.routine!.loads };
  return call(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ns-csrf': me.csrf ?? '' }, body: JSON.stringify({ account: me.account, confirmed: true, ...body, ...extra }) });
};
/** One save at a time in this browser, also across tabs. The server enforces it again. */
async function alone(work: () => Promise<void>) {
  if (!navigator.locks) return work();
  await navigator.locks.request('ns-save', { ifAvailable: true }, (l) => (l ? work() : say('Another tab is saving. Wait for it to finish.')));
}
async function send(kind: SaveKind) {
  const id = idOf(draft, kind);
  delete answers[kind]; render();
  let r: any;
  try {
    r = await post(kind, PATH[kind]);
    if (typeof r.id !== 'string') throw new Fail('unknown_outcome');
  } catch (e) {
    // It stays on record as sent, and is checked when its account comes back.
    if (e instanceof Left || !current(kind, id)) return;
    const code = e instanceof Fail ? e.code : 'unknown_outcome';
    if ((DEFINITE_REFUSALS as readonly string[]).includes(code)) { step(kind, { e: 'refused', why: code }); if (GONE.includes(code)) { part(); void whoIs(); } } else { if (e instanceof Fail) adopt(kind, e.body.op); step(kind, { e: 'lost' }); }
    return render();
  }
  if (!current(kind, id)) return;
  adopt(kind, r.op); step(kind, { e: 'created', hevyId: r.id });
  await done(kind, r.id);
}
async function done(kind: SaveKind, hevyId: string) {
  delete answers[kind]; render();
  if (kind === 'workout') await verify(hevyId);
}
async function verify(hevyId: string) {
  const w = draft.workout!;
  Object.assign(readBack, { text: 'Reading it back…', ok: null }); render();
  try {
    const got = (await call(`/api/workouts/${hevyId}`)) as SavedWorkout;
    if (!current('workout', w.record.id)) return;
    const problems = verifySaved(buildWorkout(w.record, w.mapping), got);
    Object.assign(readBack, problems.length ? { text: `Saved, but Hevy gave back something different: ${problems.join(', ')}.`, ok: false } : { text: 'Read back from Hevy: every value is the same.', ok: true });
    // The history was read before this save. What Hevy has just given back completes it.
    const r = readWorkout(got);
    if (r.ok && past.s === 'ready' && !past.data.records.some((y) => y.id === r.record.id)) past.data.records = [r.record, ...past.data.records].sort((a, b) => b.startedAt - a.startedAt);
  } catch (e) { if (e instanceof Left) return; Object.assign(readBack, { text: `It is saved, but it could not be read back. ${(e as Error).message}`, ok: null }); }
  render();
}
const saveWorkout = () => alone(async () => {
  if (ticked !== 'workout' || !me.connected || me.account !== draft.owner || catalogue.s !== 'ready') return;
  update(() => ({}));
  if (isLocked(draft) || stage() !== 'result') return render();
  const r = attempt(() => { const record = recordOf(draft), mapping = mappingOf(options()); buildWorkout(record, mapping); return { record, mapping }; });
  if (!r.ok) return refresh();
  Object.assign(readBack, { text: '', ok: null });
  update(() => ({ workout: { ...r.ok!, state: reduceSave({ s: 'idle' }, { e: 'send', kind: 'workout', id: r.ok!.record.id, at: Date.now() }) } }));
  await send('workout');
});
const saveRoutine = () => alone(async () => {
  if (ticked !== 'routine' || !me.connected || me.account !== draft.owner || catalogue.s !== 'ready') return;
  update(() => ({}));
  if (draft.routine && draft.routine.state.s !== 'rejected') return render();
  const r = attempt(() => { const p = planOf(draft.setup), id = newId(), mapping = mappingOf(options()), loads = loadsOf(draft, p); buildRoutine(p, mapping, id, loads); return { id, mapping, loads, swaps: Object.fromEntries(p.stations.filter((s) => s.option).map((s) => [s.station, s.option!.code])) }; });
  if (!r.ok) return render();
  const { swaps, ...rest } = r.ok, { swaps: _, ...input } = draft.setup;
  update(() => ({ routine: { ...rest, plan: { ...input, swaps }, state: reduceSave({ s: 'idle' }, { e: 'send', kind: 'routine', id: rest.id, at: Date.now() }) } }));
  await send('routine');
});
const asRoutine = (kind: SaveKind, text: string) => (kind === 'routine' ? text.replace(/\bworkout\b/g, 'routine') : text);
/** The server looks through the whole list, a few pages per request, and decides. It never writes. */
async function reconcile(kind: SaveKind, accept?: string) {
  const s = draft[kind]?.state, id = idOf(draft, kind);
  if (s?.s !== 'pending') return render();
  let r: any;
  try {
    do {
      r = await post(kind, `${PATH[kind]}/check`, { sentAt: s.at, ...(accept ? { accept } : {}) });
      if (!current(kind, id)) return;
      if (r.why === 'searching') { answers[kind] = { text: `Looking in Hevy: ${r.checked}${r.total ? ` of ${r.total}` : ''}…` }; render(); }
    } while (r.why === 'searching');
  } catch (e) {
    if (e instanceof Left || !current(kind, id)) return;
    const code = e instanceof Fail ? e.code : 'server';
    // The check failed, not the save. An earlier "not there" does not outlive it.
    answers[kind] = { text: asRoutine(kind, unverified(code)) }; step(kind, { e: 'inconclusive' });
    if (GONE.includes(code)) { part(); void whoIs(); }
    return render();
  }
  adopt(kind, r.op); delete answers[kind];
  if (r.state === 'saved') { step(kind, { e: 'found', hevyId: r.id }); return done(kind, r.id); }
  if (r.state === 'not_found') step(kind, { e: 'not_found' });
  else { answers[kind] = { text: asRoutine(kind, unsettled(r.why, r)), candidate: r.candidate }; step(kind, { e: 'inconclusive' }); }
  render();
}
const resend = (kind: SaveKind) => alone(async () => { step(kind, { e: 'retry_confirmed', at: Date.now() }); if (draft[kind]?.state.s === 'sending') await send(kind); });

// ------------------------------------------------------------------ what the athlete does
/** The next session starts from the same plan. Nothing that waits for an answer is dropped. */
function restart() { dropping = false; showing = false; preparing = false; update((d) => (isLocked(d) && d.workout!.state.s !== 'saved' ? {} : again(d))); past = { s: 'no' }; say(''); render(); }
const setup = (change: Partial<Draft['setup']>) => { update((d) => ({ setup: { ...d.setup, ...change } })); render(); };
const DO: Record<string, (b: HTMLElement) => unknown> = {
  start() {
    const bad = attempt(() => planOf(draft.setup).stations.forEach((s) => { if (s.option && s.target) performed(s.option, { value: s.target.value, loadKg: s.loadKg }, draft.fields[s.option.code]); }));
    if (bad.why) { $('startWhy').hidden = false; $('startWhy').textContent = bad.why; return; }
    say(kept ? '' : NOT_KEPT);
    update((d) => (d.log?.ev.length ? {} : { log: start(newLog(newId()), Date.now()).log, edits: {}, workout: null })); render();
  },
  next: () => tap((l) => next(l, Date.now())), pause: () => tap((l) => pause(l, Date.now())), resume: () => tap((l) => resume(l, Date.now())),
  undo: () => { if (!isLocked(draft)) tap(undo); },
  end: () => { ending = true; render(); }, keep: () => { ending = false; render(); }, endYes: () => tap((l) => stop(l, Date.now())),
  format: (b) => setup({ format: b.dataset.to as Format }), minutes: (b) => setup({ minutes: Number(b.dataset.to) as Minutes }),
  prepare: () => { preparing = true; render(); void readCatalogue(); },
  'read-catalogue': () => readCatalogue(), 'read-past': () => readPast(), reread: () => { past = { s: 'no' }; return readPast(); },
  saveWorkout, saveRoutine, readBack: () => verify((draft.workout!.state as { hevyId: string }).hevyId),
  check: (b) => reconcile(b.dataset.kind as SaveKind), accept: (b) => reconcile(b.dataset.kind as SaveKind, b.dataset.to), resend: (b) => resend(b.dataset.kind as SaveKind),
  forget: (b) => { const k = b.dataset.kind as SaveKind; delete answers[k]; update((d) => (k === 'routine' ? { routine: null } : again({ ...d, workout: null }))); preparing = false; render(); say(`It was not verified. Look for the ${k} in Hevy before you save it again.`); },
  example: () => { showing = !showing; $('cost').innerHTML = costBox(); $('seeCompared').focus({ preventScroll: true }); },
  closeRoutine: () => { preparing = false; update(() => ({ routine: null })); render(); },
  again: restart, drop: () => { dropping = true; render(); }, dropNo: () => { dropping = false; render(); }, dropYes: restart,
  logout: disconnect,
};
/** Sign-in comes back without the part after #. This says, for this tab only, that it left from History. */
const FROM = 'ns_race_from';
document.addEventListener('click', (e) => {
  if ((e.target as Element).closest(`a[href="${CONNECT}"]`)) try { if (inHistory()) sessionStorage.setItem(FROM, 'history'); else sessionStorage.removeItem(FROM); } catch { /* storage is blocked */ }
  const b = (e.target as Element).closest<HTMLButtonElement>('[data-do]');
  if (!b || b.disabled) return;
  // A button that talks to Hevy works once. What comes back draws it again.
  if (['check', 'accept', 'resend', 'saveWorkout', 'saveRoutine', 'logout', 'readBack'].includes(b.dataset.do!)) b.disabled = true;
  void DO[b.dataset.do!]!(b);
});
app.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement, { field, code, pace } = t.dataset;
  if (pace) {
    update((d) => ({ pace: { ...d.pace, [pace as keyof Pace]: t.value } }));
    const p = estimated(); $('fit').innerHTML = V.fit(p); $('start').textContent = startWord(p); $('paceWhy').textContent = paceOf(draft.pace).why ?? '';
    return;
  }
  if (!field || !code) return;
  update((d) => ({ fields: { ...d.fields, [code]: { ...d.fields[code], [field as keyof Fields]: t.value } } }));
  if (stage() === 'result') refresh(); else untick();
});
app.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement, { swap, gear, pick, tick } = t.dataset;
  if (tick) { ticked = t.checked ? tick as SaveKind : null; $<HTMLButtonElement>(tick === 'workout' ? 'saveWorkout' : 'saveRoutine').disabled = !t.checked || (tick === 'workout' && !!$('preview')?.querySelector('.warn')) || catalogue.s !== 'ready'; return; }
  if (swap) return setup({ swaps: { ...draft.setup.swaps, [Number(swap) as StationNo]: t.value } });
  if (gear) return setup({ gear: t.checked ? [...draft.setup.gear, gear as Gear] : draft.setup.gear.filter((g) => g !== gear) });
  if (pick) { const x = all().find((y) => y.id === t.value); update((d) => ({ picks: { ...d.picks, [pick]: x ? slim(x) : null } })); return render(); }
  if (t.id === 'split') return fillSplit();
  if (t.id === 'division') return setup({ division: t.value as Division });
  if (t.id === 'runMode') return setup({ runMode: t.value as Draft['setup']['runMode'] });
  if (t.name === 'format') return setup({ format: t.value as Format });
  if (t.name === 'minutes') return setup({ minutes: Number(t.value) as Minutes });
});
app.addEventListener('submit', (e) => {
  e.preventDefault();
  if (isLocked(draft)) return;
  const m = $<HTMLInputElement>('splitMin').value.trim() || '0', s = $<HTMLInputElement>('splitSec').value.trim() || '0', i = Number($<HTMLSelectElement>('split').value);
  const total = Number(m) * 60 + Number(s);
  if (!/^\d+$/.test(m + s) || Number(s) > 59 || total > 7200) { $('splitWhy').textContent = 'Whole minutes, and seconds from 0 to 59. Two hours at most.'; return; }
  update((d) => ({ edits: { ...d.edits, [i]: total } })); render(); $<HTMLSelectElement>('split').value = String(i); fillSplit(); $('splitWhy').textContent = 'Corrected. The result says which times were corrected by hand.';
});

// ------------------------------------------------------------------ coming back
addEventListener('hashchange', render);
addEventListener('storage', (e) => { if (isOurKey(e.key)) { draft = read(disk) ?? fresh(); render(); } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { void keepAwake(app.dataset.at === 'race'); void whoIs(); } });
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
const told: Record<string, string> = { declined: 'You declined the connection. Nothing was changed.', expired: 'That sign-in link expired. Try again.', failed: 'Hevy did not complete the connection. Try again.', token_too_large: 'Hevy sent an access key that is too long for our secure cookie.' };
const result = new URLSearchParams(location.search).get('connect');
if (result) {
  let from = ''; try { if (sessionStorage.getItem(FROM)) from = '#history'; sessionStorage.removeItem(FROM); } catch { /* storage is blocked */ }
  history.replaceState(null, '', location.pathname + (location.hash || from));
}
say(told[result ?? ''] ?? (kept ? '' : NOT_KEPT));
// A reload in the middle of a request looks like a lost answer: it may have been saved.
for (const kind of ['workout', 'routine'] as const) if (draft[kind]?.state.s === 'sending') step(kind, { e: 'reloaded' });
render(); void whoIs();
