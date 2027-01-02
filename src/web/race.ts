// The product: plan, race, result and history. What a session is, and what is kept, is in session.ts.
// How it looks is in views.ts. Saving follows the same rules as /check: the server has the last word on
// whether anything is written, and nothing is ever sent again without a check and a tap.
import { RUN_TITLES, buildRoutine, buildWorkout, canHold, matchOption, matchRoutine, matchTemplate, readWorkout, routineGaps, routineSteps, verifyRoutine, verifySaved, type Gap, type Mapping, type SavedExercise, type SavedWorkout, type Template } from '../core/hevy.ts';
import { markerIds } from '../core/marker.ts';
import { analyse } from '../core/netblock.ts';
import { proposeNext } from '../core/next.ts';
import { TYPE_NAME, madeFrom, ownExercise, readsWell, toBeMade } from '../core/own.ts';
import { RUN_MODES } from '../core/plan.ts';
import { DIVISIONS, DIVISION_LABEL, FORMATS, FORMAT_LABEL, MINUTES, runDistanceM, type Division, type Format, type Minutes, type StationNo } from '../core/rules.ts';
import { DEFINITE_REFUSALS, reduceSave, type SaveEvent, type SaveKind } from '../core/save.ts';
import { SEGMENTS, segIndex, type SessionRecord } from '../core/segments.ts';
import { AUX_GEAR, GEAR_LABEL, RACE_GEAR, optionByCode, type Gear, type StationOption } from '../core/stations.ts';
import { newLog, next, pause, readClock, resume, start, stop, toSplits, undo, type Result } from '../core/timer.ts';
import { AFTER as EXAMPLE, compared } from './example.ts';
import { leave as leaveCheck, load as loadCheck, save as saveCheck } from './keep.ts';
import { safe } from './parts.ts';
import { again, canStart, claim, fresh, isLocked, isOurKey, leave, loadsOf, newId, paceOf, performed, planOf, read, recordOf, release, segmentName, stageOf, sweep, toCheck, waits, write, type Draft, type Fields, type Pace } from './session.ts';
import * as V from './views.ts';
import { OWN_WORDS, READING, WORDS, unsettled, unverified } from './words.ts';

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
let me: { connected: boolean; username?: string; account?: string; csrf?: string; since?: number; adds?: boolean } = { connected: false };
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
function part() { visit.abort(); visit = new AbortController(); me = { connected: false }; catalogue = { s: 'no' }; past = { s: 'no' }; verified = []; ticked = null; adding = { s: 'no' }; hevySaid = []; }
/** What was said about the saves of an account. It goes with the saves. */
function forgetAnswers() { delete answers.workout; delete answers.routine; for (const b of Object.values(readBack)) Object.assign(b, { text: '', ok: null }); }
/**
 * An account has pressed Disconnect, here or on another page of ours. Nothing else has to confirm it:
 * if the next question to the server fails, its data must not stay on screen.
 */
function departed(account: string, here: boolean) {
  const was = draft;
  if (me.account === account) part();
  forgetAnswers();
  // The page that disconnected has already stored what is kept, unless there is no storage.
  if (here) update((d) => (d.owner && d.owner !== account ? {} : leave(disk, d, Date.now())));
  else if (kept) draft = read(disk) ?? fresh();
  else if (draft.owner === account) draft = leave(disk, draft, Date.now());
  const mine = was.owner === account;
  say([mine && waits(was.workout?.state) ? 'Disconnected. Your session may already be in Hevy. It stays on this device until you connect the same account and check it.'
    : mine && was.log && was.workout?.state.s !== 'saved' ? 'Disconnected. Your session is not in Hevy yet, so it stays on this device.' : '',
  mine && waits(was.routine?.state) ? 'A routine was not verified. Connect the same account to check it.' : ''].filter(Boolean).join(' '));
  render(true);
}
/** Another account is connected. What belongs to the one before is put aside before anything is drawn. */
function arrived(account: string): boolean {
  forgetAnswers();
  try { draft = claim(disk, (kept && read(disk)) || draft, account, Date.now()); write(disk, draft = { ...draft, at: Date.now() }); return true; }
  catch { say('There is a session of another Hevy account on this device, and this browser cannot put it aside. Connect that account first.'); return false; }
}

const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('ns_check') : null;
if (tabs) tabs.onmessage = ({ data: n }: MessageEvent<{ left: string } | { now: string | null }>) => {
  if ('left' in n) { if (n.left !== me.account && n.left !== draft.owner) return; departed(n.left, false); }
  else {
    if (n.now === (me.account ?? null)) return;
    if (me.account) part();
    if (n.now && draft.owner && draft.owner !== n.now) arrived(n.now);
    render(true);
  }
  void whoIs();
};
let asked = 0;
/** Somebody has just signed in. Until it is known who, nothing with an owner is drawn. */
let coming: 'no' | 'asking' | 'failed' = 'no';
async function whoIs() {
  const turn = ++asked;
  let now: typeof me;
  try { now = await call('/api/session'); } catch { if (turn === asked && coming === 'asking') { coming = 'failed'; render(true); } return; }
  if (turn === asked && coming !== 'no') { coming = 'no'; if (!now.connected) render(); }
  if (turn !== asked || (now.connected === me.connected && now.account === me.account)) { if (turn === asked) me = now; return; }
  part(); me = now;
  if (me.account) {
    if (!arrived(me.account)) me = { connected: false };
    tabs?.postMessage({ now: me.account ?? null, since: me.since ?? 0 });
  }
  render();
}
async function disconnect() {
  const account = me.account;
  let closed: { account?: string | null; at?: number } = {};
  try { closed = await call('/api/logout', { method: 'POST' }); } catch (e) { if (!(e instanceof Fail && e.code === 'other_account')) return say(READING.server!); }
  if (account) {
    const at = closed.account === account ? closed.at ?? null : null;
    // The connection check keeps its own things. Its rule for Disconnect is applied here too.
    try { saveCheck(localStorage, account, leaveCheck(loadCheck(localStorage, account), Date.now(), at), Date.now()); } catch { /* storage is blocked */ }
    departed(account, true);
    tabs?.postMessage({ left: account, at });
  } else { part(); render(true); }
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
let reading = 0;
/** Saves that Hevy gave back while the list was on its way. That list may be from before them. */
let verified: SessionRecord[] = [];
const newest = (x: SessionRecord[]) => x.sort((a, b) => b.startedAt - a.startedAt);
async function readPast() {
  if (past.s === 'reading' || past.s === 'ready') return;
  const turn = ++reading; verified = [];
  past = { s: 'reading', text: 'Reading your sessions from Hevy…' }; render();
  try {
    const records: SessionRecord[] = [];
    let edited = 0, n = 1, p = 1;
    for (; p <= n && p <= MAX_PAGES; p++) {
      const x = await call(`/api/workouts?page=${p}`); n = x.pageCount;
      if (turn !== reading) return;
      for (const w of x.items as SavedWorkout[]) {
        const r = readWorkout(w);
        if (r.ok) { if (!records.some((y) => y.id === r.record.id)) records.push(r.record); } else if (markerIds(w.description).length) edited++;
      }
      if (n > 1) { past = { s: 'reading', text: `Reading your sessions from Hevy: page ${p} of ${n}…` }; const e = $('pastState'); if (e) e.textContent = past.text; }
    }
    for (const r of verified) if (!records.some((y) => y.id === r.id)) records.push(r);
    past = { s: 'ready', data: { records: newest(records), edited, whole: p > n } };
  } catch (e) { if (e instanceof Left || turn !== reading) return; past = { s: 'failed', text: (e as Error).message }; }
  // On the result only the comparison depends on it. Nobody loses a tick, a field or a tap elsewhere.
  if (!pressed && app.dataset.at === 'result' && $('cost')) fillCost(); else render();
}

// ------------------------------------------------------------------ exercises in Hevy
const all = () => (catalogue.s === 'ready' ? catalogue.data : []);
const slim = (t: Template): Template => ({ id: t.id, title: t.title, type: t.type });
const matchOf = (o: StationOption | null) => (o ? matchOption(o, all()) : matchTemplate(RUN_TITLES, 'm', all().filter((t) => t.type === 'distance_duration')));
/** Only the same exercise by name is chosen alone. Anything else is the athlete's choice, or nothing. */
const chosen = (key: string, o: StationOption | null): Template | null => { const p = draft.picks[key]; if (p !== undefined) return p; const m = matchOf(o).exact; return m && slim(m); };
/** Adding exercises to the athlete's own list, before a routine that needs them. `refused`: why Hevy will not take any, and then none is offered. */
let adding: { s: 'no' } | { s: 'adding'; text: string } | { s: 'failed'; text: string; refused: string | null } = { s: 'no' };
const refused = () => (adding.s === 'failed' ? adding.refused : null);
const canAdd = () => !!me.adds && !refused() && draft.doubts < 2;
/** What Hevy answered when an exercise was added: only shapes. It is what we need to know if something fails. */
declare const VERSION: string;
const version = typeof VERSION === 'string' ? VERSION : 'not built';
let hevySaid: string[] = [];
const saidBox = (open = false) => (hevySaid.length ? `<details id="hevySaid"${open ? ' open' : ''}><summary>What Hevy answered</summary><p class="small">Technical, and without personal data. Send us this if something failed.</p><pre>${safe(hevySaid.join('\n'))}</pre></details>` : '');
/**
 * In a routine the exercise has to say by itself what to do, so its unit counts too. With none like that
 * in the list, the one that Roxcost would add, which is on screen before anything is confirmed.
 */
function forRoutine(key: string, o: StationOption | null): Template | null {
  const p = draft.routinePicks[key];
  if (p !== undefined && !madeFrom(p)) return p;
  if (!o) { const m = matchOf(o).exact; return m && slim(m); }
  const { exact, own } = matchRoutine(o, all());
  return exact ? slim(exact) : own && canAdd() ? toBeMade(o.code, own) : null;
}
const choiceOf = (kind: SaveKind) => (kind === 'routine' ? forRoutine : chosen);
function mappingOf(options: readonly (StationOption | null)[], kind: SaveKind): Mapping {
  const choice = choiceOf(kind);
  return { run: choice('run', null), stations: Object.fromEntries(options.map((o, i) => [i + 1, o && choice(o.code, o)])) };
}
function picks(options: readonly (StationOption | null)[], kind: SaveKind): { gaps: string; rest: string } {
  const one = (key: string, name: string, o: StationOption | null) => {
    const own = kind === 'routine' && o ? matchRoutine(o, all()) : null, m = own ?? matchOf(o), close = [...(m.exact ? [m.exact] : []), ...m.suggestions];
    const rest = all().filter((t) => (o ? canHold(t, o.unit) && (!own || readsWell(o, t)) : t.type === 'distance_duration') && !close.includes(t)).sort((a, b) => a.title.localeCompare(b.title));
    return V.pick(key, name, o, choiceOf(kind)(key, o), close, rest, kind, own?.own && canAdd() ? own.own.title : null);
  };
  const items = [{ key: 'run', name: 'Runs', o: null as StationOption | null }, ...options.flatMap((o) => (o ? [{ key: o.code, name: `${o.station}. ${o.name}`, o }] : []))];
  const draw = (x: typeof items) => x.map(({ key, name, o }) => one(key, name, o)).join(''), open = items.filter(({ key, o }) => !choiceOf(kind)(key, o));
  // In a routine, what has no exercise is in sight. A workout has it in the description, done and timed.
  const inSight = kind === 'routine' ? open : [];
  return { gaps: draw(inSight), rest: `<details id="picks"><summary>Exercises in Hevy${kind === 'workout' && open.length ? `: ${open.length} only in the description` : ''}</summary>${draw(items.filter((x) => !inSight.includes(x)))}</details>` };
}

// ------------------------------------------------------------------ screens
/** The tick belongs to one exact content, which is kept with it. Any change takes it back, and a redraw of the same does not. */
let ticked: { kind: SaveKind; text: string } | null = null;
const asks = (kind: SaveKind) => (kind === 'workout' ? previewBox() : routineAsk());
const holds = (kind: SaveKind) => ticked?.kind === kind && ticked.text === asks(kind);
let ending = false, preparing = false;
/** The last answer about a save without one. */
const answers: Partial<Record<SaveKind, { text: string; candidate?: { id: string; title: string; when: string } }>> = {};
const readBack: Record<SaveKind, { text: string; ok: boolean | null }> = { workout: { text: '', ok: null }, routine: { text: '', ok: null } };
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
<section id="routine"><h2>Keep it as a routine</h2><div id="routineBox">${routineBox()}</div></section>
<div class="actionbar"><p id="startWhy" class="small" hidden></p><button id="start" data-do="start"${canStart(p) ? '' : ' disabled'}>${startWord(p)}</button></div>`;
}
function routineBox(): string {
  const r = draft.routine;
  if (r && r.state.s !== 'rejected') return saveBox('routine');
  const refused = r?.state.s === 'rejected' ? notice(WORDS[r.state.why] ?? 'Not saved.', 'error') : '';
  const intro = `${refused}<p>Creates a new routine in Hevy with this plan. It is apart from your results, and changes nothing that is already there.</p>`;
  if (!me.connected) return `${intro}<a class="button quiet" href="${CONNECT}">Connect with Hevy</a>`;
  if (!preparing) return `${intro}<button class="quiet" id="prepare" data-do="prepare">Prepare the routine</button>`;
  const failed = adding.s === 'failed' ? notice(adding.text, 'error') + saidBox(true) : '';
  if (catalogue.s !== 'ready') return intro + failed + waiting(catalogue, 'catalogue');
  if (adding.s === 'adding') return `${intro}<p role="status">${safe(adding.text)}</p>`;
  return intro + failed + routineAsk();
}
const inWords = (gaps: readonly Gap[]) => gaps.map((g) => (g.station ? `station ${g.station}, ${g.name}` : g.name)).join('; ');
/** Without the permission, the athlete adds it once in Hevy, and from then on it is found like any other. */
function byHand(gaps: readonly Gap[]): string {
  if (canAdd() || ['exercise_limit', 'exercise_type'].includes(refused() ?? '')) return '';
  const missing = planOf(draft.setup).stations.flatMap((s) => { const own = s.option && gaps.some((g) => g.station === s.station) ? matchRoutine(s.option, all()).own : null; return own ? [own] : []; });
  return missing.length ? `<div id="byHand"><h3>Add it to Hevy yourself, once</h3><p>In the Hevy app: Profile, Exercises, Create. Copy the name and choose the type. The type cannot be changed later. Free accounts can have 7 exercises of their own.</p>${V.list(missing.map((x) => [x.title, TYPE_NAME[x.exercise_type]!]), false)}<button class="quiet" id="rereadExercises" data-do="reread-exercises">I have added it, read my list again</button></div>` : '';
}
/** Everything that will be created, and first of all what will not. */
function routineAsk(): string {
  const made = attempt(() => { const p = estimated(), m = mappingOf(options(), 'routine'), loads = loadsOf(draft, p); return { steps: routineSteps(p, m, loads, true), routine: buildRoutine(p, m, '0000000000', loads, true).routine }; });
  const { gaps: toChoose, rest } = picks(options(), 'routine'), mapping = mappingOf(options(), 'routine'), gaps = routineGaps(planOf(draft.setup), mapping);
  const fresh = Object.values(mapping.stations).filter((t): t is Template => madeFrom(t) !== null).map((t) => `“${t.title}”`);
  const none = gaps.filter((g) => g.why === 'no_option'), open = gaps.filter((g) => g.why === 'not_chosen');
  const warning = (open.length ? `${notice(`Not in the routine yet: ${inWords(open)}. Hevy has no exercise for it that can be read in the right unit. Choose one, or save knowing that it is missing.`, 'warn')}${byHand(open)}${toChoose}` : '')
    + (none.length ? notice(`Not in the routine: ${inWords(none)}. There is no exercise for it with your gear.`, 'warn') : '');
  if (!made.ok) return `${warning}${rest}${notice(made.why, 'warn')}`;
  const { steps, routine } = made.ok;
  const check = attempt(() => toCheck(draft, estimated())).ok ?? [], whose = draft.chose ? '' : `${notice(`This browser does not know your gear, so this plan is for a usual gym: ${draft.setup.gear.map((g) => GEAR_LABEL[g]).join(', ')}. Correct it under "Your gym", or say that it is yours.`, 'warn')}<button class="quiet" id="gearIsMine" data-do="gearIsMine">This is my gear</button>`;
  const look = check.length ? `<div id="toCheck"><h3>Check before you save</h3>${V.list(check.map((c) => [`${c.name}, station ${c.station}`, c.why.join(' ')]), false)}${check.filter((c) => c.load).map((c) => `<button class="quiet" data-do="setLoad" data-station="${c.station}" data-code="${c.load}">Set the load of ${safe(c.name)}</button>`).join('')}</div>` : '';
  const seen = `${draft.chose ? '' : ', for a usual gym'}${check.length ? '. I have read what to check before saving' : ''}`;
  const first = fresh.length ? `<p>${safe(`First, ${fresh.length === 1 ? 'an exercise is' : `${fresh.length} exercises are`} added to your own list in Hevy: ${fresh.join(', ')}. Only once: your next routines use the same. Free accounts can have 7 of their own.`)}</p>` : '';
  return `${whose}${look}${warning}${rest}<h3>This is what will be created</h3>${first}<p class="small">“${safe(routine.title)}”. ${steps.length} exercises, in this order:</p>${V.list(steps.map((s) => [s.name, s.target]), false)}
<details id="routineNotes"><summary>The notes of the routine</summary><pre>${safe(routine.notes)}</pre></details>
${tick('routine', gaps.length ? `Create it without ${inWords(gaps)}. I know that it is incomplete${seen}` : `Create this new routine${fresh.length ? `, and ${fresh.length === 1 ? 'the exercise' : 'the exercises'} that it needs,` : ''} in my Hevy account${seen}`)}<button class="quiet" id="saveRoutine" data-do="saveRoutine" disabled>${gaps.length ? 'Save incomplete routine' : 'Save new routine'}</button>`;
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
  const made = attempt(() => buildWorkout(r.ok!, mappingOf(options(), 'workout')).workout);
  return made.ok ? `<h3>This is what will be saved</h3><p class="small">“${safe(made.ok.title)}”, private. ${made.ok.exercises.length} exercises, and this description:</p><pre>${safe(made.ok.description)}</pre>` : notice(made.why, 'warn');
}
function resultScreen(): string {
  const r = record(), p = planOf(draft.setup), locked = isLocked(draft), w = draft.workout;
  const splits = r.ok?.splits ?? [];
  const correct = locked ? '' : `<section id="correct"><h2>Correct it</h2><p>If you tapped late or did something else, write what really happened.</p>
<form id="splitForm" autocomplete="off"><label>Time to correct<select id="split">${SEGMENTS.filter((s) => splits[s.index] != null).map((s) => `<option value="${s.index}">${s.index + 1}. ${safe(segmentName(s.index, p))} · ${V.time(splits[s.index]!)}${r.ok!.edited.includes(s.index) ? ' (corrected)' : ''}</option>`).join('')}</select></label>
<div class="two"><label>Minutes<input id="splitMin" inputmode="numeric" maxlength="3"></label><label>Seconds<input id="splitSec" inputmode="numeric" maxlength="2"></label></div><p id="splitWhy" role="status"></p><button class="quiet">Correct this time</button></form>
<h3>What you did</h3>${p.stations.filter((s) => s.option && (r.ok ? r.ok.stations[s.station - 1] : true)).map((s) => V.did(s, draft.fields[s.option!.code], tookAt(s.station))).join('')}
<p class="row"><button class="quiet" id="backToRace" data-do="undo">Back to the race</button></p><p class="small">Takes back the last tap. The clock has been running since then.</p></section>`;
  const save = !w || w.state.s === 'rejected'
    ? `${w?.state.s === 'rejected' ? notice(WORDS[w.state.why] ?? 'Not saved.', 'error') : ''}${me.connected ? '' : '<p>Save this and compare it next time. If Hevy already has an equal session of yours, it is compared as soon as you connect.</p>'}<p>It goes to your own account as a private workout. Nothing is sent until you confirm it.</p>${!me.connected ? '' : catalogue.s === 'ready' ? `${picks(options(), 'workout').rest}<div id="preview">${previewBox()}</div>` : waiting(catalogue, 'catalogue')}`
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
  const s = draft[kind]!.state, a = answers[kind], mine = me.connected && me.account === draft.owner, { text: back, ok } = readBack[kind];
  const again = ok === null && mine ? `<button class="quiet" id="readBack${kind === 'routine' ? 'Routine' : ''}" data-do="readBack" data-kind="${kind}">Read it back</button>` : '';
  if (s.s === 'saved' && kind === 'workout') return `${notice('Saved in Hevy.')}${back ? `<p>${safe(back)}</p>` : ''}${again}<p class="small">Open it in Hevy and check by eye that it is private. Hevy does not tell us that setting.</p>`;
  if (s.s === 'saved') {
    const x = draft.routine!, gaps = routineGaps(planOf(x.plan as Draft['setup']), x.mapping);
    return `${gaps.length ? notice(`The new routine is in Hevy, incomplete, as you chose. It does not have ${inWords(gaps)}.`, 'warn') : notice('The new routine is in Hevy.')}${ok === false ? notice(back, 'error') : `<p>${safe(back || 'It has not been read back yet, so we do not know if Hevy kept every exercise.')}</p>`}${again}${saidBox()}<button class="quiet" id="closeRoutine" data-do="closeRoutine">Done</button>`;
  }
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
$('version').textContent = `Version ${version}`;
/**
 * While a finger is down nothing is drawn. A button that is replaced between the press and the release
 * never gets its click, and the tap is lost. What was going to be drawn is drawn right after.
 */
let pressed = false, owed = false, letGo: ReturnType<typeof setTimeout> | undefined;
function freed() { pressed = false; clearTimeout(letGo); if (owed) render(); }
/** After everything that this event still has to do, and without a timer, which the browser may slow down. */
const soon = (f: () => void) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); f(); }; c.port2.postMessage(0); };
addEventListener('pointerdown', () => { pressed = true; clearTimeout(letGo); letGo = setTimeout(freed, 5000); }, true);
addEventListener('pointerup', () => { clearTimeout(letGo); letGo = setTimeout(freed, 350); }, true);
addEventListener('pointercancel', freed, true);
addEventListener('blur', freed);
addEventListener('click', () => { pressed = false; clearTimeout(letGo); soon(() => { if (owed) render(); }); }, true);
/** The comparison on its own, with what was open in it still open. */
function fillCost() {
  const box = $('cost'), focus = document.activeElement?.id, open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.id));
  box.innerHTML = costBox();
  for (const d of box.querySelectorAll('details')) if (open.has(d.id)) d.open = true;
  if (focus && !document.activeElement?.id) $(focus)?.focus({ preventScroll: true });
}
/** `atOnce`: an account has left, and its data goes at once. */
function render(atOnce = false) {
  if (pressed && !atOnce) { owed = true; return; }
  owed = false;
  const typed = ['split', 'splitMin', 'splitSec'].map((id) => $<HTMLInputElement>(id)?.value), held = ticked;
  const focus = document.activeElement?.id, open = new Set([...app.querySelectorAll('details[open]')].map((d) => d.id));
  const now = inHistory() ? 'history' : stage(), same = app.dataset.at === now;
  if (now !== 'race') ending = false;
  ticked = null;
  app.dataset.at = now;
  app.innerHTML = coming !== 'no' && draft.owner ? comingScreen() : now === 'history' ? historyScreen() : now === 'plan' ? planScreen() : now === 'race' ? raceScreen() : resultScreen();
  for (const d of app.querySelectorAll('details')) if (same && open.has(d.id)) d.open = true;
  if (now === 'result') { fillSplit(); if (same && typed[0] !== undefined && $('split')) { const s = $<HTMLSelectElement>('split'); if ([...s.options].some((o) => o.value === typed[0])) { s.value = typed[0]; $<HTMLInputElement>('splitMin').value = typed[1]!; $<HTMLInputElement>('splitSec').value = typed[2]!; } } }
  if (same && held && $(`tick-${held.kind}`) && held.text === asks(held.kind)) { $<HTMLInputElement>(`tick-${held.kind}`).checked = true; setTick(held.kind, true); }
  if (same && focus) $(focus)?.focus({ preventScroll: true }); else if (!same) scrollTo(0, 0);
  for (const [id, on] of [['toSession', now !== 'history'], ['toHistory', now === 'history']] as const) if (on) $(id).setAttribute('aria-current', 'page'); else $(id).removeAttribute('aria-current');
  $('account').innerHTML = me.connected ? `Connected as ${safe(me.username ?? '')}. <button class="quiet" id="logout" data-do="logout">Disconnect</button>` : 'Not connected to Hevy.';
  if (coming !== 'no') return;
  if (me.connected && now === 'result' && !isLocked(draft) && catalogue.s === 'no') void readCatalogue();
  if (me.connected && (now === 'result' || now === 'history') && past.s === 'no') void readPast();
  void keepAwake(now === 'race');
}
const comingScreen = () => `<h1>Your session</h1>${coming === 'failed' ? `${notice('We could not check which Hevy account is connected, so nothing is shown yet.', 'warn')}<button id="who" data-do="who">Try again</button>` : '<p role="status">Checking which Hevy account is connected…</p>'}`;
/** What a station took, for the work that is measured in time. */
const tookAt = (n: StationNo) => { const i = segIndex('station', n); return draft.edits[i] ?? (draft.log ? toSplits(draft.log).splits[i] : null) ?? null; };
/** The tick, and the button that depends on it. */
function setTick(kind: SaveKind, on: boolean) {
  ticked = on ? { kind, text: asks(kind) } : null;
  $<HTMLButtonElement>(kind === 'workout' ? 'saveWorkout' : 'saveRoutine').disabled = !on || (kind === 'workout' && !!$('preview')?.querySelector('.warn')) || catalogue.s !== 'ready';
}
/** After typing. Only what depends on it is drawn again, so that nobody loses the field or the next tap. */
function refresh() {
  const r = record();
  if ($('totals')) $('totals').innerHTML = r.ok ? V.totals(r.ok) : notice(r.why!, 'warn');
  if ($('cost')) fillCost();
  if ($('preview')) $('preview').innerHTML = previewBox();
  untick();
}
/** The routine is made of the loads and the pace. What is going to be saved is always what is in sight. */
function redrawRoutine() { untick(); if ($('routineBox')) $('routineBox').innerHTML = routineBox(); }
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
  const body = kind === 'workout' ? { performed: true, record: draft.workout!.record, mapping: draft.workout!.mapping } : { id: draft.routine!.id, plan: draft.routine!.plan, mapping: draft.routine!.mapping, loads: draft.routine!.loads, timed: draft.routine!.timed };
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
  await (kind === 'workout' ? verify(hevyId) : verifyR(hevyId));
}
/** What Hevy says that the routine has. An answer that it was created does not say what is in it. */
async function verifyR(hevyId: string) {
  const r = draft.routine!, back = readBack.routine;
  Object.assign(back, { text: 'Reading it back…', ok: null }); render();
  try {
    const got = (await call(`/api/routines/${hevyId}`)) as { exercises: SavedExercise[] };
    if (!current('routine', r.id)) return;
    const x = verifyRoutine(planOf(r.plan as Draft['setup']), r.mapping, r.loads, got, r.timed);
    const wrong = [x.missing.length ? `Hevy did not keep ${x.missing.join('; ')}.` : '', x.changed.length ? `Hevy changed the target of ${x.changed.join('; ')}.` : '', x.extra ? `It has ${x.extra} more than we sent.` : ''].filter(Boolean);
    Object.assign(back, wrong.length ? { text: `This routine is not what you confirmed. ${wrong.join(' ')} Correct it in Hevy, or delete it there and save it again.`, ok: false } : { text: `Read back from Hevy: all ${x.sent} exercises are there, in order, with the same distance, time, reps and load in each one.`, ok: true });
  } catch (e) { if (e instanceof Left) return; Object.assign(back, { text: `It is in Hevy, but it could not be read back, so we do not know if it has every exercise. ${(e as Error).message}`, ok: null }); }
  render();
}
async function verify(hevyId: string) {
  const w = draft.workout!;
  const back = readBack.workout;
  Object.assign(back, { text: 'Reading it back…', ok: null }); render();
  try {
    const got = (await call(`/api/workouts/${hevyId}`)) as SavedWorkout;
    if (!current('workout', w.record.id)) return;
    const problems = verifySaved(buildWorkout(w.record, w.mapping), got);
    Object.assign(back, problems.length ? { text: `Saved, but Hevy gave back something different: ${problems.join(', ')}.`, ok: false } : { text: 'Read back from Hevy: every value is the same.', ok: true });
    // The history was read before this save. What Hevy has just given back completes it.
    const r = readWorkout(got);
    if (r.ok) { verified.push(r.record); if (past.s === 'ready' && !past.data.records.some((y) => y.id === r.record.id)) past.data.records = newest([r.record, ...past.data.records]); }
  } catch (e) { if (e instanceof Left) return; Object.assign(back, { text: `It is saved, but it could not be read back. ${(e as Error).message}`, ok: null }); }
  render();
}
const saveWorkout = () => alone(async () => {
  if (!holds('workout') || !me.connected || me.account !== draft.owner || catalogue.s !== 'ready') return;
  update(() => ({}));
  if (isLocked(draft) || stage() !== 'result') return render();
  const r = attempt(() => { const record = recordOf(draft), mapping = mappingOf(options(), 'workout'); buildWorkout(record, mapping); return { record, mapping }; });
  if (!r.ok) return refresh();
  Object.assign(readBack.workout, { text: '', ok: null });
  update(() => ({ workout: { ...r.ok!, state: reduceSave({ s: 'idle' }, { e: 'send', kind: 'workout', id: r.ok!.record.id, at: Date.now() }) } }));
  await send('workout');
});
/**
 * The exercises that the routine needs and the account does not have, one at a time. Their real ids take
 * the place of the announced ones. The server looks for each one first, so a second try adds nothing twice.
 */
async function addExercises(mapping: Mapping): Promise<Mapping | null> {
  hevySaid = [];
  const said = (code: string, seen: unknown, why = '') => hevySaid.push(...(hevySaid.length ? [] : [`page: version ${version}`]), ownExercise(code)!.title, ...(Array.isArray(seen) ? seen : [`nothing arrived from Hevy. Roxcost says: ${why}`]).map((s) => `  ${s}`));
  const stations = { ...mapping.stations };
  for (const [n, t] of Object.entries(stations)) {
    const code = madeFrom(t);
    if (!code) continue;
    adding = { s: 'adding', text: `Adding “${ownExercise(code)!.title}” to your exercises…` }; render();
    try {
      const { template, seen } = (await call('/api/exercises', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ns-csrf': me.csrf ?? '' }, body: JSON.stringify({ account: me.account, confirmed: true, code }) })) as { template: Template; seen?: string[] };
      said(code, seen);
      if (catalogue.s === 'ready' && !catalogue.data.some((x) => x.id === template.id)) catalogue.data.push(template);
      stations[Number(n) as StationNo] = slim(template);
    } catch (e) {
      if (e instanceof Left) return null;
      const why = e instanceof Fail ? e.code : 'server';
      said(code, e instanceof Fail ? e.body.seen : null, why);
      const clear = ['forbidden', 'exercise_limit', 'exercise_type'].includes(why) || GONE.includes(why);
      if (!clear) update((d) => ({ doubts: d.doubts + 1 }));
      const words = !clear && draft.doubts > 1 ? 'twice' : why === 'unknown_outcome' ? 'pending' : why;
      adding = { s: 'failed', refused: clear ? why : null, text: `${OWN_WORDS[words] ?? READING[words] ?? READING.server} The routine was not created.` };
      if (GONE.includes(why)) { const { text } = adding; part(); say(text); void whoIs(); }
      // What is in the list may have changed, and what is there does not have to be added.
      else catalogue = { s: 'no' };
      render(); if (me.connected) void readCatalogue(); return null;
    }
  }
  adding = { s: 'no' }; if (draft.doubts) update(() => ({ doubts: 0 }));
  return { ...mapping, stations };
}
const saveRoutine = () => alone(async () => {
  if (!holds('routine') || !me.connected || me.account !== draft.owner || catalogue.s !== 'ready') return;
  update(() => ({}));
  if (draft.routine && draft.routine.state.s !== 'rejected') return render();
  const r = attempt(() => { const p = estimated(), id = newId(), mapping = mappingOf(options(), 'routine'), loads = loadsOf(draft, p); buildRoutine(p, mapping, id, loads, true); return { input: p.input, id, mapping, loads, swaps: Object.fromEntries(p.stations.filter((s) => s.option).map((s) => [s.station, s.option!.code])) }; });
  if (!r.ok) return render();
  Object.assign(readBack.routine, { text: '', ok: null });
  // What was confirmed is what goes, whatever is touched on the page in the meantime.
  const { swaps, input, mapping: announced, ...rest } = r.ok, owner = draft.owner, mapping = await addExercises(announced);
  if (!mapping || me.account !== owner) return;
  update(() => ({}));
  if (draft.routine && draft.routine.state.s !== 'rejected') return render();
  update(() => ({ routine: { ...rest, mapping, timed: true, plan: { ...input, swaps }, state: reduceSave({ s: 'idle' }, { e: 'send', kind: 'routine', id: rest.id, at: Date.now() }) } }));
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
/** A session belongs to an account only while that account is the one connected. Without it, it is of nobody yet. */
const ours = (d: Draft) => (me.connected && me.account === d.owner ? d : release(disk, d, Date.now()));
/** The next session starts from the same plan. Nothing that waits for an answer is dropped. */
function restart() { dropping = false; showing = false; preparing = false; update((d) => (isLocked(d) && d.workout!.state.s !== 'saved' ? {} : ours(again(d)))); past = { s: 'no' }; say(''); render(); }
const setup = (change: Partial<Draft['setup']>) => { update((d) => ({ setup: { ...d.setup, ...change } })); render(); };
const DO: Record<string, (b: HTMLElement) => unknown> = {
  start() {
    const bad = attempt(() => planOf(draft.setup).stations.forEach((s) => { if (s.option && s.target) performed(s.option, { value: s.target.value, loadKg: s.loadKg }, draft.fields[s.option.code]); }));
    if (bad.why) { $('startWhy').hidden = false; $('startWhy').textContent = bad.why; return; }
    say(kept ? '' : NOT_KEPT);
    update((d) => (d.log?.ev.length ? {} : { ...ours(d), log: start(newLog(newId()), Date.now()).log, edits: {}, workout: null })); render();
  },
  next: () => tap((l) => next(l, Date.now())), pause: () => tap((l) => pause(l, Date.now())), resume: () => tap((l) => resume(l, Date.now())),
  undo: () => { if (!isLocked(draft)) tap((l) => undo(l, Date.now())); },
  end: () => { ending = true; render(); }, keep: () => { ending = false; render(); }, endYes: () => tap((l) => stop(l, Date.now())),
  gearIsMine: () => { update(() => ({ chose: true })); render(); },
  setLoad: (b) => { $<HTMLDetailsElement>(`d-${b.dataset.station}`).open = true; const f = $(`${b.dataset.code}-load`); f.scrollIntoView({ block: 'center' }); f.focus({ preventScroll: true }); },
  format: (b) => setup({ format: b.dataset.to as Format }), minutes: (b) => setup({ minutes: Number(b.dataset.to) as Minutes }),
  prepare: () => { preparing = true; adding = { s: 'no' }; render(); void readCatalogue(); },
  'read-catalogue': () => readCatalogue(), 'reread-exercises': () => { catalogue = { s: 'no' }; adding = { s: 'no' }; return readCatalogue(); }, 'read-past': () => readPast(), reread: () => { past = { s: 'no' }; return readPast(); },
  saveWorkout, saveRoutine, readBack: (b) => { const k = b.dataset.kind as SaveKind; return done(k, (draft[k]!.state as { hevyId: string }).hevyId); },
  who: () => { coming = 'asking'; render(); return whoIs(); },
  check: (b) => reconcile(b.dataset.kind as SaveKind), accept: (b) => reconcile(b.dataset.kind as SaveKind, b.dataset.to), resend: (b) => resend(b.dataset.kind as SaveKind),
  forget: (b) => { const k = b.dataset.kind as SaveKind; delete answers[k]; update((d) => (k === 'routine' ? { routine: null } : again({ ...d, workout: null }))); preparing = false; render(); say(`It was not verified. Look for the ${k} in Hevy before you save it again.`); },
  example: () => { showing = !showing; fillCost(); $('seeCompared').focus({ preventScroll: true }); },
  closeRoutine: () => { preparing = false; update(() => ({ routine: null })); render(); },
  again: restart, drop: () => { dropping = true; render(); }, dropNo: () => { dropping = false; render(); }, dropYes: restart,
  logout: disconnect,
};
/** Sign-in comes back without the part after #. This says, for this tab only, that it left from History. */
const FROM = 'ns_race_from';
document.addEventListener('click', (e) => {
  if ((e.target as Element).closest(`a[href="${CONNECT}"]`)) try { if (inHistory()) sessionStorage.setItem(FROM, 'history'); else sessionStorage.removeItem(FROM); } catch { /* storage is blocked */ }
  const b = (e.target as Element).closest<HTMLButtonElement>('[data-do]');
  // The links of the header work with what the address says, also in a browser that does not announce the change.
  if ((e.target as Element).closest('a[href^="#"]')) soon(() => { if (inHistory() !== (app.dataset.at === 'history')) render(); });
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
    return redrawRoutine();
  }
  if (!field || !code) return;
  update((d) => ({ fields: { ...d.fields, [code]: { ...d.fields[code], [field as keyof Fields]: t.value } } }));
  if (stage() === 'result') refresh(); else redrawRoutine();
});
app.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement, { swap, gear, pick, tick } = t.dataset;
  if (tick) return setTick(tick as SaveKind, t.checked);
  if (swap) return setup({ swaps: { ...draft.setup.swaps, [Number(swap) as StationNo]: t.value } });
  if (gear) { update(() => ({ chose: true })); return setup({ gear: t.checked ? [...draft.setup.gear, gear as Gear] : draft.setup.gear.filter((g) => g !== gear) }); }
  if (pick) {
    const x = all().find((y) => y.id === t.value), own = ownExercise(pick), now = t.value === 'new' && own ? toBeMade(pick, own) : x ? slim(x) : null;
    const where = t.dataset.kind === 'routine' ? 'routinePicks' : 'picks';
    update((d) => ({ [where]: { ...d[where], [pick]: now } })); return render();
  }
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
  if (!/^\d+$/.test(m + s) || Number(s) > 59 || total > 7200 || total < 1) { $('splitWhy').textContent = 'Whole minutes, and seconds from 0 to 59. One second at least, two hours at most.'; return; }
  update((d) => ({ edits: { ...d.edits, [i]: total } })); render(); $<HTMLSelectElement>('split').value = String(i); fillSplit(); $('splitWhy').textContent = 'Corrected. The result says which times were corrected by hand.';
});

// ------------------------------------------------------------------ coming back
addEventListener('hashchange', () => render());
addEventListener('storage', (e) => { if (isOurKey(e.key)) { draft = read(disk) ?? fresh(); render(draft.owner !== null && draft.owner !== me.account); } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { void keepAwake(app.dataset.at === 'race'); void whoIs(); } });
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
const told: Record<string, string> = { declined: 'You declined the connection. Nothing was changed.', expired: 'That sign-in link expired. Try again.', failed: 'Hevy did not complete the connection. Try again.', token_too_large: 'Hevy sent an access key that is too long for our secure cookie.' };
const result = new URLSearchParams(location.search).get('connect');
if (result) {
  let from = ''; try { if (sessionStorage.getItem(FROM)) from = '#history'; sessionStorage.removeItem(FROM); } catch { /* storage is blocked */ }
  history.replaceState(null, '', location.pathname + (location.hash || from));
}
if (result && !told[result]) coming = 'asking';
say(told[result ?? ''] ?? (kept ? '' : NOT_KEPT));
// A reload in the middle of a request looks like a lost answer: it may have been saved.
for (const kind of ['workout', 'routine'] as const) if (draft[kind]?.state.s === 'sending') step(kind, { e: 'reloaded' });
render(); void whoIs();
