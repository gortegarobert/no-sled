import { OPTIONS, optionByCode, type StationOption } from '../core/stations.ts';
import { RUN_TITLES, buildWorkout, canHold, matchOption, matchTemplate, nativeCheck, readWorkout, verifySaved, type Mapping, type SavedExercise, type SavedWorkout, type Template, type WorkoutPayload } from '../core/hevy.ts';
import { RPE_VALUES, checksum, cleanMachine, encodeMarker, newSessionId, validateRecord } from '../core/marker.ts';
import { SEGMENT_COUNT, segIndex, type SessionRecord } from '../core/segments.ts';
import { HISTORY_WEEKS, suggestLoad } from '../core/loads.ts';
import { missingData } from '../core/netblock.ts';
import { FRACTION, type Format, type StationNo, type Unit } from '../core/rules.ts';
import { DEFINITE_REFUSALS, reduceSave, type SaveEvent } from '../core/save.ts';
import { keyOf, leave, load, nothing, save, startedAgain, sweep, unresolved, type Kept, type Op, type Step } from './keep.ts';
import { cameElsewhere, leftElsewhere } from './session.ts';
import { READING, WORDS, ended, notComparable, stillWaiting, unsettled, unverified } from './words.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const field = (id: string) => $<HTMLInputElement>(id);
const val = (id: string) => field(id).value;
const el = (tag: string, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
const press = (text: string, run: (b: HTMLButtonElement) => unknown, cls = '') => { const b = el('button', text, cls) as HTMLButtonElement; b.onclick = () => { b.disabled = true; void run(b); }; return b; };

class Fail extends Error { constructor(readonly code: string, readonly body: any = {}) { super(READING[code] ?? 'Something went wrong.'); } }
/** The answer belongs to an account that is no longer on this page. It is dropped: not shown, not noted down. */
class Left extends Error {}
/** The stay of one account on this page. It ends when it disconnects, its connection ends or another account takes its place. */
let visit = new AbortController();
async function call(path: string, init?: RequestInit): Promise<any> {
  const write = init?.method === 'POST', mine = visit;
  // Reads are cancelled with the visit. A save that is on its way is not: its own account checks it later.
  const send: RequestInit = { credentials: 'same-origin', ...init, headers: { ...(owner ? { 'x-ns-account': owner } : {}), ...init?.headers }, ...(write ? {} : { signal: mine.signal }) };
  const got = await fetch(path, send).then(async (res) => ({ ok: res.ok, body: await res.json().catch(() => null) }), () => null);
  if (mine !== visit) throw new Left();
  if (!got) throw new Fail(write ? 'unknown_outcome' : 'offline');
  const { ok, body } = got;
  if (!body) throw new Fail(write ? 'unknown_outcome' : 'server');
  // The server has just said that this account no longer has the connection. Nothing else has to confirm it.
  if (!ok && !write && GONE.includes(body.error)) { gone(body.error); void connect(); throw new Left(); }
  if (!ok) throw new Fail(body.error ?? 'server', body);
  return body;
}

// ------------------------------------------------------------------ state
let me: { connected: boolean; username?: string; account?: string; csrf?: string; since?: number } = { connected: false };
/** The account whose data is on screen. It goes as soon as it is known that it has no connection. */
let owner: string | null = null;
let kept: Kept = nothing();
let catalogue: Template[] = [];
/** Exercises of a recovered form, usable before the list is read again. */
let recovered: Template[] = [];
let pending: { record: SessionRecord; mapping: Mapping; payload: WorkoutPayload } | null = null;
/** The last answer about an unresolved save. */
let answer: { text: string; candidate?: { id: string; title: string; when: string } } | null = null;

const blocked = (): never => { throw new Error('storage is blocked'); };
/** Reading localStorage throws when the browser blocks it. */
const disk: Storage = (() => { try { return localStorage; } catch { return { length: 0, key: blocked, getItem: blocked, setItem: blocked, removeItem: blocked, clear: blocked }; } })();
/** false when storage is blocked or full. Then the page works from memory, until it is closed. */
let remembered = true;
/** What could not be stored for the accounts that are not on screen. It is never shown to another one. */
const aside = new Map<string, Kept>();

/** What is kept for this account now. Another tab may have changed it. */
const onRecord = (): Kept => (owner && remembered ? load(disk, owner) : kept);
function update(change: (k: Kept) => Partial<Kept>) {
  const now = onRecord();
  kept = { ...now, ...change(now) };
  if (owner) remembered = save(disk, owner, kept, Date.now());
}

// ------------------------------------------------------------------ report
function note(k: string, v: unknown) { update((x) => ({ report: { ...x.report, [k]: v } })); drawReport(); }
/** What steps 4 and 5 found out is about one save. It ends with the next one. */
const withoutResult = (report: Kept['report']) => { const { s4: _, s5: __, verify: ___, description_length: ____, marker_saved: _____, save_error: ______, ...rest } = report; return rest; };
/** What can be said now. While a save has no answer, what is stored about an earlier one is not about it. */
const said = (k: Kept): Kept['report'] => unresolved(k) ? { ...withoutResult(k.report), ...(k.report.save_error ? { save_error: k.report.save_error } : {}), s4: `PENDING ${waiting(k)}` } : k.report;
const waiting = (k: Kept) => k.op?.state.s === 'pending' && k.op.state.checked ? 'Not in Hevy' : 'Pending verification';
function drawReport() {
  // The tick shows what the report says, so it cannot outlive the save that it was about.
  field('private').checked = String(kept.report.private_seen_in_hevy ?? '').startsWith('yes');
  $('report').textContent = ['Roxcost connection check', ...Object.entries(said(kept)).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)].join('\n');
}
function paint(step: Step, ok: boolean | null, text: string) {
  const s = $(step);
  s.classList.toggle('pass', ok === true); s.classList.toggle('fail', ok === false);
  s.querySelector('[data-state]')!.textContent = text;
}
function mark(step: Step, ok: boolean | null, text: string) { paint(step, ok, text); if (ok !== null) note(step, `${ok ? 'PASS' : 'FAIL'} ${text}`); }
const sets = (n: number) => `${n} set${n === 1 ? '' : 's'}`;
const failed = (step: Step, e: unknown) => e instanceof Left ? undefined : mark(step, false, e instanceof Error ? e.message : 'Something went wrong.');

// ------------------------------------------------------------------ one account at a time
const LATER = ['s2', 's3', 's4', 's5', 's6'] as const;
/** A step as the report of this account has it, so that both say the same. */
function paintFrom(id: Step) {
  if (id === 's4' && unresolved(kept)) return paint(id, null, waiting(kept));
  const m = /^(PASS|FAIL) ?(.*)$/.exec(String(said(kept)[id] ?? ''));
  paint(id, m ? m[1] === 'PASS' : null, m ? m[2] || (m[1] === 'PASS' ? 'Passed before you disconnected' : 'Did not pass before you disconnected') : '');
}
/** Clears the page and shows what this browser keeps for one account, or nothing. */
function show(account: string | null) {
  visit.abort(); visit = new AbortController();
  if (owner && !remembered) aside.set(owner, { ...kept, at: Date.now() });
  const mine = account ? aside.get(account) : undefined, stored = account ? load(disk, account) : nothing();
  // Another tab may have been able to store something newer.
  remembered = !mine || stored.at > mine.at;
  owner = account; kept = remembered ? stored : mine!;
  if (account) aside.delete(account);
  catalogue = []; recovered = []; pending = null; answer = null;
  for (const id of ['matches', 'historyOut', 'historyPick', 'saveOut', 'verifyOut', 'recoverOut', 'previewText', 'previewNote']) $(id).replaceChildren();
  $('preview').hidden = true; field('did').checked = false;
  $<HTMLFormElement>('blockForm').reset();
  field('option').value = 'tsp'; field('when').value = halfAnHourAgo();
  fillOption();
  LATER.forEach(paintFrom);
  if (kept.op?.state.s === 'sending') step({ e: 'reloaded' });
  restoreForm(); drawReport(); drawSave();
}

/** The answers that say that the account on this page is not the one connected. */
const GONE = ['reauth', 'other_account'];
/** That account has no connection any more, and nobody pressed Disconnect here. Its data goes at once. */
function gone(why: string) {
  if (!owner) return;
  const text = why === 'other_account' ? READING.other_account! : ended(remembered);
  show(null); $('notice').textContent = text;
}
/** After Disconnect only a part is kept. true if that includes a save that is not verified. */
function depart(at: number | null): boolean {
  kept = leave(onRecord(), Date.now(), at); remembered = save(disk, owner!, kept, Date.now());
  return unresolved(kept);
}

/** Tells the other tabs who is connected now, or who has just disconnected and when. It stores nothing. */
type News = { now: string | null; since: number } | { left: string; at: number | null };
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('ns_check') : null;
const tell = (n: News) => tabs?.postMessage(n);
if (tabs) tabs.onmessage = ({ data: n }: MessageEvent<News>) => {
  // The other tab has it from the server. This page does not wait to hear it again: if its own
  // question failed, the data of an account that is gone would stay here.
  // Whoever disconnected has already stored what is kept, unless there is no storage.
  if ('left' in n) { if (n.left === owner) { if (!remembered) depart(n.at); show(null); } } else if (n.now !== owner) gone(n.now ? 'other_account' : 'reauth');
  const same = 'now' in n && n.now === (me.account ?? null) && n.since === (me.since ?? 0);
  // While this tab is still asking who is connected, the answer on its way may already be out of date.
  if (!same || answered !== asked) void connect();
};

// ------------------------------------------------------------------ 1. connect
let asked = 0, answered = 0;
async function connect() {
  const turn = ++asked;
  const q = new URLSearchParams(location.search).get('connect');
  if (q) history.replaceState(null, '', location.pathname);
  const told: Record<string, string> = { declined: 'You declined the connection. Nothing was changed.', expired: 'That sign-in link expired. Try again.', failed: 'Hevy did not complete the connection. Try again.', token_too_large: 'Hevy sent an access key that is too long for our secure cookie.' };
  if (q && told[q]) { $('notice').textContent = told[q]; note('connect_result', q); }
  let now: typeof me;
  try { now = await call('/api/session'); } catch (e) { if (turn === asked) { answered = turn; failed('s1', e); } return; }
  // It was asked again meanwhile. This answer could bring back who was here before.
  if (turn !== asked) return;
  answered = turn; me = now; tell({ now: me.account ?? null, since: me.since ?? 0 });
  const account = me.account ?? null;
  if (account !== owner) {
    if (owner) gone(account ? 'other_account' : 'reauth'); else if (!(q && told[q])) $('notice').textContent = '';
    if (account) { cameElsewhere(disk, account, Date.now()); show(account); }
  }
  $('logout').hidden = !me.connected; $('connect').hidden = me.connected;
  if (me.connected) { mark('s1', true, 'Connected'); paint('s1', true, `Connected as ${me.username}`); } else paint('s1', null, 'Not connected');
}
$('logout').onclick = async () => {
  let closed: { account?: string | null; at?: number } = {};
  // If another account has the connection, that one stays. This page still lets go of its own.
  try { closed = await call('/api/logout', { method: 'POST' }); } catch (e) { if (!(e instanceof Fail && e.code === 'other_account')) return failed('s1', e); }
  let text = '';
  if (owner) {
    const at = closed.account === owner ? closed.at ?? null : null;
    if (depart(at)) text = stillWaiting(remembered);
    // The session of /race is of the same account, and Disconnect means the same there.
    leftElsewhere(disk, owner, Date.now());
    tell({ left: owner, at });
  }
  show(null);
  $('notice').textContent = text;
  await connect();
};
addEventListener('storage', (e) => {
  if (!owner || e.key !== keyOf(owner)) return;
  const other = load(disk, owner);
  // Disconnected in another tab: this one must not go on showing the data.
  if (other.left !== kept.left || e.newValue === null) { show(null); void connect(); return; }
  const before = kept;
  kept = other; drawSave();
  // What another tab did to a step is shown here too, and its result does not stay under the next save.
  for (const id of LATER) if (said(before)[id] !== said(kept)[id]) paintFrom(id);
  if (before.report.s6 && !kept.report.s6) $('recoverOut').replaceChildren();
});

// ------------------------------------------------------------------ 2. catalogue
const option = (value: string, text: string) => { const o = document.createElement('option'); o.value = value; o.textContent = text; return o; };
async function readCatalogue() {
  const all: Template[] = [];
  let pages = 1;
  for (let p = 1; p <= pages && p <= 40; p++) { const x = await call(`/api/templates?page=${p}`); all.push(...x.items); pages = x.pageCount; }
  catalogue = all;
  const types: Record<string, number> = {};
  for (const t of all) types[t.type] = (types[t.type] ?? 0) + 1;
  note('catalogue', { total: all.length, pages, types });
  const list = el('ul', '', 'list');
  const rows = [{ name: 'Run', m: matchTemplate(RUN_TITLES, 'm', all) }, ...OPTIONS.map((o) => ({ name: `${o.station}. ${o.name}`, code: o.code, m: matchOption(o, all) }))];
  const found: Record<string, string> = {};
  for (const r of rows) {
    const li = el('li'); li.append(el('b', r.name), el('span', r.m.exact ? r.m.exact.title : r.m.suggestions.length ? `Choose: ${r.m.suggestions[0]!.title}` : 'No match'));
    list.append(li);
    // Names the athlete made up stay out of the report.
    const standard = r.m.suggestions.filter((t) => !t.isCustom);
    found['code' in r ? r.code : 'run'] = r.m.exact ? `= ${r.m.exact.title} (${r.m.exact.type})` : standard.length ? `? ${standard.slice(0, 3).map((t) => `${t.title} (${t.type})`).join(' / ')}` : 'none';
  }
  note('matches', found);
  const box = document.createElement('details'); box.append(el('summary', `${rows.filter((r) => r.m.exact).length} of ${rows.length} Roxcost exercises match by name`), list);
  $('matches').replaceChildren(box);
  const sorted = all.slice().sort((a, b) => a.title.localeCompare(b.title));
  $('historyPick').replaceChildren(...sorted.filter((t) => t.type === 'weight_reps').map((t) => option(t.id, t.title)));
  fillMaps();
  mark('s2', all.length > 0, `${all.length} exercises read`);
}
$('catalogue').onclick = async (e) => { const b = e.currentTarget as HTMLButtonElement; b.disabled = true; paint('s2', null, 'Reading…'); try { await readCatalogue(); } catch (x) { failed('s2', x); } b.disabled = false; };

// ------------------------------------------------------------------ 3. history
$('history').onclick = async () => {
  const id = val('historyPick');
  if (!id) return paint('s3', null, 'Read your exercise list first.');
  try {
    const { items } = await call(`/api/history/${id}`);
    const s = suggestLoad(items, id, new Date());
    $('historyOut').textContent = s ? `Suggested start: ${s.kg} kg. Based on ${s.from.reps} reps at ${s.from.kg} kg on ${new Date(s.from.date).toLocaleDateString('en-GB')}.` : 'No usable set in the last 8 weeks. Start light.';
    note('history_sets', items.length); note('history_rule', s?.rule ?? 'start_light');
    if (items.length) mark('s3', true, `${sets(items.length)} read from the last ${HISTORY_WEEKS} weeks`); else paint('s3', null, 'Hevy answered, but there are no sets. Try an exercise you have logged.');
  } catch (e) { failed('s3', e); }
};

// ------------------------------------------------------------------ 4. save a block: the form
const N: StationNo = 2;
const VALUES = ['when', 'format', 'runMode', 'division', 'option', 'work', 'level', 'load', 'machine', 'rpe', 'tIn', 'tStation', 'tOut', 'tRun'] as const;
const current = (): StationOption => optionByCode(val('option'))!;
const known = () => [...catalogue, ...recovered.filter((r) => !catalogue.some((t) => t.id === r.id))];
function halfAnHourAgo() { const d = new Date(Date.now() - 30 * 60_000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); }

$('option').append(...OPTIONS.filter((o) => o.station === N).map((o) => option(o.code, o.name)));
$('rpe').append(...RPE_VALUES.map((v) => option(String(v), String(v))));
function fillOption() {
  const o = current(), work = field('work');
  $('workLabel').textContent = { m: 'Distance (m)', reps: 'Reps', s: 'Work time (s)' }[o.unit];
  // Hevy stores repetitions and seconds as whole numbers.
  Object.assign(work, o.unit === 'm' ? { step: '0.1', min: '0.1', inputMode: 'decimal' } : { step: '1', min: '1', inputMode: 'numeric' });
  $('levelWrap').hidden = o.load !== 'level'; $('loadWrap').hidden = o.load === 'level' || o.load === 'none';
  work.value = String(o.full * FRACTION[val('format') as Format]);
  fillMaps();
}
function fillMaps() {
  const o = current(), all = known(), chosen = { mapRun: val('mapRun'), mapStation: val('mapStation') };
  const run = matchTemplate(RUN_TITLES, 'm', all), st = matchOption(o, all);
  const rest = (first: Template[], unit: Unit, runOnly = false) => [...first, ...all.filter((t) => canHold(t, unit) && (!runOnly || t.type === 'distance_duration') && !first.includes(t)).sort((a, b) => a.title.localeCompare(b.title))];
  $('mapRun').replaceChildren(...(run.exact ? [] : [option('', catalogue.length ? 'Choose an exercise' : 'Read your exercise list first')]), ...rest(run.exact ? [run.exact] : [], 'm', true).map((t) => option(t.id, t.title)));
  $('mapStation').replaceChildren(...(st.exact ? [] : [option('', 'Description only')]), ...rest(st.exact ? [st.exact] : st.suggestions, o.unit).map((t) => option(t.id, t.title)), ...(st.exact ? [option('', 'Description only')] : []));
  for (const [id, v] of Object.entries(chosen)) if (v && [...$<HTMLSelectElement>(id).options].some((x) => x.value === v)) field(id).value = v;
}
const pick = (id: string) => known().find((t) => t.id === val(id)) ?? null;
/** Kept for its own account only, so an expired connection or a reload does not cost the form. */
function remember(id: string | null) { update(() => ({ form: { values: Object.fromEntries(VALUES.map((v) => [v, val(v)])), run: pick('mapRun'), station: pick('mapStation'), id } })); }
function restoreForm() {
  const f = kept.form;
  if (!f || unresolved(kept)) return;
  recovered = [f.run, f.station].filter((t) => t !== null);
  for (const id of ['option', 'format'] as const) field(id).value = f.values[id] ?? val(id);
  fillOption();
  for (const id of VALUES) field(id).value = f.values[id] ?? '';
  field('mapRun').value = f.run?.id ?? ''; field('mapStation').value = f.station?.id ?? '';
  // Back to the preview, never further: the athlete has to confirm again.
  if (f.id) preview(f.id);
}
const edited = () => { pending = null; $('preview').hidden = true; if (owner) remember(null); };
$('blockForm').oninput = edited;
for (const id of ['option', 'format']) $(id).onchange = () => { fillOption(); edited(); };

function preview(id: string) {
  try {
    const o = current(), num = (x: string) => (val(x) === '' ? null : Number(val(x)));
    const splits: (number | null)[] = Array(SEGMENT_COUNT).fill(null);
    ([['in', N, 'tIn'], ['station', N, 'tStation'], ['out', N, 'tOut'], ['run', N + 1, 'tRun']] as const).forEach(([k, n, x]) => { splits[segIndex(k, n)] = num(x); });
    const record = validateRecord({
      id, division: val('division'), format: val('format'), runMode: val('runMode'), startedAt: Math.round(new Date(val('when')).getTime() / 1000), pausedS: 0, splits, edited: [],
      stations: Array.from({ length: 8 }, (_, i) => i === N - 1 ? { code: o.code, unit: o.unit, value: num('work'), level: o.load === 'level' ? num('level') : null, loadKg: o.load === 'level' || o.load === 'none' ? null : num('load'), machine: cleanMachine(val('machine')), rpe: num('rpe') } : null),
    });
    const mapping: Mapping = { run: pick('mapRun'), stations: { [N]: pick('mapStation') } };
    const payload = buildWorkout(record, mapping);
    pending = { record, mapping, payload };
    $('previewText').textContent = `${payload.workout.title}\nPrivate · ${payload.workout.exercises.length} exercises\n\n${payload.workout.description}`;
    $('previewNote').textContent = notComparable(missingData(record.stations[N - 1]!));
    $('preview').hidden = false; field('did').checked = false; $<HTMLButtonElement>('save').disabled = true;
    paint('s4', null, 'Check the preview, then save.');
    return true;
  } catch (x) { pending = null; $('preview').hidden = true; paint('s4', null, x instanceof Error ? x.message : 'Check the values.'); return false; }
}
$<HTMLFormElement>('blockForm').onsubmit = (e) => { e.preventDefault(); const id = newSessionId(); if (preview(id) && owner) remember(id); };
$('did').onchange = () => { $<HTMLButtonElement>('save').disabled = !(field('did').checked && pending && me.connected && me.account === owner); };

// ------------------------------------------------------------------ 4. save a block: sending and checking
const step = (e: SaveEvent) => { update((k) => ({ op: k.op && { ...k.op, state: reduceSave(k.op.state, e) } })); drawSave(); };
/** Every save has to be seen as private on its own. */
const notSeenYet = (k: Kept) => { const { private_seen_in_hevy: _, ...report } = k.report; return report; };
/** What step 6 found out is about one save. It ends with the next one, and with the next recovery. */
const withoutStep6 = (report: Kept['report']) => { const { s6: _, recovered: __, workout_count: ___, ...rest } = report; return rest; };
/** An answer about a save counts only while that save is the one on record here. */
const isCurrent = (op: Op) => onRecord().op?.record.id === op.record.id;
/** The same workout may already be registered under the id of another tab. From then on, that is its id. */
const adopt = (id: unknown) => { if (typeof id === 'string') update((k) => ({ op: k.op && { ...k.op, record: { ...k.op.record, id } } })); };
const post = (path: string, op: Op, extra: object = {}) =>
  call(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ns-csrf': me.csrf ?? '' }, body: JSON.stringify({ account: owner, confirmed: true, performed: true, record: op.record, mapping: op.mapping, ...extra }) });

/** One save at a time in this browser, across tabs. The server enforces it again for every device. */
async function alone(work: () => Promise<void>) {
  const busy = () => paint('s4', null, 'Another tab is saving. Wait for it to finish.');
  if (!navigator.locks) return work();
  await navigator.locks.request('ns-save', { ifAvailable: true }, (lock) => (lock ? work() : busy()));
}
async function send() {
  const op = kept.op!;
  let r: any;
  try {
    r = await post('/api/workouts', op);
    if (typeof r.id !== 'string') throw new Fail('unknown_outcome');
  } catch (e) {
    // Disconnected meanwhile. The save stays on disk as sent, and is checked when its account comes back.
    if (e instanceof Left || !isCurrent(op)) return;
    const code = e instanceof Fail ? e.code : 'unknown_outcome';
    note('save_error', code);
    if ((DEFINITE_REFUSALS as readonly string[]).includes(code)) {
      // Nothing was created. The form is still there, with the same id, waiting for a new confirmation.
      update(() => ({ op: null })); drawSave(); restoreForm();
      mark('s4', false, WORDS[code] ?? 'Not saved.');
      if (GONE.includes(code)) {
        gone(code); await connect();
        // The form went with its account. Why it was not sent is still worth saying.
        if (!unresolved(kept)) paint('s4', false, WORDS[code]!);
      }
      return;
    }
    if (e instanceof Fail) adopt(e.body.op);
    step({ e: 'lost' }); paint('s4', null, 'Pending verification');
    return;
  }
  // Another tab may have checked this save, and finished with it, before the answer came.
  if (!isCurrent(op)) return;
  adopt(r.op); step({ e: 'created', hevyId: r.id });
  mark('s4', true, r.replayed ? 'Saved in Hevy before. Nothing new was sent.' : 'Saved in Hevy');
  await settled(r.id, r.at);
}
$('save').onclick = () => alone(async () => {
  const p = pending;
  if (!p || !owner || me.account !== owner) return;
  update(() => ({}));
  if (unresolved(kept)) { drawSave(); return paint('s4', null, 'Another save is waiting to be verified. Check that one first.'); }
  $<HTMLButtonElement>('save').disabled = true; $('preview').hidden = true; answer = null;
  // From here on, whatever is still being recovered or compared is about an earlier save.
  recovery++; paint('s5', null, ''); $('verifyOut').replaceChildren(); paint('s6', null, ''); $('recoverOut').replaceChildren();
  update((k) => ({ report: withoutResult(withoutStep6(notSeenYet(k))), op: { state: reduceSave({ s: 'idle' }, { e: 'send', kind: 'workout', id: p.record.id, at: Date.now() }), record: p.record, mapping: p.mapping } }));
  drawSave();
  await send();
});
const markOf = (record: SessionRecord, exercises: readonly SavedExercise[]) => checksum(encodeMarker(record, nativeCheck(exercises)));
/** It is in Hevy: the form is done, and step 6 starts from zero. `at` is the server's clock. */
async function settled(hevyId: string, at: number) {
  const op = kept.op!, mark6 = markOf(op.record, buildWorkout(op.record, op.mapping).workout.exercises);
  recovery++;
  update((k) => { const { s5: _, ...report } = withoutStep6(notSeenYet(k)); return { form: null, proof: { hevyId, mark: mark6, at, left: null }, report: { ...report, marker_saved: mark6 } }; });
  pending = null; answer = null; drawReport(); paint('s5', null, ''); paint('s6', null, ''); $('recoverOut').replaceChildren();
  await verify(hevyId);
}

function drawSave() {
  // The report says whether a save is waiting, so both are always drawn together.
  drawReport();
  const box = $('saveOut'); box.replaceChildren();
  const s = kept.op?.state;
  if (!s) return;
  const row = el('p', '', 'row');
  if (s.s === 'sending') box.append(el('p', 'Saving…'));
  if (s.s === 'saved') row.append(press('Read it back', () => verify(s.hevyId)));
  if (s.s === 'pending') {
    box.append(el('p', s.checked ? 'We looked through every workout in Hevy and it is not there. You can save it again.' : answer?.text ?? 'We did not get a clear answer from Hevy. Your workout may already be there, so check before saving it again.'));
    if (answer?.candidate) { const c = answer.candidate; box.append(el('p', `“${c.title}”, ${new Date(c.when).toLocaleString('en-GB')}`)); row.append(press('It is this one', () => reconcile(c.id))); }
    row.append(press('Check in Hevy', () => reconcile()));
    if (s.checked) row.append(press('Save again', () => alone(async () => { step({ e: 'retry_confirmed', at: Date.now() }); if (kept.op?.state.s === 'sending') await send(); }), 'quiet'));
    else if (answer) row.append(press('Stop checking', () => { answer = null; update(() => ({ op: null })); drawSave(); paint('s4', null, 'Not verified. The same workout still cannot be saved twice.'); }, 'quiet'));
  }
  if (row.childElementCount) box.append(row);
}
/** The server looks through the whole history, a few pages per request, and decides. */
async function reconcile(accept?: string) {
  const op = kept.op;
  if (op?.state.s !== 'pending') return drawSave();
  let r: any;
  try {
    do {
      r = await post('/api/workouts/check', op, { sentAt: op.state.at, ...(accept ? { accept } : {}) });
      // The athlete stopped checking, or another tab settled it.
      if (!isCurrent(op)) return;
      if (r.why === 'searching') paint('s4', null, `Looking in Hevy: ${r.checked} of ${r.total ?? 'your'} workouts…`);
    } while (r.why === 'searching');
  } catch (e) {
    if (e instanceof Left || !isCurrent(op)) return;
    const code = e instanceof Fail ? e.code : 'server';
    // The check failed, not the save. An earlier "not there" does not outlive it either.
    answer = { text: unverified(code) };
    step({ e: 'inconclusive' }); paint('s4', null, 'Pending verification');
    if (GONE.includes(code)) { gone(code); await connect(); }
    return;
  }
  adopt(r.op); answer = null;
  if (r.state === 'saved') {
    step({ e: 'found', hevyId: r.id }); mark('s4', true, 'Found in Hevy. It was saved.');
    return settled(r.id, r.at);
  }
  if (r.state === 'not_found') { step({ e: 'not_found' }); return paint('s4', null, 'Not in Hevy'); }
  answer = { text: unsettled(r.why, r), candidate: r.candidate };
  step({ e: 'inconclusive' }); paint('s4', null, 'Pending verification');
}

// ------------------------------------------------------------------ 5. verify
async function verify(id: string) {
  const op = kept.op;
  if (!op) return;
  try {
    const got = (await call(`/api/workouts/${id}`)) as SavedWorkout;
    // A later save may have taken its place. This answer is not about that one.
    if (!isCurrent(op)) return;
    const problems = verifySaved(buildWorkout(op.record, op.mapping), got);
    // Saved and read back: the workout itself is no longer needed here.
    update(() => ({ op: null })); drawSave();
    note('verify', problems.length ? problems : 'identical'); note('description_length', got.description?.length ?? 0);
    $('verifyOut').textContent = problems.length ? `Differences: ${problems.join(', ')}` : 'Every value came back unchanged.';
    mark('s5', !problems.length, problems.length ? 'Saved, but something changed' : 'Identical after reading it back');
  } catch (e) { if (e instanceof Left || !isCurrent(op)) return; drawSave(); failed('s5', e); }
}
$('private').onchange = () => note('private_seen_in_hevy', field('private').checked ? 'yes (by eye)' : 'not confirmed');

// ------------------------------------------------------------------ 6. recover
const MAX_PAGES = 100;
/** Goes up with every recovery and with every save, so that only the last one can write its result. */
let recovery = 0;
/** The save that step 6 is about: whose it is, which one, and the Disconnect that came after it. */
const subject = () => { const p = onRecord().proof; return JSON.stringify([owner, p?.hevyId, p?.mark, p?.at, p?.left]); };
/**
 * Starts a recovery. What the last one found is taken back first, so if this one fails there is no old
 * result left to be read as today's. Returns whether an answer may still be used: not after another
 * save, another recovery or another Disconnect, here or in another tab.
 */
function begin(): () => boolean {
  const turn = ++recovery, about = subject();
  update((k) => ({ report: withoutStep6(k.report) }));
  drawReport(); paint('s6', null, 'Reading…'); $('recoverOut').replaceChildren();
  return () => turn === recovery && about === subject();
}
async function sessions(until: (w: SavedWorkout) => boolean): Promise<{ w: SavedWorkout; record: SessionRecord }[]> {
  const out: { w: SavedWorkout; record: SessionRecord }[] = [];
  for (let p = 1, n = 1; p <= n && p <= MAX_PAGES; p++) {
    const x = await call(`/api/workouts?page=${p}`); n = x.pageCount;
    for (const w of x.items as SavedWorkout[]) { const r = readWorkout(w); if (r.ok) out.push({ w, record: r.record }); }
    if ((x.items as SavedWorkout[]).some(until)) break;
  }
  return out;
}
/**
 * After a lost answer, "it is not in Hevy" is only believed if the count and the list agree, so it is
 * good to know whether they do. This says nothing about any save, and if it fails nothing else does.
 */
async function compareCount(still: () => boolean) {
  const line = el('p', 'Counting your workouts…'); $('recoverOut').append(line);
  const say = (result: string, text: string) => { if (!still()) return line.remove(); line.textContent = text; note('workout_count', result); };
  try {
    const ids = new Set<string>();
    let seen = 0;
    for (let p = 1, n = 1; p <= n; p++) {
      if (p > MAX_PAGES) return say('not checked: the list is too long', 'Your list is too long to compare it here with the count of workouts.');
      const x = await call(`/api/workouts?page=${p}`); n = x.pageCount;
      for (const w of x.items as SavedWorkout[]) { seen++; ids.add(w.id); }
    }
    const { count } = await call('/api/workouts/count');
    if (!Number.isInteger(count)) return say('not checked: the count could not be read', 'The count of workouts could not be read. Press the button again to compare it.');
    const same = count === seen && ids.size === seen, counts = `Hevy counts ${count} workout${count === 1 ? '' : 's'}`;
    say(`${same ? 'PASS' : 'FAIL'} count ${count}, list ${seen}`, same ? `${counts}, and its list has ${seen}.` : `${counts}, but its list has ${seen}. While they differ, a save that gets no answer cannot be offered again.`);
  } catch (e) { if (!(e instanceof Left)) say('not checked: the list could not be read', 'The count of workouts could not be compared with the list. Press the button again.'); }
}
$('recover').onclick = async (e) => { const b = e.currentTarget as HTMLButtonElement; b.disabled = true; const still = begin(); if (await recover(still)) await compareCount(still); b.disabled = false; };
/** false if there is nothing to go on with: the list could not be read, or the answer came too late. */
async function recover(still: () => boolean): Promise<boolean> {
  const late = () => { paint('s6', null, 'You saved or disconnected meanwhile, so that answer was not used. Press the button again.'); return false; };
  const proof = kept.proof;
  const renewed = startedAgain(proof, me.since);
  try {
    const all = await sessions((w) => w.id === proof?.hevyId);
    if (!still()) return late();
    const list = el('ul', '', 'list');
    for (const x of all) { const li = el('li'); li.append(el('b', new Date(x.record.startedAt * 1000).toLocaleString('en-GB')), el('span', `${x.record.splits.filter((s) => s !== null).length} splits recovered`)); list.append(li); }
    $('recoverOut').replaceChildren(list);
    if (!proof) { paint('s6', null, 'Save a workout in step 4 first.'); return true; }
    if (!renewed) { paint('s6', null, 'This needs a new start after the save: press Disconnect, connect the same account again and repeat.'); return true; }
    note('recovered', all.map((x) => markOf(x.record, x.w.exercises)));
    const same = all.some((x) => x.w.id === proof.hevyId && markOf(x.record, x.w.exercises) === proof.mark);
    mark('s6', same, same ? `${all.length} recovered, identical to what was saved` : all.length ? `${all.length} recovered, but not the one saved here` : 'The saved workout was not found');
    return true;
  } catch (e) {
    if (e instanceof Left) return false;
    if (!still()) return late();
    failed('s6', e); note('workout_count', 'not checked: the list could not be read');
    return false;
  }
}

$('copy').onclick = async () => { try { await navigator.clipboard.writeText($('report').textContent!); $('copy').textContent = 'Copied'; } catch { getSelection()!.selectAllChildren($('report')); } };
// A page restored by the Back button may belong to an account that has since disconnected.
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
sweep(disk, Date.now());
show(null); void connect();
