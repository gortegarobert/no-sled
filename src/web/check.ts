import { OPTIONS, optionByCode, type StationOption } from '../core/stations.ts';
import { RUN_TITLES, buildWorkout, canHold, matchOption, matchTemplate, nativeCheck, readWorkout, verifySaved, type Mapping, type SavedWorkout, type Template, type WorkoutPayload } from '../core/hevy.ts';
import { RPE_VALUES, checksum, cleanMachine, encodeMarker, newSessionId, validateRecord } from '../core/marker.ts';
import { SEGMENT_COUNT, segIndex, type SessionRecord } from '../core/segments.ts';
import { HISTORY_WEEKS, suggestLoad } from '../core/loads.ts';
import { FRACTION, type Format, type StationNo } from '../core/rules.ts';
import { DEFINITE_REFUSALS, reduceSave, type SaveEvent, type SaveState } from '../core/save.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const val = (id: string) => $<HTMLInputElement>(id).value;
const el = (tag: string, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del: (k: string) => { try { localStorage.removeItem(k); } catch { /* storage is blocked */ } },
};

const WORDS: Record<string, string> = {
  reauth: 'Your Hevy connection has ended. Connect again. Nothing was lost.',
  forbidden: 'Hevy refused this request. The app may be missing a permission.',
  rate_limited: 'Hevy is receiving too many requests. Wait five minutes, then try again.',
  not_found: 'Hevy could not find it.', hevy_down: 'Hevy is not responding. Try again in a moment.',
  invalid: 'Hevy did not accept this data. Nothing was saved.', other_account: 'This is a different Hevy account from the one that started. Nothing was saved.',
  server: 'Something went wrong on our side. Nothing was sent.', offline: 'You seem to be offline.',
};
class Fail extends Error { constructor(readonly code: string) { super(WORDS[code] ?? 'Something went wrong.'); } }
async function call(path: string, init?: RequestInit): Promise<any> {
  let res: Response;
  try { res = await fetch(path, { credentials: 'same-origin', ...init }); } catch { throw new Fail(init?.method === 'POST' ? 'unknown_outcome' : 'offline'); }
  const body = await res.json().catch(() => ({ error: init?.method === 'POST' ? 'unknown_outcome' : 'server' }));
  if (!res.ok) throw new Fail(body.error ?? 'server');
  return body;
}

// ------------------------------------------------------------------ report
type Step = 's1' | 's2' | 's3' | 's4' | 's5' | 's6';
const REPORT_KEY = 'ns_check_report';
const report: Record<string, unknown> = JSON.parse(store.get(REPORT_KEY) ?? '{}');
function note(k: string, v: unknown) { report[k] = v; store.set(REPORT_KEY, JSON.stringify(report)); drawReport(); }
function drawReport() { $('report').textContent = ['No Sled connection check', ...Object.entries(report).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)].join('\n'); }
function mark(step: Step, ok: boolean | null, text: string) {
  const s = $(step);
  s.classList.toggle('pass', ok === true); s.classList.toggle('fail', ok === false);
  s.querySelector('[data-state]')!.textContent = text;
  if (ok !== null) note(step, `${ok ? 'PASS' : 'FAIL'} ${text}`);
}
/** Connecting reloads the page, so finished steps are redrawn from the report. */
function restore() {
  for (const id of ['s2', 's3', 's4', 's5', 's6'] as const) {
    const m = /^(PASS|FAIL) (.*)$/.exec(String(report[id] ?? ''));
    if (!m) continue;
    $(id).classList.add(m[1] === 'PASS' ? 'pass' : 'fail');
    $(id).querySelector('[data-state]')!.textContent = m[2]!;
  }
}
const sets = (n: number) => `${n} set${n === 1 ? '' : 's'}`;
const failed = (step: Step, e: unknown) => mark(step, false, e instanceof Error ? e.message : 'Something went wrong.');

// ------------------------------------------------------------------ state
let me: { connected: boolean; username?: string; account?: string; csrf?: string } = { connected: false };
let catalogue: Template[] = [];
let pending: { record: SessionRecord; mapping: Mapping; payload: WorkoutPayload } | null = null;
const SAVE_KEY = 'ns_check_save';
interface Draft { state: SaveState; record: SessionRecord; mapping: Mapping; account: string }
let draft: Draft | null = (() => { try { return JSON.parse(store.get(SAVE_KEY) ?? 'null') as Draft | null; } catch { return null; } })();
const step = (e: SaveEvent) => { if (draft) { draft = { ...draft, state: reduceSave(draft.state, e) }; store.set(SAVE_KEY, JSON.stringify(draft)); } drawSave(); };

// ------------------------------------------------------------------ 1. connect
async function connect() {
  const q = new URLSearchParams(location.search).get('connect');
  if (q) history.replaceState(null, '', location.pathname);
  const text: Record<string, string> = { declined: 'You declined the connection. Nothing was changed.', expired: 'That sign-in link expired. Try again.', failed: 'Hevy did not complete the connection. Try again.', token_too_large: 'Hevy sent an access key that is too long for our secure cookie.' };
  if (q && text[q]) { $('notice').textContent = text[q]; note('connect_result', q); }
  try { me = await call('/api/session'); } catch (e) { return failed('s1', e); }
  $('logout').hidden = !me.connected; $('connect').hidden = me.connected;
  if (me.connected) mark('s1', true, 'Connected'); else mark('s1', null, 'Not connected');
  if (me.connected) $('s1').querySelector('[data-state]')!.textContent = `Connected as ${me.username}`;
}
$('logout').onclick = async () => { try { await call('/api/logout', { method: 'POST' }); catalogue = []; await connect(); } catch (e) { failed('s1', e); } };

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
  const box = document.createElement('details'); box.append(el('summary', `${rows.filter((r) => r.m.exact).length} of ${rows.length} No Sled exercises match by name`), list);
  $('matches').replaceChildren(box);
  const sorted = all.slice().sort((a, b) => a.title.localeCompare(b.title));
  $('historyPick').replaceChildren(...sorted.filter((t) => t.type === 'weight_reps').map((t) => option(t.id, t.title)));
  fillMaps();
  mark('s2', all.length > 0, `${all.length} exercises read`);
}
$('catalogue').onclick = async (e) => { const b = e.currentTarget as HTMLButtonElement; b.disabled = true; mark('s2', null, 'Reading…'); try { await readCatalogue(); } catch (x) { failed('s2', x); } b.disabled = false; };

// ------------------------------------------------------------------ 3. history
$('history').onclick = async () => {
  const id = val('historyPick');
  if (!id) return mark('s3', null, 'Read your exercise list first.');
  try {
    const { items } = await call(`/api/history/${id}`);
    const s = suggestLoad(items, id, new Date());
    $('historyOut').textContent = s ? `Suggested start: ${s.kg} kg. Based on ${s.from.reps} reps at ${s.from.kg} kg on ${new Date(s.from.date).toLocaleDateString('en-GB')}.` : 'No usable set in the last 8 weeks. Start light.';
    note('history_sets', items.length); note('history_rule', s?.rule ?? 'start_light');
    if (items.length) mark('s3', true, `${sets(items.length)} read from the last ${HISTORY_WEEKS} weeks`); else mark('s3', null, 'Hevy answered, but there are no sets. Try an exercise you have logged.');
  } catch (e) { failed('s3', e); }
};

// ------------------------------------------------------------------ 4. save a block
const N: StationNo = 2;
const current = (): StationOption => optionByCode(val('option'))!;
$('option').append(...OPTIONS.filter((o) => o.station === N).map((o) => option(o.code, o.name)));
$<HTMLSelectElement>('option').value = 'tsp';
$('rpe').append(...RPE_VALUES.map((v) => option(String(v), String(v))));
function fillOption() {
  const o = current();
  $('workLabel').textContent = { m: 'Distance (m)', reps: 'Reps', s: 'Work time (s)' }[o.unit];
  $('levelWrap').hidden = o.load !== 'level'; $('loadWrap').hidden = o.load === 'level' || o.load === 'none';
  $<HTMLInputElement>('work').value = String(o.full * FRACTION[val('format') as Format]);
  fillMaps();
}
function fillMaps() {
  const o = current();
  const run = matchTemplate(RUN_TITLES, 'm', catalogue), st = matchOption(o, catalogue);
  const rest = (first: Template[], unit: 'm' | 'reps' | 's', runOnly = false) => [...first, ...catalogue.filter((t) => canHold(t, unit) && (!runOnly || t.type === 'distance_duration') && !first.includes(t)).sort((a, b) => a.title.localeCompare(b.title))];
  $('mapRun').replaceChildren(...(run.exact ? [] : [option('', catalogue.length ? 'Choose an exercise' : 'Read your exercise list first')]), ...rest(run.exact ? [run.exact] : [], 'm', true).map((t) => option(t.id, t.title)));
  $('mapStation').replaceChildren(...(st.exact ? [] : [option('', 'Description only')]), ...rest(st.exact ? [st.exact] : st.suggestions, o.unit).map((t) => option(t.id, t.title)), ...(st.exact ? [option('', 'Description only')] : []));
}
$('option').onchange = fillOption; $('format').onchange = fillOption;
const local = new Date(Date.now() - 30 * 60_000); local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
$<HTMLInputElement>('when').value = local.toISOString().slice(0, 16);

$<HTMLFormElement>('blockForm').onsubmit = (e) => {
  e.preventDefault();
  try {
    const o = current(), num = (id: string) => (val(id) === '' ? null : Number(val(id)));
    const splits: (number | null)[] = Array(SEGMENT_COUNT).fill(null);
    ([['in', N, 'tIn'], ['station', N, 'tStation'], ['out', N, 'tOut'], ['run', N + 1, 'tRun']] as const).forEach(([k, n, id]) => { splits[segIndex(k, n)] = num(id); });
    const record = validateRecord({
      id: newSessionId(), division: val('division'), format: val('format'), runMode: val('runMode'), startedAt: Math.round(new Date(val('when')).getTime() / 1000), pausedS: 0, splits, edited: [],
      stations: Array.from({ length: 8 }, (_, i) => i === N - 1 ? { code: o.code, unit: o.unit, value: num('work'), level: o.load === 'level' ? num('level') : null, loadKg: o.load === 'level' || o.load === 'none' ? null : num('load'), machine: cleanMachine(val('machine')), rpe: num('rpe') } : null),
    });
    const pick = (id: string) => catalogue.find((t) => t.id === val(id)) ?? null;
    const mapping: Mapping = { run: pick('mapRun'), stations: { [N]: pick('mapStation') } };
    const payload = buildWorkout(record, mapping);
    pending = { record, mapping, payload };
    $('previewText').textContent = `${payload.workout.title}\nPrivate · ${payload.workout.exercises.length} exercises\n\n${payload.workout.description}`;
    $('preview').hidden = false; $<HTMLInputElement>('did').checked = false; $<HTMLButtonElement>('save').disabled = true;
    mark('s4', null, 'Check the preview, then save.');
  } catch (x) { pending = null; $('preview').hidden = true; mark('s4', null, x instanceof Error ? x.message : 'Check the values.'); }
};
$('blockForm').oninput = () => { pending = null; $('preview').hidden = true; };
$('did').onchange = () => { $<HTMLButtonElement>('save').disabled = !($<HTMLInputElement>('did').checked && pending && me.connected); };

async function send() {
  const d = draft!;
  const work = async () => {
    try {
      const r = await call('/api/workouts', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ns-csrf': me.csrf ?? '' }, body: JSON.stringify({ account: d.account, confirmed: true, performed: true, record: d.record, mapping: d.mapping }) });
      step({ e: 'created', hevyId: r.id });
      mark('s4', true, 'Saved in Hevy');
      await verify(r.id);
    } catch (e) {
      const code = e instanceof Fail ? e.code : 'unknown_outcome';
      note('save_error', code);
      if ([...DEFINITE_REFUSALS, 'other_account', 'server'].includes(code)) { step({ e: 'refused', why: code }); mark('s4', false, WORDS[code] ?? 'Not saved.'); if (code === 'reauth') await connect(); }
      else { step({ e: 'lost' }); mark('s4', null, 'Pending verification'); }
    }
  };
  if (!navigator.locks) return work();
  await navigator.locks.request('ns-save', { ifAvailable: true }, async (lock) => { if (lock) await work(); else { step({ e: 'refused', why: 'busy' }); mark('s4', null, 'Another tab is saving. Wait for it to finish.'); } });
}
$('save').onclick = async () => {
  if (!pending || !me.account || draft?.state.s === 'sending' || draft?.state.s === 'pending') return;
  $<HTMLButtonElement>('save').disabled = true;
  draft = { state: { s: 'idle' }, record: pending.record, mapping: pending.mapping, account: me.account };
  step({ e: 'send', kind: 'workout', id: pending.record.id, at: Date.now() });
  $('preview').hidden = true;
  await send();
};
function drawSave() {
  const box = $('saveOut'); box.replaceChildren();
  if (!draft) return;
  const s = draft.state;
  if (s.s === 'sending') box.append(el('p', 'Saving…'));
  if (s.s === 'pending') {
    box.append(el('p', s.checked ? 'Not in Hevy yet. Check the Hevy app before you save again.' : 'We did not get an answer from Hevy. The workout may or may not be saved.'));
    const row = el('p', '', 'row');
    const look = el('button', 'Check in Hevy') as HTMLButtonElement; look.onclick = () => reconcile(look); row.append(look);
    if (s.checked) { const again = el('button', 'Save again', 'quiet') as HTMLButtonElement; again.onclick = async () => { again.disabled = true; step({ e: 'retry_confirmed', at: Date.now() }); await send(); }; row.append(again); }
    box.append(row);
  }
}
async function findByMarker(test: (r: SessionRecord) => boolean, pages = 3): Promise<{ w: SavedWorkout; record: SessionRecord }[]> {
  const out: { w: SavedWorkout; record: SessionRecord }[] = [];
  for (let p = 1, n = 1; p <= n && p <= pages; p++) {
    const x = await call(`/api/workouts?page=${p}`); n = x.pageCount;
    for (const w of x.items as SavedWorkout[]) { const r = readWorkout(w); if (r.ok && test(r.record)) out.push({ w, record: r.record }); }
  }
  return out;
}
async function reconcile(b: HTMLButtonElement) {
  b.disabled = true;
  try {
    const hit = (await findByMarker((r) => r.id === draft!.record.id))[0];
    if (hit) { step({ e: 'found', hevyId: hit.w.id }); mark('s4', true, 'Found in Hevy. It was saved.'); await verify(hit.w.id); } else step({ e: 'not_found' });
  } catch (e) { b.disabled = false; $('saveOut').append(el('p', e instanceof Error ? e.message : '')); }
}

// ------------------------------------------------------------------ 5. verify
async function verify(id: string) {
  try {
    const got = (await call(`/api/workouts/${id}`)) as SavedWorkout;
    const problems = verifySaved(buildWorkout(draft!.record, draft!.mapping), got);
    note('verify', problems.length ? problems : 'identical'); note('description_length', got.description?.length ?? 0); note('marker_saved', checksum(encodeMarker(draft!.record, nativeCheck(got.exercises))));
    $('verifyOut').textContent = problems.length ? `Differences: ${problems.join(', ')}` : 'Every value came back unchanged.';
    mark('s5', !problems.length, problems.length ? 'Saved, but something changed' : 'Identical after reading it back');
  } catch (e) { failed('s5', e); }
}
$('private').onchange = () => note('private_seen_in_hevy', $<HTMLInputElement>('private').checked ? 'yes (by eye)' : 'not confirmed');

// ------------------------------------------------------------------ 6. recover
$('recover').onclick = async () => {
  try {
    const all = await findByMarker(() => true);
    note('recovered', all.map((x) => checksum(encodeMarker(x.record, nativeCheck(x.w.exercises)))));
    const list = el('ul', '', 'list');
    for (const x of all) { const li = el('li'); li.append(el('b', new Date(x.record.startedAt * 1000).toLocaleString('en-GB')), el('span', `${x.record.splits.filter((s) => s !== null).length} splits recovered`)); list.append(li); }
    $('recoverOut').replaceChildren(list);
    const same = all.some((x) => checksum(encodeMarker(x.record, nativeCheck(x.w.exercises))) === report.marker_saved);
    mark('s6', all.length > 0 && same, all.length ? (same ? `${all.length} recovered, identical to what was saved` : `${all.length} recovered, but not the one saved here`) : 'No No Sled sessions found in the last 30 workouts');
  } catch (e) { failed('s6', e); }
};

$('copy').onclick = async () => { try { await navigator.clipboard.writeText($('report').textContent!); $('copy').textContent = 'Copied'; } catch { getSelection()!.selectAllChildren($('report')); } };
addEventListener('pageshow', (e) => { if (e.persisted) void connect(); });
if (draft?.state.s === 'sending') step({ e: 'reloaded' });
drawReport(); restore(); drawSave(); fillOption(); void connect();
