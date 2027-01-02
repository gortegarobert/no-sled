// The first audit of the product (commit a42e215), finding by finding and with its own steps, and what
// the owner and the judge saw with the product in their hands. Simulated Hevy.
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { readWorkout } from '../src/core/hevy.ts';
import { clean } from './design-flows.ts';
import { button, disconnect as disconnectCheck, stored, type Flow, type World } from './flow.ts';
import { confirmed, earlier, planned, raced, run, see, signIn } from './race-flows.ts';

const draft = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('ns_race') ?? 'null'));
const text = async (p: Page, where = '#app') => (await p.locator(where).innerText()).replace(/\s+/g, ' ');
const endEarly = async (p: Page) => { await p.click('#pause'); await p.click('#end'); await p.click('#endYes'); await see(p, 'Your result', 'h1'); };
const short = async (w: World, times: number[]) => { await w.page.click('#start'); await run(w, times); await endEarly(w.page); };
const saves = async (w: World) => { await confirmed(w); await see(w.page, 'every value is the same'); };
const logout = async (p: Page) => { await p.click('#logout'); await see(p, 'Not connected', '#account'); };
const sent = (w: World) => w.site.mock.posts().filter((c) => c.path === '/v1/workouts').at(-1)!.body.workout;
/** Keeps back the list of workouts of the history, already prepared, until it is opened. */
function held(w: World) {
  let open = () => {}, reached = () => {};
  const wait = new Promise<void>((done) => { open = done; }), ready = new Promise<void>((done) => { reached = done; });
  w.site.mock.hold = (c) => { if (c.method === 'GET' && c.path === '/v1/workouts') { reached(); return wait; } };
  return { ready, open: () => { w.site.mock.hold = null; open(); } };
}
const listed = (p: Page) => p.waitForResponse((r) => new URL(r.url()).pathname === '/api/workouts');
/** To the plan of the routine, with the list of exercises read. */
const prepared2 = async (w: World, who: 'code-a' | 'code-b') => { await signIn(w, who, '#routine a'); await w.page.click('#prepare'); await see(w.page, 'This is what will be created'); };
const prepared = async (w: World) => { await signIn(w, 'code-a', '#routine a'); await w.page.click('#prepare'); await see(w.page, 'This is what will be created'); };

export const CORE: Flow[] = [
  { name: 'core A1 after deleting one without a connection, the next session is of whoever connects, and never of the account before', async run(w) {
    await planned(w); const p = w.page;
    await short(w, [150, 12, 100, 12, 150]); await signIn(w); await see(p, 'This is what will be saved'); await logout(p);
    await p.click('#drop'); await p.click('#dropYes'); await see(p, 'Plan your session', 'h1'); assert.equal((await draft(p)).owner, null, 'the new plan has the account of the deleted session');
    await short(w, [160, 14, 100, 15, 160]); const { id } = (await draft(p)).log;
    await signIn(w, 'code-b'); await see(p, 'Your result', 'h1'); await see(p, '5 of 31', '#totals'); assert.equal((await draft(p)).log.id, id);
    await logout(p); await signIn(w, 'code-a'); await see(p, 'Plan your session', 'h1'); assert.doesNotMatch(await text(p), /7:29/); assert.notEqual((await draft(p)).log?.id, id, 'A sees the session of B');
    await logout(p); await signIn(w, 'code-b', '#routine a'); await see(p, 'Your result', 'h1'); assert.equal((await draft(p)).log.id, id, 'B does not get it back');
  } },
  { name: 'core A1 guard: with two sessions that were not saved, each account gets back its own', async run(w) {
    await planned(w); const p = w.page;
    await short(w, [150, 12, 100]); await signIn(w); const a = (await draft(p)).log.id; await logout(p);
    await signIn(w, 'code-b'); await see(p, 'Plan your session', 'h1'); await short(w, [160, 14]); const b = (await draft(p)).log.id; await logout(p);
    await signIn(w, 'code-a'); await see(p, '3 of 31', '#totals'); assert.equal((await draft(p)).log.id, a); await logout(p);
    await signIn(w, 'code-b'); await see(p, '2 of 31', '#totals'); assert.equal((await draft(p)).log.id, b);
  } },
  { name: 'core A1 whoever signs in does not see the session of another account, not even while the server does not answer', async run(w) {
    await planned(w); const p = w.page; await short(w, [150, 12, 100]); await signIn(w); await logout(p); await see(p, '3 of 31', '#totals');
    await p.route('**/api/session', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"server"}' }));
    w.site.consent = 'code-b'; await p.click('#connect'); await see(p, 'could not check which Hevy account'); assert.doesNotMatch(await text(p), /of 31/);
    await p.unroute('**/api/session'); await p.click('#who'); await see(p, /Connected as demo_b/, '#account'); await see(p, 'Plan your session', 'h1');
  } },
  { name: 'core A2.1 Disconnect in /check also takes the saved session from /race', async run(w) {
    await raced(w); await signIn(w); await saves(w); const p = w.page;
    await p.goto(`${w.site.url}/check`); await p.locator('#logout').waitFor(); await disconnectCheck(p); await p.goto(`${w.site.url}/race`);
    await see(p, 'Not connected', '#account'); await see(p, 'Plan your session', 'h1'); assert.doesNotMatch(await stored(p), /"splits"|GYM-A|gym a|demo_a|MOCK-/);
  } },
  { name: 'core A2.2 Disconnect in another tab takes the data of Hevy, also if this tab cannot ask', async run(w) {
    earlier(w); await w.page.goto(`${w.site.url}/race#history`); await signIn(w, 'code-a', '.actionbar a'); const p = w.page; await see(p, 'Nothing equal before it');
    const q = await w.ctx.newPage(); await q.goto(`${w.site.url}/check`); await q.locator('#logout').waitFor();
    await w.ctx.route('**/api/session', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"server"}' }));
    await q.click('#logout'); await see(p, 'Not connected', '#account'); await see(p, 'Connect to see them'); assert.doesNotMatch(await p.locator('body').innerText(), /demo_a|Nothing equal|Active/);
  } },
  { name: 'core A2.2 a saved result goes from the other tab too, and so it does when another account comes', async run(w) {
    await raced(w); await signIn(w); await saves(w); const p = w.page, q = await w.ctx.newPage(); await q.goto(`${w.site.url}/check`); await q.locator('#logout').waitFor();
    await p.route('**/api/session', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"server"}' }));
    await disconnectCheck(q); await see(p, 'Plan your session', 'h1'); assert.doesNotMatch(await text(p), /40:38/);
  } },
  { name: 'core A2.2 another account signs in on another tab, and this one cannot ask who it is', async run(w) {
    earlier(w); await raced(w); await signIn(w); await see(w.page, 'Your biggest loss', '#cost'); const p = w.page, q = await w.ctx.newPage();
    await p.route('**/api/session', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"server"}' }));
    w.site.consent = 'code-b'; await q.goto(`${w.site.url}/auth/start?to=/check`); await q.goto(`${w.site.url}/check`); await see(q, /Connected as demo_b/);
    await see(p, 'Plan your session', 'h1'); assert.doesNotMatch(await p.locator('body').innerText(), /demo_a|40:38/);
  } },
  { name: 'core A2.3 with the workout saved and a routine without an answer, only the routine waits, unseen, for its account', async run(w) {
    await planned(w); const p = w.page; w.site.mock.hasOwn(); await prepared(w); await p.check('#tick-routine'); w.site.mock.fault = 'drop_after'; await p.click('#saveRoutine'); await see(p, 'Your routine may already be there'); w.site.mock.fault = null;
    await short(w, [150, 12, 100, 12, 150]); await saves(w); await logout(p);
    await see(p, 'Plan your session', 'h1'); await see(p, 'A routine was not verified', '#notice'); assert.doesNotMatch(await p.locator('body').innerText(), /7:04|not in Hevy yet|may already be there/);
    await signIn(w, 'code-b', '#routine a'); assert.equal(await p.locator('#check-routine').count(), 0, 'the routine of another account'); await logout(p);
    await signIn(w, 'code-a', '#routine a'); await p.click('#check-routine'); await see(p, 'The new routine is in Hevy'); assert.equal(w.site.mock.routines.length, 1);
  } },
  { name: 'core A2 guard: a session that is not saved stays after Disconnect, and the message says so', async run(w) {
    await planned(w); const p = w.page; await short(w, [150, 12, 100]); await signIn(w); await logout(p); await see(p, 'not in Hevy yet, so it stays on this device', '#notice'); await see(p, '3 of 31', '#totals');
    await signIn(w); w.site.mock.fault = 'drop_after'; await confirmed(w); await see(p, 'did not get a clear answer'); w.site.mock.fault = null;
    await logout(p); await see(p, 'may already be in Hevy', '#notice'); await signIn(w, 'code-a', '#saving a'); await p.click('#check-workout'); await see(p, 'every value is the same'); assert.equal(w.site.mock.posts().length, 1);
  } },
  { name: 'core A3 work by time is the time it took, and two different amounts are not compared', async run(w) {
    await planned(w); const p = w.page; await p.uncheck('#gear-skierg'); await see(p, '2:30 of work', '#thePlan');
    await short(w, [150, 12, 60, 12, 150]); await signIn(w); await see(p, 'RowErg in place of SkiErg: 1:00 in 1:00', '#preview'); assert.equal(await p.inputValue('#rw1-value'), '60');
    await p.locator('#w-1 summary').click(); await p.fill('#rw1-value', '150'); await see(p, 'Station 1, seconds of work: 60 at most', '#preview'); await p.fill('#rw1-value', '60');
    await saves(w); let r = readWorkout({ id: 'x', ...sent(w) }); assert.ok(r.ok); assert.equal(r.record.stations[0]!.value, 60); assert.equal(sent(w).exercises[1].sets[0].duration_seconds, 60);
    await w.ctx.clock.fastForward(60_000); await p.click('#again'); await short(w, [150, 12, 90, 12, 150]); await see(p, 'another amount of work here last time', '#cost');
    assert.doesNotMatch(await text(p, '#cost'), /slower|faster|biggest loss|rounds of block/i); await saves(w);
    r = readWorkout({ id: 'x', ...sent(w) }); assert.ok(r.ok); assert.equal(r.record.stations[0]!.value, 90); assert.doesNotMatch(sent(w).description, /2:30/);
  } },
  { name: 'core A4 two taps on Resume resume once, and no station is done in zero seconds', async run(w) {
    await planned(w); const p = w.page; await p.click('#start'); await run(w, [150, 12]); await see(p, 'SkiErg', 'h1');
    await w.ctx.clock.runFor(240); await p.click('#pause'); await w.ctx.clock.fastForward(15_000); await see(p, 'Resume', '#next');
    const b = (await p.locator('#next').boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2;
    await p.touchscreen.tap(x, y); await w.ctx.clock.runFor(120); await p.touchscreen.tap(x, y);
    await see(p, 'SkiErg', 'h1'); assert.deepEqual((await draft(p)).log.ev.map((e: any) => e.k), ['start', 'next', 'next', 'pause', 'resume']);
    await endEarly(p); await signIn(w); await confirmed(w); await see(p, 'every value is the same');
    assert.deepEqual(sent(w).exercises.map((e: any) => e.exercise_template_id), ['MOCK-RUN']); assert.ok(!sent(w).exercises.some((e: any) => e.sets[0].duration_seconds === 0));
  } },
  { name: 'core A4 two taps on Undo take back one, and a time cannot be corrected to zero', async run(w) {
    await planned(w); const p = w.page; await p.click('#start'); await run(w, [150, 12, 100, 12, 150]);
    const b = (await p.locator('#undo').boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2;
    await p.touchscreen.tap(x, y); await w.ctx.clock.runFor(120); await p.touchscreen.tap(x, y); await see(p, 'Run 2', 'h1');
    await w.ctx.clock.runFor(900); await p.click('#undo'); await see(p, 'Roxzone out', 'h1');
    await w.ctx.clock.fastForward(5000); await endEarly(p); await p.fill('#splitMin', '0'); await p.fill('#splitSec', '0'); await button(p, 'Correct this time').click(); await see(p, 'One second at least', '#splitWhy'); assert.deepEqual((await draft(p)).edits, {});
  } },
  { name: 'core A5 a session that ends early keeps the time that passed and the moment it ended', async run(w) {
    await planned(w); const p = w.page; await p.click('#start'); await run(w, [150, 12]); await w.ctx.clock.fastForward(60_000); await see(p, '3:42', '#allClock');
    await p.click('#pause'); await w.ctx.clock.fastForward(10_000); await p.click('#end'); await p.click('#endYes');
    await see(p, /Elapsed, with pauses\s*3:52/, '#totals'); await see(p, '2 of 31', '#totals'); await see(p, /Active\s*2:42/, '#totals'); const end = (await draft(p)).log.ev.at(-1).t;
    await signIn(w); await saves(w); const x = sent(w); assert.equal(Date.parse(x.end_time) - Date.parse(x.start_time), 232_000); assert.ok(Math.abs(Date.parse(x.end_time) - end) <= 1000, 'the end is not when it ended');
    assert.equal(x.exercises.length, 1, 'work that was not completed');
  } },
  { name: 'core A6 a load that was cleared does not come back, and every load is in sight before creating', async run(w) {
    await planned(w); const p = w.page; await p.locator('#d-8 summary').click(); assert.equal(await p.inputValue('#wbl-load'), '6'); await p.fill('#wbl-load', ''); await p.selectOption('#swap-2', 'gsq'); await p.fill('#gsq-load', '20');
    await signIn(w, 'code-a', '#routine a'); await p.click('#prepare'); await p.locator('#pick-gsq').waitFor({ state: 'attached' }); if (!await p.locator('#pick-gsq').isVisible()) await p.locator('#picks summary').click(); await p.selectOption('#pick-gsq', 'MOCK-WB'); await see(p, /Wall Balls, station 8\s*50 reps, no load set/, '#routine'); await see(p, /Goblet Squat, station 2\s*30 reps at 20 kg/, '#routine');
    await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'all 16 exercises are there, in order');
    const e = w.site.mock.routines[0].exercises; assert.deepEqual([e[3].sets[0].weight_kg, e[15].sets[0].weight_kg, e[15].sets[0].reps], [20, null, 50]);
  } },
  ...[120, 25].map((ms): Flow => ({ name: `core A7 the history arrives while a finger is on Check in Hevy, released ${ms} ms later, and one tap is enough`, async run(w) {
    await raced(w); await signIn(w); const p = w.page; await see(p, 'Nothing equal before it', '#cost');
    w.site.mock.fault = 'drop_after'; await confirmed(w); await see(p, 'did not get a clear answer'); w.site.mock.fault = null;
    const list = held(w); let checks = 0; p.on('request', (r) => { if (new URL(r.url()).pathname === '/api/workouts/check') checks++; });
    await p.reload(); await p.locator('#check-workout').waitFor(); await list.ready; const b = (await p.locator('#check-workout').boundingBox())!, arrives = listed(p);
    await p.locator('#check-workout').scrollIntoViewIfNeeded(); const at = (await p.locator('#check-workout').boundingBox()) ?? b;
    await p.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await p.mouse.down(); list.open(); await arrives; await p.waitForTimeout(ms); await p.mouse.up();
    await see(p, 'every value is the same'); assert.deepEqual([checks, w.site.mock.posts().length, w.site.mock.workouts.length], [1, 1, 1]); await see(p, 'Nothing equal before it', '#cost');
  } })),
  { name: 'core A7 the history arrives after the tick, and the tick and what was being typed are still there', async run(w) {
    await raced(w); const list = held(w); await signIn(w); const p = w.page; await see(p, 'This is what will be saved'); await list.ready;
    await p.check('#tick-workout'); await p.fill('#splitMin', '9'); const arrives = listed(p); list.open(); await arrives; await see(p, 'Nothing equal before it', '#cost');
    assert.deepEqual([await p.isChecked('#tick-workout'), await p.isDisabled('#saveWorkout'), await p.inputValue('#splitMin')], [true, false, '9']); await p.click('#saveWorkout'); await see(p, 'every value is the same');
  } },
  { name: 'core A7 a history that was read before the save does not hide it', async run(w) {
    await raced(w); const list = held(w); await signIn(w); const p = w.page; await list.ready; await saves(w);
    const arrives = listed(p); list.open(); await arrives; await see(p, 'Nothing equal before it', '#cost'); await p.click('#toHistory'); await see(p, 'History', 'h1'); await see(p, '31 of 31'); assert.equal(await p.locator('#app h2').count(), 1);
    // Read again is a question to Hevy, so what was deleted there does not stay.
    w.site.mock.workouts = []; await p.click('#reread'); await see(p, 'no Roxcost sessions in this account yet');
  } },

  { name: 'core routine: eight stations between eight runs, nothing repeated, a title that can be read, and read back', async run(w) {
    await planned(w); const p = w.page; await p.check('#format-F'); await p.selectOption('#swap-2', 'gsq'); await signIn(w, 'code-a', '#routine a'); await p.click('#prepare'); await p.locator('#pick-gsq').waitFor(); await p.selectOption('#pick-gsq', 'MOCK-WB');
    await see(p, '16 exercises, in this order', '#routine'); await clean(p, 'the routine before it is created'); await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'all 16 exercises are there, in order');
    const r = w.site.mock.routines[0]; assert.equal(r.title, 'No Sled Full · Men Open'); assert.deepEqual(r.exercises.map((e: any) => e.exercise_template_id === 'MOCK-RUN'), Array.from({ length: 16 }, (_, i) => i % 2 === 0));
    assert.match(r.notes, /2\. Run 1,000 m in about 5:30, then Goblet Squat, 60 reps.*in place of Sled Push.*logged under "Wall Ball"/); assert.doesNotMatch(r.notes, /INCOMPLETE/);
  } },
  { name: 'core routine: a station without its exercise is said before saving, and it can be chosen or left out knowing it', async run(w) {
    await planned(w); const p = w.page; await prepared(w); await p.locator('#picks summary').click(); await p.selectOption('#pick-tsp', '');
    await see(p, 'Not in the routine yet: station 2, Treadmill Sled Push', '#routine'); assert.equal(await p.locator('#picks #pick-tsp').count(), 0, 'the choice is in a closed list'); await see(p, 'Create it without station 2, Treadmill Sled Push', '#routine'); await see(p, 'Save incomplete routine', '#saveRoutine'); await clean(p, 'a routine with a station missing');
    await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'incomplete, as you chose. It does not have station 2, Treadmill Sled Push'); await see(p, 'all 15 exercises are there');
    const r = w.site.mock.routines[0]; assert.match(r.title, /· incomplete$/); assert.match(r.notes, /INCOMPLETE.*2\. Treadmill Sled Push/); assert.match(r.exercises[2].pinned_notes[0].content, /Then station 2: Treadmill Sled Push, 25 m/);
    await p.click('#closeRoutine'); await p.click('#prepare'); await p.selectOption('#pick-tsp', 'MOCK-SLED'); await see(p, '16 exercises, in this order', '#routine'); assert.doesNotMatch(await text(p, '#routine'), /Not in the routine yet|incomplete/i); await see(p, 'Save new routine', '#saveRoutine');
  } },
  { name: 'core own: every block is read in its own exercise, and the two that Hevy lacks are added once', async run(w) {
    await planned(w); const p = w.page; await p.check('#format-F'); await prepared(w);
    await see(p, 'First, 2 exercises are added to your own list in Hevy: “Treadmill Sled Push”, “Burpee Broad Jumps (metres)”', '#routine'); await see(p, /Run 1\s*1,000 m in about 5:30/, '#routine'); await see(p, /SkiErg, station 1\s*1,000 m in about 5:00/, '#routine'); await see(p, /Burpee Broad Jumps, station 4\s*80 m\s*Run 5/, '#routine'); await clean(p, 'a routine with exercises to add');
    assert.equal(w.site.mock.added().length, 0, 'added before it was confirmed'); await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'all 16 exercises are there, in order');
    const e = w.site.mock.routines[0].exercises, set = (i: number) => { const s = e[i].sets[0]; return [s.distance_meters, s.duration_seconds, s.reps]; };
    assert.deepEqual([set(0), set(1), set(3), set(7), set(9)], [[1000, 330, null], [1000, 300, null], [50, null, null], [80, null, null], [1000, 300, null]]); assert.deepEqual([e[3].exercise_template_id, e[7].exercise_template_id], ['own-1', 'own-2']); assert.match(e[7].pinned_notes[0].content, /Burpee Broad Jumps, 80 m/);
    for (const reload of [false, true]) { if (reload) await p.reload(); await p.click('#closeRoutine'); await p.click('#prepare'); await see(p, 'This is what will be created'); assert.doesNotMatch(await text(p, '#routine'), /are added to your own list/); await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'all 16 exercises are there, in order'); }
    assert.deepEqual([w.site.mock.own.length, w.site.mock.added().length, w.site.mock.routines.length], [2, 2, 3]);
  } },
  ...([['permission', 'You can add them yourself'], ['limit', 'Free accounts can have 7']] as const).map(([why, words]): Flow => ({ name: `core own: if Hevy refuses to add one (${why}), nothing is created, it says why, and the routine can go without it`, async run(w) {
    await planned(w); const p = w.page, m = w.site.mock; if (why === 'permission') m.canAddExercises = false; else m.exerciseLimit = 0;
    await prepared(w); await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, words, '#routine'); await see(p, 'The routine was not created', '#routine'); assert.deepEqual([m.routines.length, m.own.length, m.added().length], [0, 0, 1]);
    assert.equal(await p.isChecked('#tick-routine'), false, 'the tick was for another content'); await see(p, 'Not in the routine yet: station 2, Treadmill Sled Push; station 4, Burpee Broad Jumps', '#routine'); assert.equal(await p.locator('#pick-bbj option', { hasText: 'Burpee' }).count(), 0, 'one in kilometres is offered'); await clean(p, 'an exercise that was refused');
    await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'incomplete, as you chose'); assert.deepEqual([m.routines[0].exercises.length, m.added().length], [14, 1]);
  } })),
  { name: 'core own: without the permission it says what to add by hand, and once added it is found', async run(w) {
    w.site.withoutPermission(); await planned(w); const p = w.page, m = w.site.mock; await prepared(w);
    await see(p, /Treadmill Sled Push\s*Weight & Distance\s*Burpee Broad Jumps \(metres\)\s*Weight & Distance/, '#byHand'); assert.doesNotMatch(await text(p, '#routine'), /are added to your own list/); await see(p, 'Save incomplete routine', '#saveRoutine'); await clean(p, 'exercises to add by hand');
    m.hasOwn(); await p.click('#rereadExercises'); await see(p, '16 exercises, in this order', '#routine'); assert.equal(await p.locator('#byHand').count(), 0);
    await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'all 16 exercises are there, in order'); assert.deepEqual([m.added().length, m.routines[0].exercises[7].exercise_template_id, m.routines[0].exercises[7].sets[0].distance_meters], [0, 'own-2', 40]);
  } },
  { name: 'core own: an answer that is lost does not add it twice', async run(w) {
    await planned(w); const p = w.page, m = w.site.mock; await prepared(w); await p.check('#tick-routine'); m.listsOwn = false; m.fault = 'drop_after'; await p.click('#saveRoutine'); await see(p, 'one that is there is not added again', '#routine'); m.fault = null; m.listsOwn = true; assert.deepEqual([m.own.length, m.routines.length], [1, 0]);
    await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'all 16 exercises are there, in order'); assert.deepEqual(m.own.map((x: any) => x.title), ['Treadmill Sled Push', 'Burpee Broad Jumps (metres)']);
  } },
  { name: 'core own: if Hevy fails, its answer can be read, and the same notice does not come twice', async run(w) {
    await planned(w); const p = w.page, m = w.site.mock; await prepared(w); m.createFails = 500;
    await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'We cannot tell yet if the exercise was added', '#routine'); await p.locator('#tick-routine').waitFor(); await see(p, 'create: 500, application/json', '#hevySaid'); await see(p, /page: version (?:[0-9a-f]{7}|local)[\s\S]*server: version not built[\s\S]*check that failed: creating it/, '#hevySaid'); await see(p, /^Version (?:[0-9a-f]{7}|local)$/, '#version'); assert.doesNotMatch(await text(p, '#hevySaid'), /ana@|123456/); await clean(p, 'what Hevy answered');
    await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'It did not work the second time either', '#routine'); assert.doesNotMatch(await text(p, '#routine'), /We cannot tell yet/); await see(p, 'Treadmill Sled Push', '#byHand'); await see(p, 'Save incomplete routine', '#saveRoutine'); assert.equal(m.routines.length, 0);
    await p.reload(); await p.click('#prepare'); await p.locator('#byHand').waitFor(); assert.equal(await p.locator('#hevySaid').count(), 0); m.createFails = null; m.hasOwn(); await p.click('#rereadExercises'); await see(p, '16 exercises, in this order', '#routine'); await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'all 16 exercises are there, in order');
  } },
  { name: 'core own: Hevy is late to list a new exercise, and the routine is saved at the first try', async run(w) {
    await planned(w); const p = w.page, m = w.site.mock; await p.check('#format-F'); await p.check('#gear-dumbbells'); await p.locator('#d-7 summary').click(); await p.selectOption('#swap-7', 'kwl'); await p.fill('#kwl-load', '20'); await prepared(w); m.listsLate = 3; m.createdAs = 'empty';
    await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'all 16 exercises are there, in order'); assert.equal(await p.locator('#hevySaid').count(), 0, 'technical words after a success');
    const e = m.routines[0].exercises; assert.deepEqual([m.routines.length, e.length, e[13].sets[0].distance_meters, e[13].sets[0].weight_kg], [1, 16, 100, 20]); assert.deepEqual(m.added().map((x: any) => x.title).sort(), ['Burpee Broad Jumps (metres)', 'Kettlebell Walking Lunges', 'Treadmill Sled Push']);
  } },
  { name: 'core own: if the server of Roxcost does not answer, that is what the page says', async run(w) {
    await planned(w); const p = w.page; await prepared(w); await w.ctx.route('**/api/exercises', (r) => r.fulfill({ status: 500, contentType: 'text/html', body: 'x' })); await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, /nothing arrived from Hevy\. Roxcost says: unknown_outcome/, '#hevySaid'); assert.equal(w.site.mock.posts().length, 0);
  } },
  { name: 'core choices: a session that does not know the gear says so before saving, exercise by exercise', async run(w) {
    // The real case of 2 January 2027: the plan had a sled treadmill, a sandbag and 45 kg, and was saved from a session without them.
    const p = w.page, m = w.site.mock; m.catalogue = [...m.catalogue, { id: 'MOCK-GOB', title: 'Goblet Squat', type: 'weight_reps' }, { id: 'MOCK-DWL', title: 'Walking Lunge (Dumbbell)', type: 'short_distance_weight' }];
    await p.goto(`${w.site.url}/race`); await p.selectOption('#division', 'MO'); await p.check('#format-F'); await prepared(w);
    await see(p, /This browser does not know your gear, so this plan is for a usual gym: SkiErg/, '#routine');
    await see(p, /Goblet Squat, station 2\s*In place of Sled Push\. Roxcost chose it, from the gear of this plan\. No load set\./, '#toCheck'); await see(p, /Seated Cable Row, station 3\s*In place of Sled Pull\..*No load set\./, '#toCheck'); await see(p, /Dumbbell Walking Lunges, station 7\s*In place of Sandbag Lunges\..*No load set\./, '#toCheck'); assert.equal(await p.locator('#toCheck li').count(), 3);
    await see(p, /in my Hevy account, for a usual gym\. I have read what to check before saving/, '#routine'); await clean(p, 'what to check before saving');
    await p.check('#tick-routine'); await p.click('#toCheck [data-code="cbr"]'); assert.equal(await p.evaluate(() => document.activeElement!.id), 'cbr-load'); await p.fill('#cbr-load', '45');
    await see(p, '60 reps at 45 kg', '#routine'); assert.equal(await p.isChecked('#tick-routine'), false, 'the tick was for another content'); await see(p, /Seated Cable Row, station 3\s*In place of Sled Pull\. Roxcost chose it, from the gear of this plan\.\s*Dumbbell/, '#toCheck');
    await p.fill('#pace-min', '5'); await p.fill('#pace-sec', '00'); await see(p, /Run 1\s*1,000 m in about 5:00/, '#routine'); await p.fill('#pace-min', ''); await p.fill('#pace-sec', ''); await p.fill('#cbr-load', 'x'); await see(p, 'load in kg: a number from', '#routine'); await p.fill('#cbr-load', '45');
    await p.check('#gear-sledTreadmill'); await p.check('#gear-sandbag'); assert.doesNotMatch(await text(p, '#routine'), /usual gym|Goblet|Dumbbell Walking/); await see(p, /Treadmill Sled Push, station 2\s*50 m/, '#routine'); await see(p, /Sandbag Lunges, station 7\s*100 m at 20 kg/, '#routine');
    await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'all 16 exercises are there, in order, with the same distance, time, reps and load in each one');
    const set = (i: number) => { const s = m.routines[0].exercises[i].sets[0]; return [s.distance_meters, s.duration_seconds, s.reps, s.weight_kg]; }; assert.deepEqual([set(0), set(1), set(3), set(5), set(13)], [[1000, 330, null, null], [1000, 300, null, null], [50, null, null, null], [null, null, 60, 45], [100, null, null, 20]]);
  } },
  { name: 'core choices: the usual gear can be confirmed as it is', async run(w) {
    const p = w.page; await p.goto(`${w.site.url}/race`); await prepared(w); await p.click('#gearIsMine'); assert.doesNotMatch(await text(p, '#routine'), /usual gym/); await p.reload(); await p.click('#prepare'); await see(p, 'Check before you save'); assert.doesNotMatch(await text(p, '#routine'), /usual gym/);
  } },
  { name: 'core choices: gear, exercises and loads come back with the account after Disconnect, and no other account sees them', async run(w) {
    await planned(w); const p = w.page; await p.check('#format-F'); await p.locator('#d-4 summary').click(); await p.selectOption('#swap-4', 'brp'); await prepared(w); const before = await text(p, '#routine'); assert.match(before, /60 reps at 45 kg/); assert.match(before, /Burpees on the Spot, station 4 In place of Burpee Broad Jumps\. You chose it\./);
    await logout(p); assert.equal(await p.isChecked('#gear-sledTreadmill'), false, 'in sight after Disconnect'); await prepared2(w, 'code-b'); await see(p, 'This browser does not know your gear', '#routine'); assert.doesNotMatch(await text(p, '#routine'), /45 kg|Sandbag Lunges, station|Treadmill Sled/); await logout(p);
    await prepared(w); assert.equal(await text(p, '#routine'), before);
  } },
  { name: 'core routine: a station with nothing to do for this gear is said too', async run(w) {
    await planned(w); const p = w.page; for (const g of ['kettlebells', 'cable']) await p.uncheck(`#gear-${g}`); await prepared(w); await see(p, /Not in the routine: station 3, Sled Pull/, '#routine'); await see(p, /Create it without .*station 3, Sled Pull/, '#routine');
  } },
  { name: 'core routine: what Hevy did not keep is named, and the routine is not said to be complete', async run(w) {
    await planned(w); const p = w.page; await prepared(w); await p.locator('#picks summary').click(); await p.selectOption('#pick-tsp', 'MOCK-SLED'); await p.check('#tick-routine');
    const lost = ['MOCK-SKI', 'own-1', 'MOCK-ROW'];
    w.site.mock.read = (c, x) => (/^\/v1\/routines\/./.test(c.path) ? { routine: { ...x.routine, exercises: x.routine.exercises.filter((e: any) => !lost.includes(e.exercise_template_id)) } } : undefined);
    await p.click('#saveRoutine'); await see(p, 'Hevy did not keep SkiErg, station 1; Burpee Broad Jumps, station 4; RowErg, station 5.'); assert.doesNotMatch(await text(p, '#routine'), /are there, in order/);
    w.site.mock.read = (c) => (/^\/v1\/routines\/./.test(c.path) ? 'x' : undefined); await p.reload(); await see(p, 'has not been read back yet'); await p.click('#readBackRoutine'); await see(p, 'could not be read back'); w.site.mock.read = null; await p.click('#readBackRoutine'); await see(p, 'all 16 exercises are there, in order');
  } },
  { name: 'core judge: the comparison adds up in sight, and says what was lost next to what was gained', async run(w) {
    await raced(w); const p = w.page; await button(p, 'See it compared').click(); const t = await text(p, '#example');
    assert.match(t, /Whole session: 11s faster, in active time\. You improved overall, but the sled push cost you 7 seconds in its block\./); assert.match(t, /Run 1, before the first block 1s faster The eight blocks together 10s faster Whole session 11s faster/);
    await clean(p, 'the sum of the comparison');
  } },
  { name: 'core judge: History opens after deleting a session, also in a browser that does not announce the new address', async run(w) {
    await w.ctx.addInitScript(() => addEventListener('hashchange', (e) => e.stopImmediatePropagation()));
    await planned(w); const p = w.page; await short(w, [150, 12]); await p.click('#drop'); await p.click('#dropYes'); await see(p, 'Plan your session', 'h1');
    await p.click('#toHistory'); await see(p, 'History', 'h1'); await see(p, 'Connect to see them'); await p.click('#toSession'); await see(p, 'Plan your session', 'h1');
  } },
  ...(['without an account', 'connected', 'while the list is on its way', 'coming from History'] as const).map((how): Flow => ({ name: `core judge: after deleting a session, History opens without a reload, ${how}`, async run(w) {
    earlier(w); await planned(w); const p = w.page; await short(w, [150, 12]); const list = how === 'while the list is on its way' ? held(w) : null;
    if (how !== 'without an account') await signIn(w); if (how === 'coming from History') { await p.click('#toHistory'); await see(p, 'History', 'h1'); await p.click('#toSession'); await see(p, 'Your result', 'h1'); }
    let loads = 0; p.on('load', () => loads++); await p.click('#drop'); await p.click('#dropYes'); await see(p, 'Plan your session', 'h1'); await p.click('#toHistory'); await see(p, 'History', 'h1'); list?.open();
    await see(p, how === 'without an account' ? 'Connect to see them' : 'Nothing equal before it'); await p.click('#toSession'); await see(p, 'Plan your session', 'h1'); await p.goBack(); await see(p, 'History', 'h1'); assert.equal(loads, 0, 'the page was loaded again');
  } })),
];
