// Deliberate bugs. Each one undoes a correction of an external audit in a copy of the project and
// runs the tests, which have to fail. A bug that no test notices makes this script fail. Next to
// each one is the first test that failed, to see that it was caught for the right reason.
//   npm run test:mutants               engine and server, about a minute
//   npm run test:mutants -- --browser  also the ones that only a browser can see
//   JOBS=1                             how many run at once, each in its own copy
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

interface Mutant { id: string; what: string; file: string; from: string; to: string; flows?: string }
const MUTANTS: Mutant[] = [
  { id: 'A1', what: 'the register lets a pending save through', file: 'src/worker/ledger.ts', from: "if (row && row.state !== 'absent') return", to: "if (row && row.state === 'saved') return" },
  { id: 'A1', what: 'the same content under another id is not recognised', file: 'src/worker/ledger.ts', from: "?? (kind === 'workout' ? sql", to: "?? (Boolean(0) ? sql" },
  { id: 'A1', what: 'a lost answer counts as a refusal', file: 'src/worker/app.ts', from: "code === 'unknown_outcome' ? 'unknown' : 'refused'", to: "'refused'" },
  { id: 'A1', what: 'an incomplete search counts as complete', file: 'src/worker/app.ts', from: 'if (!complete) return', to: 'if (Boolean(0)) return' },
  { id: 'A1', what: 'a search made too early counts', file: 'src/worker/app.ts', from: 'if (scan.from < op.at + QUIET_MS) return', to: 'if (Boolean(0)) return' },
  { id: 'A1', what: 'a doubtful match is ignored', file: 'src/worker/app.ts', from: 'if (scan.maybe) {', to: 'if (Boolean(0) && scan.maybe) {' },
  { id: 'A1', what: 'only three pages are searched', file: 'src/worker/app.ts', from: 'scan.pages = x.pageCount;', to: 'scan.pages = Math.min(3, x.pageCount);' },
  { id: 'A1', what: 'an old negative search comes back to life', file: 'src/worker/ledger.ts', from: "sql.exec(`UPDATE op SET state = 'unknown', gen = ? WHERE kind = ? AND id = ?`, gen, kind, String(r.id));", to: '' },
  { id: 'A1', what: 'a search counts for an attempt that began after it', file: 'src/worker/ledger.ts', from: "AND gen = ? AND state = 'unknown'`, now, kind, id, c.gen);\n        // That", to: "AND (gen = ? OR 1) AND state = 'unknown'`, now, kind, id, c.gen);\n        // That" },
  { id: 'A1', what: 'an expired search keeps its attempt', file: 'src/worker/ledger.ts', from: "if (state === 'absent') gen = crypto.randomUUID();", to: '' },
  { id: 'A1', what: 'the page is told "not there" without asking the register', file: 'src/worker/app.ts', from: "if (now?.state === 'absent') return", to: 'if (Boolean(1)) return' },
  { id: 'A1', what: 'a deleted copy frees an attempt that is on its way', file: 'src/worker/ledger.ts', from: "AND gen = ? AND state = 'saved'`, kind, id, c.gen)", to: "AND (gen = ? OR 1)`, kind, id, c.gen)" },
  { id: 'A1', what: 'a count of zero skips the list', file: 'src/worker/app.ts', from: 'pages: 1, total, ids', to: 'pages: total === 0 ? 0 : 1, total, ids' },
  { id: 'A1', what: 'an answer without its list is an empty list', file: 'src/worker/hevy.ts', from: 'rows: unknown = r?.[key],', to: 'rows: unknown = r?.[key] ?? [],' },
  { id: 'A1', what: 'any page is the page that was asked for', file: 'src/worker/hevy.ts', from: 'r!.page !== page || ', to: '' },
  { id: 'A1', what: 'the same start of a code is the same routine', file: 'src/core/reconcile.ts', from: "if (code && id.startsWith(code)) return 'maybe';", to: "if (code && id.startsWith(code)) return 'same';" },
  { id: 'A1', what: 'an old save on record is said to be never sent', file: 'src/worker/ledger.ts', from: "if (row && row.print !== c.print) return { go: false, no: 'conflict' };", to: "if (c.old) return { go: false, no: 'too_old' };" },
  { id: 'A1', what: 'the register grows without end', file: 'src/worker/ledger.ts', from: '>= MAX_ROWS;', to: '>= Infinity;' },
  { id: 'A1', what: 'a search grows without end', file: 'src/worker/app.ts', from: 'if (scan.ids.length < MAX_SCAN)', to: 'if (Boolean(1))' },
  { id: 'A2', what: 'edited exercises are accepted', file: 'src/core/hevy.ts', from: 'nativeCheck(w.exercises) === m.native ?', to: 'Boolean(1) ?' },
  { id: 'A2', what: 'effort is left out of the check', file: 'src/core/hevy.ts', from: ", 'duration_seconds', 'rpe'] as const;", to: ", 'duration_seconds'] as const;" },
  { id: 'A2', what: 'an invalid date is close to everything', file: 'src/core/hevy.ts', from: 'Math.abs(a - b) <= 1;', to: '!(Math.abs(a - b) > 1);' },
  { id: 'A2', what: 'the length can change by two seconds', file: 'src/core/hevy.ts', from: "return moved.length || near(end - start, endS - startS) ? moved : ['duration'];", to: 'return moved;' },
  { id: 'A2', what: '4 g more are called identical', file: 'src/core/hevy.ts', from: 'setText(g.sets[j]!, 1000)', to: 'setText(g.sets[j]!)' },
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
  { id: 'M1', what: 'disconnecting leaves the data in the browser', file: 'src/web/check.ts', from: 'kept = leave(load(disk, owner), Date.now(), closed.account === owner ? closed.at ?? null : null);', to: 'kept = load(disk, owner);', flows: 'M1 disconnecting' },
  { id: 'M1', what: 'a read for one account is answered with the data of another', file: 'src/worker/app.ts', from: 'return shown !== null && !sameText(shown, account);', to: 'return Boolean(0);' },
  { id: 'M1', what: 'an answer is shown after its account has left', file: 'src/web/check.ts', from: 'if (mine !== visit) throw new Left();', to: '', flows: 'M1 a save that ends' },
  { id: 'M1', what: 'the other tabs are not told', file: 'src/web/check.ts', from: 'tell({ left: owner });', to: '', flows: 'M1 with browser storage' },
  { id: 'M1', what: 'an old answer about who is connected is believed', file: 'src/web/check.ts', from: 'if (turn !== asked) return;', to: '', flows: 'M1 a page that is loading while' },
  { id: 'M1', what: 'news that arrives while the page is asking is ignored', file: 'src/web/check.ts', from: 'if (!same || answered !== asked) void connect();', to: 'if (!same) void connect();', flows: 'M1 a page that is loading when' },
  { id: 'M2', what: 'a failed check is told as a refused save', file: 'src/web/check.ts', from: 'answer = { text: unverified(code) };', to: "answer = { text: WORDS[code] ?? '' };", flows: 'M2 saved without' },
  { id: 'A3', what: 'the form cuts the machine name', file: 'src/web/check.html', from: '<input id="machine" ', to: '<input id="machine" maxlength="24" ', flows: 'A3 two' },
  { id: 'privacy', what: 'one confirmation is enough for every save', file: 'src/web/check.ts', from: 'const { private_seen_in_hevy: _, ...report } = k.report; return report;', to: 'return k.report;', flows: 'privacy has' },
  { id: 'count', what: 'the count is never compared with the list', file: 'src/web/check.ts', from: 'if (await recover()) await compareCount();', to: 'await recover();', flows: 'step 6' },
  { id: 'M1', what: 'the next account keeps the page of the previous one', file: 'src/web/check.ts', from: "  owner = account; kept = account ? load(disk, account) : nothing();", to: '  owner = account;', flows: 'M1 an unresolved' },
  { id: 'M4', what: 'the form is not recovered', file: 'src/web/check.ts', from: '  restoreForm(); drawReport(); drawSave();', to: '  drawReport(); drawSave();', flows: 'M4' },
  { id: 'M4', what: 'the recovered form comes already confirmed', file: 'src/web/check.ts', from: "field('did').checked = false; $<HTMLButtonElement>('save').disabled = true;", to: "field('did').checked = true; $<HTMLButtonElement>('save').disabled = false;", flows: 'M4' },
  { id: 'M5', what: 'a new sign-in without Disconnect passes step 6', file: 'src/web/check.ts', from: 'const renewed = startedAgain(proof, me.since);', to: 'const renewed = !!proof && (me.since ?? 0) > proof.at;', flows: 'M5' },
  { id: 'M5', what: 'Disconnect counts without a new sign-in', file: 'src/web/keep.ts', from: ' && since > p.left;', to: ';' },
  { id: 'M5', what: 'the Disconnect of an earlier save counts', file: 'src/web/keep.ts', from: 'p.left >= p.at && ', to: '' },
];

const root = resolve('.'), browser = process.argv.includes('--browser');
const list = MUTANTS.filter((m) => browser || !m.flows);
const TESTS = ['audit', 'hevy', 'loads', 'marker', 'netblock', 'plan', 'reaudit', 'saving', 'server', 'timer', 'web'].map((t) => `test/${t}.test.ts`);
const copies: string[] = [];
function newCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'no-sled-'));
  copies.push(dir);
  for (const f of ['src', 'test', 'scripts', 'package.json', 'tsconfig.json', 'site.json']) cpSync(join(root, f), join(dir, f), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
  return dir;
}
/** null if everything passed. Otherwise, the first test that failed. */
const node = (cwd: string, args: string[], env: Record<string, string> = {}) => new Promise<string | null>((done) => {
  execFile(process.execPath, args, { cwd, env: { ...process.env, ...env }, maxBuffer: 1 << 26 }, (error, out, err) =>
    done(error ? /^(?:✖|not ok \d+ -|FAIL) +(?!failing tests)(.+?)(?: \([\d.]+ms\))?$/m.exec(out)?.[1] ?? `no test ran: ${(err || out).trim().split('\n').at(-1)}` : null));
});
const engine = (cwd: string) => node(cwd, ['--import', 'tsx', '--test', '--test-reporter=spec', ...TESTS]);
const page = async (cwd: string, flows: string) => (await node(cwd, ['scripts/build.mjs'])) ?? node(cwd, ['--import', 'tsx', 'scripts/browser-check.ts'], { ONLY: flows, WIDTHS: '390' });

const jobs = Number(process.env.JOBS) || Math.max(1, Math.min(4, Math.floor(availableParallelism() / 3)));
let missed = 0;
try {
  for (const m of list) if (readFileSync(join(root, m.file), 'utf8').replace(/\r\n/g, '\n').split(m.from).length !== 2) throw new Error(`${m.id}: the line to change is not in ${m.file} exactly once: ${m.what}`);
  const queue = [...list];
  await Promise.all(Array.from({ length: jobs }, async () => {
    const copy = newCopy();
    // Every copy has to pass before, with the others running too, or a failure would mean nothing.
    const before = (await engine(copy)) ?? (browser ? await page(copy, 'A3 two,M1,M2 saved without,M4,M5,privacy has,step 6') : null);
    if (before) throw new Error(`The tests fail without any deliberate bug. Fix that first: ${before}`);
    for (let m = queue.shift(); m; m = queue.shift()) {
      const path = join(copy, m.file), good = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
      writeFileSync(path, good.replace(m.from, () => m!.to));
      const by = m.flows ? await page(copy, m.flows) : await engine(copy);
      writeFileSync(path, good);
      if (!by || by.startsWith('no test ran')) missed++;
      console.log(`${by ? 'caught' : 'MISSED'}  ${m.id}  ${m.what}${by ? `  <- ${by}` : ''}`);
    }
  }));
} finally { for (const c of copies) rmSync(c, { recursive: true, force: true }); }
console.log(`\n${list.length - missed} of ${list.length} deliberate bugs were caught.`);
if (missed) process.exitCode = 1;
