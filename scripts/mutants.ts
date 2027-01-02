// Deliberate bugs. Each one undoes a correction of an external audit in a copy of the project and
// runs the tests, which have to fail by an assertion: a crash, a timeout or a test that did not run
// is not a bug caught. A bug that no test notices makes this script fail. `dies` names the test that
// has to notice it, and then no other one counts. Next to each bug is that test and what it said.
//   npm run test:mutants               engine and server, about a minute
//   npm run test:mutants -- --browser  also the ones that only a browser can see
//   ID=S4                              only the bugs with this id
//   JOBS=1                             how many run at once, each in its own copy
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

interface Mutant { id: string; what: string; file: string; from: string; to: string; flows?: string; dies?: string }
const MUTANTS: Mutant[] = [
  { id: 'A1', what: 'the register lets a pending save through', file: 'src/worker/ledger.ts', from: "if (row && row.state !== 'absent') return", to: "if (row && row.state === 'saved') return" },
  { id: 'A1', what: 'the same content under another id is not recognised', file: 'src/worker/ledger.ts', from: "?? (kind === 'workout' ? sql", to: "?? (Boolean(0) ? sql" },
  { id: 'A1', what: 'a lost answer counts as a refusal', file: 'src/worker/app.ts', from: "code === 'unknown_outcome' ? 'unknown' : 'refused'", to: "'refused'" },
  { id: 'A1', what: 'an incomplete search counts as complete', file: 'src/worker/app.ts', from: 'if (!complete) return', to: 'if (Boolean(0)) return' },
  { id: 'A1', what: 'a search made too early counts', file: 'src/worker/app.ts', from: 'if (scan.from < op.at + QUIET_MS) return', to: 'if (Boolean(0)) return' },
  { id: 'A1', what: 'a doubtful match is ignored', file: 'src/worker/app.ts', from: 'if (candidate) {', to: 'if (Boolean(0) && candidate) {' },
  { id: 'A1', what: 'only three pages are searched', file: 'src/worker/app.ts', from: 'scan.pages = x.pageCount;', to: 'scan.pages = Math.min(3, x.pageCount);' },
  { id: 'A1', what: 'an old negative search comes back to life', file: 'src/worker/ledger.ts', from: "sql.exec(`UPDATE op SET state = 'unknown', gen = ? WHERE kind = ? AND id = ?`, gen, kind, String(r.id));", to: '' },
  { id: 'A1', what: 'a search counts for an attempt that began after it', file: 'src/worker/ledger.ts', from: "AND gen = ? AND state = 'unknown'`, now, kind, id, c.gen);\n        else {", to: "AND (gen = ? OR 1) AND state = 'unknown'`, now, kind, id, c.gen);\n        else {" },
  { id: 'A1', what: 'an expired search keeps its attempt', file: 'src/worker/ledger.ts', from: "if (state === 'absent') gen = crypto.randomUUID();", to: '' },
  { id: 'A1', what: 'the page is told "not there" without asking the register', file: 'src/worker/app.ts', from: "if (now?.state === 'absent') return", to: 'if (Boolean(1)) return' },
  { id: 'A1', what: 'a deleted copy frees an attempt that is on its way', file: 'src/worker/ledger.ts', from: "AND gen = ? AND state = 'saved'`, kind, id, c.gen)", to: "AND (gen = ? OR 1)`, kind, id, c.gen)" },
  { id: 'A1', what: 'a count of zero skips the list', file: 'src/worker/app.ts', from: 'pages: 1, total, ids', to: 'pages: total === 0 ? 0 : 1, total, ids' },
  { id: 'A1', what: 'an answer without its list is an empty list', file: 'src/worker/hevy.ts', from: 'rows: unknown = r?.[key],', to: 'rows: unknown = r?.[key] ?? [],' },
  { id: 'A1', what: 'any page is the page that was asked for', file: 'src/worker/hevy.ts', from: 'r!.page !== page || ', to: '' },
  { id: 'A1', what: 'the same start of a code is the same routine', file: 'src/core/reconcile.ts', from: "if (nearCode(id, r.title)) return 'maybe';", to: "if (nearCode(id, r.title)) return 'same';" },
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
  { id: 'M1', what: 'disconnecting leaves the data in the browser', file: 'src/web/check.ts', from: 'kept = leave(onRecord(), Date.now(), at);', to: 'kept = onRecord();', flows: 'M1 disconnecting' },
  { id: 'M1', what: 'a read for one account is answered with the data of another', file: 'src/worker/app.ts', from: 'return shown !== null && !sameText(shown, account);', to: 'return Boolean(0);' },
  { id: 'M1', what: 'an answer is shown after its account has left', file: 'src/web/check.ts', from: 'if (mine !== visit) throw new Left();', to: '', flows: 'M1 a history answer that arrives after disconnecting' },
  { id: 'M1', what: 'the other tabs are not told', file: 'src/web/check.ts', from: 'tell({ left: owner, at });', to: '', flows: 'M1 storage blocked, Disconnect' },
  { id: 'M1', what: 'an old answer about who is connected is believed', file: 'src/web/check.ts', from: 'if (turn !== asked) return;', to: '', flows: 'M1 a page that is loading while' },
  { id: 'M1', what: 'news that arrives while the page is asking is ignored', file: 'src/web/check.ts', from: 'if (!same || answered !== asked) void connect();', to: 'if (!same) void connect();', flows: 'M1 a page that is loading when' },
  { id: 'M2', what: 'a failed check is told as a refused save', file: 'src/web/check.ts', from: 'answer = { text: unverified(code) };', to: "answer = { text: WORDS[code] ?? '' };", flows: 'M2 saved without' },
  { id: 'A3', what: 'the form cuts the machine name', file: 'src/web/check.html', from: '<input id="machine" ', to: '<input id="machine" maxlength="24" ', flows: 'A3 two' },
  { id: 'privacy', what: 'one confirmation is enough for every save', file: 'src/web/check.ts', from: 'const { private_seen_in_hevy: _, ...report } = k.report; return report;', to: 'return k.report;', flows: 'privacy has' },
  { id: 'count', what: 'the count is never compared with the list', file: 'src/web/check.ts', from: 'if (await recover(still)) await compareCount(still);', to: 'await recover(still);', flows: 'step 6' },
  { id: 'M1', what: 'the next account keeps the page of the previous one', file: 'src/web/check.ts', from: "  owner = account; kept = remembered ? stored : mine!;", to: '  owner = account;', flows: 'M1 an unresolved' },
  { id: 'M4', what: 'the form is not recovered', file: 'src/web/check.ts', from: '  restoreForm(); drawReport(); drawSave();', to: '  drawReport(); drawSave();', flows: 'M4' },
  { id: 'M4', what: 'the recovered form comes already confirmed', file: 'src/web/check.ts', from: "field('did').checked = false; $<HTMLButtonElement>('save').disabled = true;", to: "field('did').checked = true; $<HTMLButtonElement>('save').disabled = false;", flows: 'M4' },
  { id: 'M5', what: 'a new sign-in without Disconnect passes step 6', file: 'src/web/check.ts', from: 'const renewed = startedAgain(proof, me.since);', to: 'const renewed = !!proof && (me.since ?? 0) > proof.at;', flows: 'M5' },
  { id: 'M5', what: 'Disconnect counts without a new sign-in', file: 'src/web/keep.ts', from: ' && since > p.left;', to: ';' },
  { id: 'M5', what: 'the Disconnect of an earlier save counts', file: 'src/web/keep.ts', from: 'p.left >= p.at && ', to: '' },

  // The re-audit of commit f64eaa5.
  { id: 'A1.1', what: 'an old search that found it speaks for the retry', file: 'src/worker/ledger.ts', from: "AND gen = ? AND state IN ('sending', 'unknown')`", to: "AND (gen = ? OR 1) AND state <> 'saved'`", dies: 'A1.1 workout: an old check that had found a deleted one does not touch the retry (on_its_way)' },
  { id: 'A1.1', what: 'the page is told "saved" without asking the register', file: 'src/worker/app.ts', from: "return (now && known(o, now)) ?? pending('superseded');\n    };", to: "return json({ state: 'saved', ...saved(o, now?.state === 'saved' ? now : { ...op, hevyId }) });\n    };", dies: 'A1.1 an old check that had found a deleted one is not a success' },
  { id: 'A1.1', what: 'of two searches that disagree, the one that found nothing is believed', file: 'src/worker/ledger.ts', from: "AND gen = ? AND state = 'absent'`, crypto", to: "AND gen = ? AND 0`, crypto", dies: 'register: two searches of one attempt that disagree' },
  { id: 'A1.2', what: 'a title that is not there is another title', file: 'src/worker/hevy.ts', from: "title: typeof r.title === 'string', created_at", to: 'title: true, created_at', dies: 'A1.2 routine listed with a title that is a number' },
  { id: 'A1.2', what: 'a date that cannot be read rules a routine out', file: 'src/core/reconcile.ts', from: "Number.isNaN(created) || hides(r, 'exercises')", to: "hides(r, 'exercises')", dies: 'A1.2 routine listed with a date that cannot be read' },
  { id: 'A1.2', what: 'an incomplete exercise is another exercise', file: 'src/worker/hevy.ts', from: "typeof e.exercise_template_id === 'string' && Array.isArray(e.sets) && e.sets.every((s: unknown) => typeof s === 'object' && s !== null)", to: 'Boolean(e)', dies: 'A1.2 workout listed with an exercise without its id' },
  { id: 'A1.2', what: 'a description that is not there has no marker', file: 'src/core/reconcile.ts', from: "return hides(w, 'description') && (ours || hidden || !w.exercises.length) ? 'unclear' : null;", to: 'return null;', dies: 'A1.2 workout listed with two days later, without title nor description' },
  { id: 'A1.2', what: 'what cannot be told apart counts as something else', file: 'src/worker/app.ts', from: 'if (scan.unclear) return', to: 'if (Boolean(0)) return', dies: 'A1.2 routine listed with only its id' },
  { id: 'A1.2', what: 'a candidate that cannot be read can be accepted', file: 'src/worker/app.ts', from: "return e === 'same' || (e === 'maybe' && !isVague(x)) ?", to: 'return Boolean(1) ?', dies: 'A1.2 a possible match is accepted only if' },
  { id: 'A1.2', what: 'a search half done with other rules goes on', file: 'src/worker/app.ts', from: 'if (scan?.v !== 2) {', to: 'if (!scan) {', dies: 'a search in several requests remembers' },
  { id: 'A1.3', what: 'only the first code of a title is read', file: 'src/core/reconcile.ts', from: 'const codes = codesIn(r.title), titled', to: 'const codes = codesIn(r.title).slice(0, 1), titled', dies: 'A1.3 a routine whose title is now "No Sled Half #1 #k3f9abcd12" is recognised' },
  { id: 'A1.3', what: 'the id is recognised inside a longer code', file: 'src/core/reconcile.ts', from: "if (codes.includes(id)) return 'same';", to: "if (r.title.includes(id)) return 'same';", dies: 'A1.3 a routine whose title is now "No Sled Half #k3f9abcd129" is a doubt' },
  { id: 'A1.3', what: 'any other code is the code of another routine', file: 'src/core/reconcile.ts', from: 'codes.some((c) => ID_PATTERN.test(c))', to: 'codes.length', dies: 'A1.3 a routine whose title is now "No Sled Half #2027" is a doubt' },
  { id: 'A1.3', what: 'the first doubt is offered, not the closest one', file: 'src/worker/app.ts', from: 'scan.close ?? scan.maybe;', to: 'scan.maybe;', dies: 'A1.3 guard: of two routines of the same plan' },
  { id: 'A1.3', what: 'the fingerprint follows the title of today', file: 'src/core/hevy.ts', from: 'title: `No Sled ${TITLED[format]} #0000`', to: 'title: p.routine.title', dies: 'A1.3 routines saved by the version before' },
  { id: 'A1.3', what: 'the fingerprint of workouts changes', file: 'src/core/hevy.ts', from: 'title: `No Sled ${TITLED[format]} Simulation`', to: 'title: `No Sled ${TITLED[format]}`', dies: 'A1.3 guard: the fingerprint of a workout' },
  { id: 'A1.3', what: 'a check does not compare the fingerprint', file: 'src/worker/ledger.ts', from: 'if (row) return row.print === c.print ? row : null;', to: 'if (row) return row;', dies: 'A1.3 routines saved by the version before' },
  { id: 'M1', what: 'the data stays until this tab can ask for itself', file: 'src/web/check.ts', from: " else if (n.now !== owner) gone(n.now ? 'other_account' : 'reauth');", to: '', flows: 'M1 another account connected and this tab cannot ask:', dies: 'M1 another account connected and this tab cannot ask: a history answer' },
  { id: 'M1', what: 'a read that says that the connection has ended is one more error', file: 'src/web/check.ts', from: '!write && GONE.includes(body.error)', to: "!write && body.error === 'other_account'", flows: 'M1 a read answered', dies: 'M1 a read answered' },
  { id: 'M1', what: 'without storage, what was not stored goes with the connection', file: 'src/web/check.ts', from: 'if (owner && !remembered) aside.set', to: 'if (Boolean(0) && owner) aside.set', flows: 'M1 guard: storage blocked', dies: 'M1 guard: storage blocked' },
  { id: 'M1', what: 'without storage, Disconnect in another tab keeps everything', file: 'src/web/check.ts', from: 'if (!remembered) depart(n.at); show(null);', to: 'show(null);', flows: 'M1 storage blocked, Disconnect', dies: 'M1 storage blocked, Disconnect' },
  { id: 'M5', what: 'an old recovery writes its result', file: 'src/web/check.ts', from: 'if (!still()) return late();\n    const list', to: 'const list', flows: 'M5 a recovery that began', dies: 'M5 a recovery that began before a second save, made in this tab' },
  { id: 'M5', what: 'a recovery does not see what other tabs save', file: 'src/web/check.ts', from: 'turn === recovery && about === subject()', to: 'turn === recovery && !!about', flows: 'M5 a recovery that began', dies: 'M5 a recovery that began before a second save, made in another tab' },
  { id: 'M5', what: 'the last result stays until there is another one', file: 'src/web/check.ts', from: 'update((k) => ({ report: withoutStep6(k.report) }));', to: '', flows: 'M5 a recovery left half done', dies: 'M5 a recovery left half done' },
  { id: 'M5', what: 'a count that was compared before stays', file: 'src/web/check.ts', from: 'const { s6: _, recovered: __, workout_count: ___, ...rest } = report;', to: 'const { s6: _, recovered: __, ...rest } = report;', flows: 'M5 a count compared before a new save', dies: 'M5 a count compared before a new save' },
  { id: 'M5', what: 'an old comparison of the count writes its result', file: 'src/web/check.ts', from: 'if (!still()) return line.remove();', to: '', flows: 'M5 a comparison of the count', dies: 'M5 a comparison of the count' },
  { id: 'M5', what: 'a workout read back late speaks for the next save', file: 'src/web/check.ts', from: 'if (!isCurrent(op)) return;\n    const problems', to: 'const problems', flows: 'M5 a workout read back late', dies: 'M5 a workout read back late' },
  { id: 'M5', what: 'a check goes on after Stop checking', file: 'src/web/check.ts', from: "if (!isCurrent(op)) return;\n      if (r.why", to: 'if (r.why', flows: 'M5 a check that ends after', dies: 'M5 a check that ends after' },
  { id: 'M5', what: 'step 6 stays on screen after a save in another tab', file: 'src/web/check.ts', from: 'for (const id of LATER) if (said(before)[id] !== said(kept)[id]) paintFrom(id);', to: '', flows: 'M5 a save made in another tab', dies: 'M5 a save made in another tab' },
  { id: 'S4', what: 'a new save keeps the result of the one before', file: 'src/web/check.ts', from: 'report: withoutResult(withoutStep6(notSeenYet(k))), op: {', to: 'report: withoutStep6(notSeenYet(k)), op: {', flows: 'S4 after', dies: 'S4 after a good save' },
  { id: 'S4', what: 'while a save waits, what is stored about another one is told', file: 'src/web/check.ts', from: "unresolved(k) ? { ...withoutResult(k.report)", to: "Boolean(0) ? { ...withoutResult(k.report)", flows: 'S4 ', dies: 'S4 ' },
  { id: 'S4', what: 'step 4 is painted with what is stored, not with the save that waits', file: 'src/web/check.ts', from: "if (id === 's4' && unresolved(kept)) return paint(id, null, waiting(kept));", to: '', flows: 'S4 after', dies: 'S4 after a good save' },

  // Two blocks with the same start and the same work.
  { id: 'start', what: 'the same start and the same work are enough, whatever the marker says', file: 'src/core/reconcile.ts', from: "if (apart <= SECOND && work) return twin(sent, w);", to: "if (apart <= SECOND && work) return 'same';", dies: 'same start: a second block that never arrived' },
  { id: 'start', what: 'without a marker, another length is the same block', file: 'src/core/reconcile.ts', from: "<= SECOND ? 'same' : 'maybe';", to: "<= SECOND ? 'same' : 'same';", dies: 'same start: if the first one lost its marker' },
  { id: 'start', what: 'a cut marker of another id proves that it is another block', file: 'src/core/reconcile.ts', from: "if (markerIds(w.description).length) return 'maybe';", to: 'if (markerIds(w.description).length) return null;', dies: 'same start: the evidence, piece by piece' },
  { id: 'start', what: 'the same record under another id is another block', file: 'src/core/reconcile.ts', from: "JSON.stringify({ ...ours.record, id: '' }) ? 'same' : null;", to: "JSON.stringify({ ...ours.record, id: '' }) ? null : null;", dies: 'guard, same start: the same block is still recognised' },
  { id: 'start', what: 'in the page, the second block is found as the first', file: 'src/core/reconcile.ts', from: "if (apart <= SECOND && work) return twin(sent, w);", to: "if (apart <= SECOND && work) return 'same';", flows: 'same start', dies: 'same start: a second block with other times' },

  // The product. ID=product runs only these.
  { id: 'product', what: 'a station without an option counts as work', file: 'src/web/session.ts', from: 'if (!s.option || !s.target) { splits[i] = null; paused += took; return null; }', to: 'if (!s.option || !s.target) return null;', dies: 'product: a station without' },
  { id: 'product', what: 'a swap stays after its gear is gone', file: 'src/web/session.ts', from: 'return o?.station === Number(n) && canUse(o, gear); }', to: 'return o?.station === Number(n); }', dies: 'product: a swap goes' },
  { id: 'product', what: 'a save without an answer is dropped with the next session', file: 'src/web/session.ts', from: 'routine: waits(d.routine?.state) ? d.routine : null,', to: 'routine: null,', dies: 'product: the next session' },
  { id: 'product', what: 'the session of one account is given to another', file: 'src/web/session.ts', from: '...(d.owner ? fresh() : d), owner: account', to: '...d, owner: account', dies: 'kept: one that nobody owns' },
  { id: 'product', what: 'Disconnect leaves what Hevy already has', file: 'src/web/session.ts', from: "(unresolved(d) || d.workout?.state.s !== 'saved')", to: 'Boolean(1)', dies: 'kept: Disconnect removes' },
  { id: 'product', what: 'Disconnect removes a session that is not in Hevy', file: 'src/web/session.ts', from: "? { ...d, picks: {} } : fresh());", to: '? fresh() : fresh());', dies: 'kept: Disconnect removes' },
  { id: 'product', what: 'old sessions are never removed', file: 'src/web/session.ts', from: '< now - KEEP_MS)', to: '< 0)', dies: 'kept: damaged' },
  { id: 'product', what: 'a substitute passes for the station', file: 'src/web/views.ts', from: "(o.basis === 'race' ? o.changes : `In place", to: "(Boolean(1) ? o.changes : `In place", dies: 'words: no substitute' },
  { id: 'product', what: 'the comparison does not say that it was a substitute', file: 'src/web/views.ts', from: "o.basis === 'race' ? '' : `Done with", to: "Boolean(1) ? '' : `Done with", dies: 'words: a comparison names' },
  { id: 'product', what: 'a near name is chosen for the athlete', file: 'src/core/hevy.ts', from: ": { exact, suggestions, mustConfirm };", to: ": { exact: exact ?? suggestions[0] ?? null, suggestions, mustConfirm };", dies: 'real list: the same exercise' },
  { id: 'product', what: 'a routine hides that the exercise has another name', file: 'src/core/hevy.ts', from: "${otherName(s.option, t) ? ` [logged under ${t!.title}]` : ''}", to: '', dies: 'routine: another name' },
  { id: 'product', what: 'the workout is sent without the tick', file: 'src/web/race.ts', from: "if (ticked !== 'workout' || ", to: 'if (', flows: 'save: nothing without', dies: 'save: nothing without' },
  { id: 'product', what: 'a tick counts for content that changed after it', file: 'src/web/race.ts', from: "if ($('preview')) $('preview').innerHTML = previewBox();\n  untick();", to: "if ($('preview')) $('preview').innerHTML = previewBox();", flows: 'result: another machine', dies: 'result: another machine' },
  { id: 'product', what: 'a tap is drawn and not stored', file: 'src/web/race.ts', from: "const stored = write(disk, draft);", to: "const stored = draft.log && !draft.workout ? true : write(disk, draft);", flows: 'race: pause', dies: 'race: pause' },
  { id: 'product', what: 'a reload in the middle of a save forgets that it was sent', file: 'src/web/race.ts', from: "update(() => ({ workout: { ...r.ok!, state: reduceSave({ s: 'idle' }, { e: 'send', kind: 'workout', id: r.ok!.record.id, at: Date.now() }) } }));", to: "draft = { ...draft, workout: { ...r.ok!, state: reduceSave({ s: 'idle' }, { e: 'send', kind: 'workout', id: r.ok!.record.id, at: Date.now() }) } };", flows: 'save: a lost answer', dies: 'save: a lost answer' },
  { id: 'product', what: 'the screen lock is never released', file: 'src/web/race.ts', from: 'await l?.release().catch(() => {}); return;', to: 'return;', flows: 'race: the screen', dies: 'race: the screen' },
  { id: 'product', what: 'an edited workout is left out without a word', file: 'src/web/race.ts', from: 'markerIds(w.description).length) edited++', to: 'markerIds(w.description).length) edited += 0', flows: 'history: sessions', dies: 'history: sessions' },
  { id: 'product', what: 'what Hevy sent stays on the page after Disconnect', file: 'src/web/race.ts', from: "past = { s: 'no' }; ticked = null; }", to: 'ticked = null; }', flows: 'accounts:', dies: 'accounts:' },
  { id: 'alone', what: 'one session is said to have a cost', file: 'src/web/race.ts', from: "if (a.blocks.some((b) => b.status === 'valid')) return", to: "if (Boolean(1)) return", flows: 'alone: without', dies: 'alone: without' },
  { id: 'alone', what: 'the blocks go away while Hevy has nothing equal', file: 'src/web/race.ts', from: '${V.baseline(a, r.ok, known)}', to: "${known ? '' : V.baseline(a, r.ok, known)}", flows: 'alone: after', dies: 'alone: after' },
  { id: 'alone', what: 'the Roxzone leaves out the walk back', file: 'src/web/views.ts', from: ': walkIn + walkOut]', to: ': walkIn]', dies: 'baseline: every block' },
  { id: 'alone', what: 'without looking in Hevy, it says that nothing is there', file: 'src/web/views.ts', from: "${known ? 'Nothing equal", to: "${Boolean(1) ? 'Nothing equal", dies: 'baseline: one session' },
  { id: 'cost', what: 'the sum leaves out the transitions that changed', file: 'src/core/netblock.ts', from: "...(d.transition !== 0 ? [[d.transition, 'transitions']] : []), ", to: '', dies: 'cost: the sum' },
  { id: 'cost', what: 'a tape does not start at the line', file: 'src/web/parts.ts', from: 'a = Math.min(0, change), b = Math.max(0, change)', to: 'a = Math.min(0, change) + min, b = Math.max(0, change) + min', dies: 'cost: every tape' },
  { id: 'pace', what: 'the pace is ignored in the estimate', file: 'src/web/session.ts', from: 'paceSPerKm === undefined ? input : { ...input, paceSPerKm }', to: 'input', dies: 'words: the estimate' },
  { id: 'pace', what: 'a pace that cannot be is used', file: 'src/web/session.ts', from: 'Number(x) < 60 && s >= lo', to: 's >= lo', dies: 'pace: blank' },
  { id: 'pace', what: 'typing a pace does not recalculate', file: 'src/web/race.ts', from: "$('fit').innerHTML = V.fit(p); ", to: '', flows: 'pace:', dies: 'pace:' },
  { id: 'product', what: 'the home page hands the sign-in to nobody', file: 'src/web/home.ts', from: ".has('connect')) location", to: ".has('nothing')) location", flows: 'history: sessions', dies: 'history: sessions' },
];

const root = resolve('.'), browser = process.argv.includes('--browser');
const list = MUTANTS.filter((m) => (browser || !m.flows) && (!process.env.ID || m.id === process.env.ID));
const TESTS = ['audit', 'example', 'hevy', 'loads', 'marker', 'netblock', 'plan', 'product', 'reaudit', 'reaudit2', 'samestart', 'saving', 'server', 'timer', 'web'].map((t) => `test/${t}.test.ts`);
const copies: string[] = [];
function newCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'no-sled-'));
  copies.push(dir);
  for (const f of ['src', 'test', 'scripts', 'package.json', 'tsconfig.json', 'site.json']) cpSync(join(root, f), join(dir, f), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
  return dir;
}
interface Failure { test: string; why: string }
/** null if everything passed. Otherwise every test that failed, and the first line of its reason. */
const node = (cwd: string, args: string[], env: Record<string, string> = {}) => new Promise<Failure[] | null>((done) => {
  execFile(process.execPath, args, { cwd, env: { ...process.env, ...env }, maxBuffer: 1 << 26 }, (error, out, err) => {
    if (!error) return done(null);
    const text = out.replace(/\r\n/g, '\n'), from = Math.max(0, text.indexOf('✖ failing tests'));
    const all = [...text.slice(from).matchAll(/^(?:✖|FAIL +\d+) +(.+?)(?: \([\d.]+ms\))?\n +(.+)$/gm)].map((m) => ({ test: m[1]!, why: m[2]! }));
    done(all.length ? all : [{ test: 'no test ran', why: (err || out).trim().split('\n').at(-1)! }]);
  });
});
/** The failure that shows that this bug was noticed, and not that something else went wrong. */
const noticed = (m: Mutant, all: Failure[]) => all.find((f) => /^AssertionError\b/.test(f.why) && (!m.dies || f.test.startsWith(m.dies)));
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
    const before = (await engine(copy)) ?? (browser ? await page(copy, 'A3 two,M1,M2 saved without,M4,M5,S4,privacy has,same start,step 6,demo:,plan:,pace:,race:,alone:,result:,save:,routine:,catalogue:,history: ,accounts:') : null);
    if (before) throw new Error(`The tests fail without any deliberate bug. Fix that first: ${before[0]!.test}: ${before[0]!.why}`);
    for (let m = queue.shift(); m; m = queue.shift()) {
      const path = join(copy, m.file), good = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
      writeFileSync(path, good.replace(m.from, () => m!.to));
      const by = m.flows ? await page(copy, m.flows) : await engine(copy);
      writeFileSync(path, good);
      const f = by && noticed(m, by);
      if (!f) missed++;
      console.log(`${f ? 'caught' : 'MISSED'}  ${m.id}  ${m.what}  <- ${f ? `${f.test}: ${f.why}` : by ? `only ${by[0]!.test}: ${by[0]!.why}` : 'every test passed'}`);
    }
  }));
} finally { for (const c of copies) rmSync(c, { recursive: true, force: true }); }
console.log(`\n${list.length - missed} of ${list.length} deliberate bugs were caught.`);
if (missed) process.exitCode = 1;
