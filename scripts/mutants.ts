// Deliberate bugs. Each one undoes a correction of the external audit in a copy of the project and
// runs the tests, which have to fail. A bug that no test notices makes this script fail.
//   npm run test:mutants               engine and server, about a minute
//   npm run test:mutants -- --browser  also the ones that only a browser can see
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

interface Mutant { id: string; what: string; file: string; from: string; to: string; flows?: string }
const MUTANTS: Mutant[] = [
  { id: 'A1', what: 'the register lets a pending save through', file: 'src/worker/ledger.ts', from: "if (row && row.state !== 'absent') return", to: "if (row && row.state === 'saved') return" },
  { id: 'A1', what: 'the same content under another id is not recognised', file: 'src/worker/ledger.ts', from: "?? (kind === 'workout' ? sql", to: "?? (Boolean(0) ? sql" },
  { id: 'A1', what: 'a lost answer counts as a refusal', file: 'src/worker/app.ts', from: "code === 'unknown_outcome' ? 'unknown' : 'refused'", to: "'refused'" },
  { id: 'A1', what: 'an incomplete search counts as complete', file: 'src/worker/app.ts', from: 'if (!complete) return', to: 'if (Boolean(0)) return' },
  { id: 'A1', what: 'a search made too early counts', file: 'src/worker/app.ts', from: 'if (scan.from < op.at + QUIET_MS) return', to: 'if (Boolean(0)) return' },
  { id: 'A1', what: 'a doubtful match is ignored', file: 'src/worker/app.ts', from: 'if (scan.maybe) {', to: 'if (Boolean(0) && scan.maybe) {' },
  { id: 'A1', what: 'only three pages are searched', file: 'src/worker/app.ts', from: 'scan.pages = Number(x.pageCount) || scan.pages;', to: 'scan.pages = Math.min(3, Number(x.pageCount) || scan.pages);' },
  { id: 'A1', what: 'an old negative search comes back to life', file: 'src/worker/ledger.ts', from: "sql.exec(`UPDATE op SET state = 'unknown' WHERE kind = ? AND id = ?`, kind, String(r.id));", to: '' },
  { id: 'A2', what: 'edited exercises are accepted', file: 'src/core/hevy.ts', from: 'nativeCheck(w.exercises) === m.native ?', to: 'Boolean(1) ?' },
  { id: 'A2', what: 'effort is left out of the check', file: 'src/core/hevy.ts', from: ", 'duration_seconds', 'rpe'] as const;", to: ", 'duration_seconds'] as const;" },
  { id: 'A2', what: 'an invalid date is close to everything', file: 'src/core/hevy.ts', from: 'Math.abs(Date.parse(a) / 1000 - seconds) <= 1;', to: '!(Math.abs(Date.parse(a) / 1000 - seconds) > 1);' },
  { id: 'A2', what: 'an old marker is taken as proof', file: 'src/core/hevy.ts', from: "return { ok: false, why: 'unproven', record: r };", to: 'return { ok: true, record: r };' },
  { id: 'A3', what: 'two unknown values are equal', file: 'src/core/netblock.ts', from: 'if (unknown) return unknown;', to: '' },
  { id: 'A3', what: 'long machine names are cut', file: 'src/core/marker.ts', from: 'if (name.length > MACHINE_MAX) throw', to: 'if (name.length > 12) return name.slice(0, 12); if (name.length > MACHINE_MAX) throw' },
  { id: 'M2', what: 'any id in the answer is good enough', file: 'src/worker/hevy.ts', from: "typeof id !== 'string' || !HEVY_ID.test(id)", to: "typeof id !== 'string'" },
  { id: 'M2', what: 'every 4xx is a refusal', file: 'src/worker/hevy.ts', from: 'write ? REFUSED.includes(res.status) : res.status >= 400', to: 'res.status >= 400' },
  { id: 'M3', what: 'repetitions can have decimals', file: 'src/core/marker.ts', from: "(unit === 'm' ? tenth(v, 0.1, 5000, name) : int(v, 1, 5000, name))", to: 'tenth(v, 0.1, 5000, name)' },
  { id: 'B1', what: 'pauses are rounded on their own', file: 'src/core/timer.ts', from: 'Math.round(((f.bounds.at(-1) ?? 0) + paused) / 1000) - prev', to: 'Math.round(paused / 1000)' },
  { id: 'B2', what: 'alternatives only look at the time', file: 'src/core/plan.ts', from: 'gear, pace).conflicts.length === 0;', to: "gear, pace).conflicts.every((c) => c.kind !== 'time');" },
  { id: 'B3', what: 'the limit counts characters', file: 'src/worker/app.ts', from: 'bytes += value.byteLength;', to: 'bytes = text.length;' },
  { id: 'B4', what: 'a limit is said to last five minutes', file: 'src/web/words.ts', from: 'within 24 hours', to: 'soon' },
  { id: 'B5', what: 'copies of a session count as sessions', file: 'src/core/netblock.ts', from: '.filter((h) => !seen.has(h.id) && seen.add(h.id));', to: ';' },
  { id: 'B6', what: 'a shared absence is a change', file: 'src/core/netblock.ts', from: 'return x || y ? stationMismatch(x, y) : null;', to: 'return stationMismatch(x, y);' },
  { id: 'M1', what: 'disconnecting leaves the data in the browser', file: 'src/web/check.ts', from: 'kept = leave(load(disk, owner), Date.now());', to: 'kept = load(disk, owner);', flows: 'M1' },
  { id: 'M1', what: 'the next account keeps the page of the previous one', file: 'src/web/check.ts', from: "  owner = account; kept = account ? load(disk, account) : nothing();", to: '  owner = account;', flows: 'M1' },
  { id: 'M4', what: 'the form is not recovered', file: 'src/web/check.ts', from: '  restoreForm(); drawReport(); drawSave();', to: '  drawReport(); drawSave();', flows: 'M4' },
  { id: 'M4', what: 'the recovered form comes already confirmed', file: 'src/web/check.ts', from: "field('did').checked = false; $<HTMLButtonElement>('save').disabled = true;", to: "field('did').checked = true; $<HTMLButtonElement>('save').disabled = false;", flows: 'M4' },
  { id: 'M5', what: 'the same sign-in passes step 6', file: 'src/web/check.ts', from: 'const renewed = !!proof && (me.since ?? 0) > proof.at;', to: 'const renewed = !!proof;', flows: 'M5' },
];

const root = resolve('.'), browser = process.argv.includes('--browser');
const copy = mkdtempSync(join(tmpdir(), 'no-sled-'));
for (const f of ['src', 'test', 'scripts', 'package.json', 'tsconfig.json', 'site.json']) cpSync(join(root, f), join(copy, f), { recursive: true });
symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'), 'junction');
const node = (args: string[], env: Record<string, string> = {}) => {
  try { execFileSync(process.execPath, args, { cwd: copy, env: { ...process.env, ...env }, stdio: 'pipe' }); return true; } catch { return false; }
};
const engine = () => node(['--import', 'tsx', '--test', ...['audit', 'hevy', 'loads', 'marker', 'netblock', 'plan', 'saving', 'server', 'timer', 'web'].map((t) => `test/${t}.test.ts`)]);
const page = (flows: string) => node(['scripts/build.mjs']) && node(['--import', 'tsx', 'scripts/browser-check.ts'], { ONLY: flows, WIDTHS: '390' });

const list = MUTANTS.filter((m) => browser || !m.flows);
let missed = 0;
try {
  if (!engine()) throw new Error('The tests fail without any deliberate bug. Fix that first.');
  for (const m of list) {
    const path = join(copy, m.file), good = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    if (good.split(m.from).length !== 2) throw new Error(`${m.id}: the line to change is not in ${m.file} exactly once`);
    writeFileSync(path, good.replace(m.from, () => m.to));
    const caught = m.flows ? !page(m.flows) : !engine();
    writeFileSync(path, good);
    if (!caught) missed++;
    console.log(`${caught ? 'caught' : 'MISSED'}  ${m.id}  ${m.what}`);
  }
  if (browser && !page('M1,M4,M5')) throw new Error('The browser flows fail without any deliberate bug.');
} finally { rmSync(copy, { recursive: true, force: true }); }
console.log(`\n${list.length - missed} of ${list.length} deliberate bugs were caught.`);
if (missed) process.exitCode = 1;
