// The product in a browser: plan, race, result, saves and history. Simulated Hevy, and a clock that the
// flow moves, so a whole session takes a moment.
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { AFTER, BEFORE } from '../src/web/example.ts';
import { activeS, type SessionRecord } from '../src/core/segments.ts';
import { buildWorkout } from '../src/core/hevy.ts';
import { readWorkout } from '../src/core/hevy.ts';
import { MAPPING } from '../test/helpers.ts';
import { clean } from './design-flows.ts';
import { button, stored, type Flow, type World } from './flow.ts';

const HOUR = 3_600_000;
export const see = async (p: Page, text: RegExp | string, where = 'body') => {
  try { await p.locator(where, { hasText: text }).first().waitFor(); } catch { assert.fail(`${where} never said ${text}. It says "${(await p.locator(where).first().innerText().catch(() => '')).slice(0, 300)}"`); }
};
const draft = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('ns_race') ?? 'null'));
const sleds = (w: World) => w.site.mock.workouts.filter((x) => String(x.title).startsWith('No Sled'));
/** The page with the gear of the example, `ago` milliseconds before now. */
export async function planned(w: World, ago = 2 * HOUR) {
  await w.ctx.clock.install({ time: Date.now() - ago });
  await w.page.goto(`${w.site.url}/race`);
  await w.page.selectOption('#division', 'MO');
  await w.page.check('#gear-sledTreadmill'); await w.page.check('#gear-sandbag'); await w.page.uncheck('#gear-dumbbells');
  await w.page.locator('#d-2 summary').click(); await w.page.fill('#tsp-level', '8'); await w.page.fill('#tsp-machine', 'gym a');
  await w.page.locator('#d-3 summary').click(); await w.page.fill('#cbr-load', '45'); await w.page.fill('#cbr-machine', 'gym a');
  // From here the page's clock only moves when a flow moves it, so a slow machine measures the same.
  await w.ctx.clock.pauseAt(await w.page.evaluate(() => Date.now() + 1000));
}
export async function run(w: World, times: readonly (number | null)[] = AFTER.splits) {
  for (const s of times) { await w.ctx.clock.fastForward(s! * 1000); await w.page.click('#next'); }
}
export async function raced(w: World) { await planned(w); await w.page.click('#start'); await run(w); await see(w.page, 'Your result', 'h1'); }
export async function signIn(w: World, who: 'code-a' | 'code-b' = 'code-a', link = '#connect') {
  w.site.consent = who; await w.page.click(link); await see(w.page, who === 'code-a' ? /Connected as demo_a/ : /Connected as demo_b/, '#account');
}
/** An earlier session in Hevy, a week before the one that is being raced. */
export function earlier(w: World, r: SessionRecord = BEFORE, daysAgo = 7, id = 'past-1') {
  const x = { ...r, startedAt: Math.floor(Date.now() / 1000) - daysAgo * 86_400 };
  w.site.mock.workouts.push({ id, user: 'user-a', created_at: new Date().toISOString(), ...structuredClone(buildWorkout(x, MAPPING).workout) });
  return x;
}
export async function confirmed(w: World) { await see(w.page, 'This is what will be saved'); await w.page.check('#tick-workout'); await w.page.click('#saveWorkout'); }

export const RACE: Flow[] = [
  { name: 'demo: the whole example in four taps, and nothing leaves the page or is stored', async run(w) {
    const asked: string[] = [];
    w.page.on('request', (r) => asked.push(new URL(r.url()).pathname));
    await w.page.goto(w.site.url);
    const before = await stored(w.page), step = (n: number) => w.page.locator(`[data-step]:nth-of-type(${n})`);
    await see(w.page, 'Two made-up sessions', '#demo'); assert.equal(await w.page.locator('[data-step]:visible').count(), 1);
    await see(w.page, 'Treadmill Sled Push', '#demo'); await see(w.page, 'Not equal to race weight', '#demo');
    await w.page.click('#demoNext'); await see(w.page, '1:18', '[data-step]:not([hidden])');
    await w.page.click('#demoNext');
    const text = (await w.page.locator('[data-step]:not([hidden])').innerText()).replace(/\s+/g, ' ');
    assert.match(text, /8s faster on the push.*15s slower on the next run.*7s slower overall/);
    await w.page.click('#demoNext'); await see(w.page, '3 rounds of block 2', '[data-step]:not([hidden])'); await see(w.page, 'never sent', '[data-step]:not([hidden])');
    assert.equal(await step(1).isVisible(), false);
    await w.page.click('#demoNext'); await see(w.page, 'A gym without a sled', '[data-step]:not([hidden])');
    assert.deepEqual(asked.filter((a) => a.startsWith('/api') || a.startsWith('/auth')), []);
    assert.equal(w.site.mock.calls.length, 0); assert.equal(await stored(w.page), before);
  } },
  { name: 'plan: a format that does not fit is said, and only the ways out that work are offered', async run(w) {
    await planned(w); const p = w.page;
    await p.check('#minutes-30'); await see(p, /It does not fit\. Half needs about \d+ min\. You have 30\./, '#thePlan');
    assert.equal(await button(p, 'Start anyway').count(), 1);
    await button(p, 'Change to Quarter').click(); await see(p, /About \d+ min of 30/, '#thePlan'); assert.equal(await p.isChecked('#format-Q'), true);
    await p.check('#format-F'); await p.check('#minutes-60'); await see(p, 'It does not fit', '#thePlan');
    await p.uncheck('#gear-treadmill'); await p.uncheck('#gear-sledTreadmill'); await see(p, 'Treadmill runs need a treadmill', '#thePlan');
    assert.equal(await p.locator('#start').isDisabled(), true); await p.selectOption('#runMode', 'outdoor'); assert.equal(await p.locator('#start').isDisabled(), false);
  } },
  { name: 'plan: the eight stations in order, a swap is kept, and it goes with the gear it needs', async run(w) {
    await planned(w); const p = w.page;
    assert.deepEqual(await p.locator('#thePlan .lane-n').allTextContents(), ['01', '02', '03', '04', '05', '06', '07', '08']);
    await p.selectOption('#swap-2', 'gsq'); await see(p, 'Goblet Squat', '#thePlan'); await see(p, 'In place of Sled Push. No horizontal push.', '#thePlan');
    assert.equal(await p.locator('#tsp-level').count(), 0, 'the level of another exercise');
    await p.reload(); await see(p, 'Goblet Squat', '#thePlan');
    await p.uncheck('#gear-kettlebells'); await see(p, 'Treadmill Sled Push', '#thePlan');
  } },
  { name: 'design: the plan, the race, the result and the history fit too, also with a wide face', async run(w) {
    const p = w.page, both = async (where: string) => { await clean(p, where); await p.evaluate(() => document.body.style.setProperty('font-family', 'Verdana')); await clean(p, `${where}, wide`); await p.evaluate(() => document.body.style.removeProperty('font-family')); };
    earlier(w); await planned(w); await both('plan'); await p.check('#minutes-30'); await both('plan that does not fit'); await p.check('#minutes-60');
    await p.click('#start'); await run(w, AFTER.splits.slice(0, 6)); await both('race'); await p.click('#pause'); await p.click('#end'); await both('ending'); await p.click('#keep'); await p.click('#next');
    await run(w, AFTER.splits.slice(6)); await see(p, 'Your result', 'h1'); await signIn(w); await see(p, 'Your biggest loss', '#cost'); await see(p, 'This is what will be saved'); await p.locator('#picks summary').click(); await p.locator('#w-2 summary').click(); await both('result');
    await p.click('#toHistory'); await see(p, 'Nothing equal before it'); await both('history');
  } },
  { name: 'race: 31 segments, and the times are those of the taps', async run(w) {
    await raced(w);
    const d = await draft(w.page); assert.equal(d.log.ev.filter((e: any) => e.k === 'next').length, 31);
    await see(w.page, '31 of 31', '#totals');
    const s = activeS(AFTER); await see(w.page, new RegExp(`${Math.floor(s / 60)}:|${Math.floor(s / 60) + 1}:`), '#totals');
  } },
  { name: 'alone: without an account the result has every block, and the example is compared in the same place', async run(w) {
    const asked: string[] = []; w.page.on('request', (r) => asked.push(new URL(r.url()).pathname));
    await raced(w); const p = w.page, cost = async () => (await p.locator('#cost').innerText()).replace(/\s+/g, ' ');
    assert.equal(await p.locator('#cost .parts').count(), 8); let text = await cost();
    assert.match(text, /This is your baseline/); assert.match(text, /Treadmill Sled Push Block 4:\d\d Station 1:18 Roxzone 0:24 Next run 2:4\d/); assert.doesNotMatch(text, /faster|slower|made-up sessions/);
    const before = await stored(p), url = p.url();
    await button(p, 'See it compared').click(); await see(p, 'Example, not your times', '#example'); text = await cost();
    assert.match(text, /Two made-up sessions.*−8s station \+ 15s next run = \+7s net.*8s faster on the push.*15s slower on the next run.*7s slower overall/);
    assert.equal(await p.locator('#seeCompared').getAttribute('aria-expanded'), 'true'); assert.equal(await p.locator('#cost .parts').count(), 8, 'the session of the athlete is gone');
    await p.locator('#bexample-1 summary').click(); await see(p, 'on the ski', '#bexample-1'); await clean(p, 'with the example open');
    await p.evaluate(() => document.body.style.setProperty('font-family', 'Verdana')); await clean(p, 'with the example open and a wide face');
    await button(p, 'Hide the example').click(); assert.equal(await p.locator('#example').count(), 0); assert.doesNotMatch(await cost(), /faster|slower/);
    assert.deepEqual([await stored(p), p.url(), w.site.mock.calls.length], [before, url, 0]); assert.deepEqual(asked.filter((a) => a.startsWith('/api/') && a !== '/api/session'), []);
    await see(p, 'Save this and compare it next time', '.actionbar');
  } },
  { name: 'alone: after connecting with nothing equal before it, the blocks are still there', async run(w) {
    await raced(w); await signIn(w); const p = w.page; await see(p, 'Nothing equal before it in Hevy', '#cost');
    assert.equal(await p.locator('#cost .parts').count(), 8); await see(p, 'Repeat this exact session', '#cost'); assert.equal(await p.locator('#seeCompared').count(), 1);
  } },
  { name: 'pace: it changes the estimate and whether it fits, and nothing else of the plan', async run(w) {
    await planned(w); const p = w.page, stations = () => p.locator('#thePlan .lanes').innerHTML();
    await see(p, /Runs, 4 km at 5:30\/km/, '#fit'); await p.check('#minutes-45'); await see(p, /About \d+ min of 45/, '#fit'); const before = await stations();
    await p.locator('#pace-min').pressSequentially('10'); await see(p, '10:00/km is the pace you gave', '#fit'); await see(p, 'It does not fit', '#fit'); await see(p, 'Start anyway', '#start');
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'pace-min', 'typing loses the field');
    await p.fill('#pace-min', '4'); await p.fill('#pace-sec', '45'); await see(p, /Runs, 4 km at 4:45\/km\s*19:00/, '#fit'); await see(p, 'Start race', '#start');
    await p.fill('#pace-sec', '75'); await see(p, 'from 2:00 to 15:00', '#paceWhy'); await see(p, '5:30/km is our assumption', '#fit'); await clean(p, 'a pace that cannot be');
    await p.fill('#pace-sec', '45'); assert.equal(await p.locator('#paceWhy').innerText(), ''); assert.equal(await stations(), before, 'the plan changed');
    await p.reload(); await see(p, '4:45/km is the pace you gave', '#fit'); assert.equal(await p.inputValue('#pace-sec'), '45');
    await signIn(w, 'code-a', '#routine a'); await p.click('#prepare'); await see(p, 'This is what will be created'); await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'The new routine is in Hevy');
    // The pace is the time that each run asks for in the routine, and in Hevy only that time is left.
    assert.equal((await draft(p)).routine.plan.paceSPerKm, 285); const sent = w.site.mock.posts()[0]!.body; assert.equal(sent.routine.exercises[0].sets[0].duration_seconds, 143); assert.doesNotMatch(JSON.stringify(sent), /pace|4:45/);
  } },
  { name: 'race: pause, undo, a double tap, a reload and a locked phone lose nothing', async run(w) {
    await planned(w); const p = w.page, tick = (s: number) => w.ctx.clock.fastForward(s * 1000);
    await p.click('#start'); await see(p, 'Run 1', 'h1'); assert.equal(await p.locator('#undo').isDisabled(), true);
    await tick(100); await p.reload(); await see(p, 'Run 1', 'h1'); await see(p, /1:4\d/, '#segClock');
    await p.evaluate(() => { const b = document.getElementById('next')!; b.click(); document.getElementById('next')!.click(); });
    await see(p, 'Roxzone in', 'h1'); assert.equal((await draft(p)).log.ev.length, 2, 'two taps in a row are one');
    await tick(10); await p.click('#pause'); await see(p, 'Paused'); const at = await p.locator('#segClock').innerText();
    await tick(300); assert.equal(await p.locator('#segClock').innerText(), at, 'the pause counts');
    await p.reload(); await see(p, 'Paused'); await p.click('#next'); await see(p, 'Next', '#next');
    await p.click('#undo'); await see(p, 'Run 1', 'h1'); await see(p, /1:5\d/, '#segClock');
    // Locked: no timer runs in the page, and the time goes on.
    await w.ctx.clock.pauseAt(await p.evaluate(() => Date.now() + 200_000)); await w.ctx.clock.runFor(300); await see(p, /5:1\d/, '#segClock');
  } },
  { name: 'race: ending early asks first, and the session is partial', async run(w) {
    await planned(w); const p = w.page;
    await p.click('#start'); await run(w, AFTER.splits.slice(0, 8)); await p.click('#pause'); await p.click('#end'); await see(p, 'End here?');
    await p.click('#keep'); assert.equal(await p.locator('#endYes').count(), 0); await p.click('#end'); await p.click('#endYes');
    await see(p, 'Partial session', '#totals'); await see(p, '8 of 31', '#totals');
    await p.click('#backToRace'); await see(p, 'Paused');
  } },
  { name: 'race: the screen is kept on while racing if the browser can, and let go at the end', async run(w) {
    await w.ctx.addInitScript(() => {
      const log: string[] = []; (window as any).locks = log;
      Object.defineProperty(navigator, 'wakeLock', { value: { async request() { log.push('on'); return { released: false, async release() { this.released = true; log.push('off'); } }; } } });
    });
    await planned(w); const p = w.page, log = () => p.evaluate(() => (window as any).locks.join());
    assert.equal(await log(), ''); await p.click('#start'); await p.waitForFunction(() => (window as any).locks.length === 1);
    await p.click('#pause'); await p.click('#end'); await p.click('#endYes'); await see(p, 'Your result', 'h1'); assert.equal(await log(), 'on,off');
  } },
  { name: 'race: without storage it still works, and it says so', async run(w) {
    await w.ctx.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
    await w.ctx.clock.install({ time: Date.now() - HOUR }); await w.page.goto(`${w.site.url}/race`);
    await see(w.page, 'Keep this tab open', '#notice'); await w.page.click('#start'); await run(w, [60, 10]); await see(w.page, 'SkiErg', 'h1');
  } },
  { name: 'history: a session saved a moment ago is there, without reading again', async run(w) {
    earlier(w); await raced(w); await signIn(w); await see(w.page, 'Your biggest loss', '#cost'); await confirmed(w); await see(w.page, 'every value is the same');
    await see(w.page, 'Your biggest loss', '#cost'); await w.page.click('#toHistory'); await see(w.page, 'Biggest loss: Sled Push, 7s'); assert.equal(await w.page.locator('#app h2').count(), 2);
  } },
  { name: 'result: compared with the earlier session in Hevy, with the figures of the example', async run(w) {
    earlier(w); await raced(w); await signIn(w);
    await see(w.page, 'Your biggest loss', '#cost');
    const text = (await w.page.locator('#cost').innerText()).replace(/\s+/g, ' ');
    assert.match(text, /8s faster on the push.*15s slower on the next run.*7s slower overall/); assert.match(text, /3 rounds of block 2/);
    assert.match(text, /Done with Treadmill Sled Push, in both sessions\. It is not the race station/);
    assert.equal(w.site.mock.posts().length, 0, 'connecting sends nothing');
  } },
  { name: 'result: another machine is not compared, and a time corrected by hand says so', async run(w) {
    const other = structuredClone(BEFORE); other.stations[1]!.machine = 'GYM-B';
    earlier(w, other); await raced(w); await signIn(w); const p = w.page;
    await see(p, 'You used another machine last time. Not compared.', '#cost');
    assert.doesNotMatch(await p.locator('#cost').innerText(), /on the push/);
    await p.selectOption('#split', '0'); await p.fill('#splitMin', '9'); await p.fill('#splitSec', '75'); await button(p, 'Correct this time').click(); await see(p, 'seconds from 0 to 59', '#splitWhy');
    await p.fill('#splitMin', '2'); await p.fill('#splitSec', '20'); await button(p, 'Correct this time').click(); await see(p, '(corrected)', '#split'); await see(p, '1 split corrected by hand', '#preview');
    // What was done can be corrected without losing the field, and a wrong value blocks the save.
    await p.locator('#w-2 summary').click(); await p.fill('#tsp-value', 'x'); await see(p, 'Station 2, metres', '#preview'); await p.check('#tick-workout'); assert.equal(await p.locator('#saveWorkout').isDisabled(), true);
    await p.fill('#tsp-value', '20'); await see(p, 'Treadmill Sled Push: 20 m', '#preview'); assert.equal(await p.isChecked('#tick-workout'), false, 'the tick was for other content');
  } },
  { name: 'save: nothing without the tick, one request with two taps, private, and read back the same', async run(w) {
    await raced(w); await signIn(w); const p = w.page;
    await see(p, 'This is what will be saved'); assert.equal(await p.locator('#saveWorkout').isDisabled(), true);
    await p.evaluate(() => { const b = document.getElementById('saveWorkout') as HTMLButtonElement; b.disabled = false; b.click(); }); await p.waitForTimeout(200); assert.equal(w.site.mock.posts().length, 0, 'sent without the tick');
    await p.uncheck('#tick-workout').catch(() => {}); await p.check('#tick-workout');
    await p.evaluate(() => { const b = document.getElementById('saveWorkout') as HTMLButtonElement; b.click(); b.click(); });
    await see(p, 'every value is the same'); assert.equal(w.site.mock.posts().length, 1);
    const sent = w.site.mock.posts()[0]!.body.workout; assert.equal(sent.is_private, true); assert.equal(w.site.mock.routines.length, 0, 'a routine is another action');
    const r = readWorkout({ id: 'x', ...sent }); assert.ok(r.ok && r.record.splits.every((s) => s !== null));
    await p.reload(); await see(p, 'Saved in Hevy.'); assert.equal(await p.locator('#saveWorkout').count(), 0);
    await p.click('#again'); await see(p, 'Plan your session', 'h1'); assert.equal((await draft(p)).log, null);
  } },
  { name: 'save: a lost answer survives a reload, is found, and is never sent twice', async run(w) {
    await raced(w); await signIn(w); const p = w.page;
    w.site.mock.fault = 'drop_after'; await confirmed(w); await see(p, 'did not get a clear answer'); w.site.mock.fault = null;
    assert.equal(await button(p, 'Save again').count(), 0); assert.equal(await p.locator('#correct').count(), 0, 'what was sent can still be changed');
    await p.reload(); await p.click('#check-workout'); await see(p, 'every value is the same');
    assert.deepEqual([sleds(w).length, w.site.mock.posts().length], [1, 1]);
  } },
  { name: 'save: a request that never arrived is offered again only after a complete search', async run(w) {
    await raced(w); await signIn(w); const p = w.page;
    w.site.mock.fault = 'drop_before'; await confirmed(w); await see(p, 'did not get a clear answer'); w.site.mock.fault = null;
    await p.click('#check-workout'); await see(p, 'could still arrive'); assert.equal(await button(p, 'Save again').count(), 0);
    w.site.skip(3 * 60_000); await p.click('#check-workout'); await see(p, 'it is not there'); await button(p, 'Save again').click(); await see(p, 'every value is the same');
    assert.equal(sleds(w).length, 1);
  } },
  { name: 'save: an expired connection sends nothing and keeps the session', async run(w) {
    await raced(w); await signIn(w); const p = w.page;
    await see(p, 'This is what will be saved'); w.site.skip(61 * 60_000); await p.check('#tick-workout'); await p.click('#saveWorkout');
    await see(p, 'Nothing was lost'); assert.equal(w.site.mock.posts().length, 0);
    await signIn(w); await confirmed(w); await see(p, 'every value is the same'); assert.equal(sleds(w).length, 1);
  } },
  { name: 'routine: a new one, apart from the workout, only after its own tick', async run(w) {
    await planned(w); const p = w.page;
    await signIn(w, 'code-a', '#routine a'); await p.click('#prepare'); await see(p, 'This is what will be created');
    assert.equal(await p.locator('#saveRoutine').isDisabled(), true); await p.check('#tick-routine'); await p.click('#saveRoutine'); await see(p, 'The new routine is in Hevy');
    assert.deepEqual([w.site.mock.routines.length, w.site.mock.workouts.length], [1, 0]);
    await p.click('#closeRoutine'); await p.click('#prepare'); await p.check('#tick-routine'); w.site.mock.fault = 'drop_after'; await p.click('#saveRoutine'); await see(p, 'Your routine may already be there'); w.site.mock.fault = null;
    // It waits while the athlete trains, and it is not lost with the next session.
    await p.reload(); await p.click('#check-routine'); await see(p, 'The new routine is in Hevy'); assert.equal(w.site.mock.posts().length, 2);
  } },
  { name: 'catalogue: without the same exercise nothing is chosen, and what is picked is disclosed', async run(w) {
    await planned(w); const p = w.page;
    await p.selectOption('#swap-2', 'gsq'); await p.click('#start'); await run(w); await signIn(w);
    await see(p, 'Goblet Squat: 30 reps', '#preview'); await see(p, 'not in the exercise list', '#preview');
    await p.locator('#picks summary').click(); assert.equal(await p.inputValue('#pick-gsq'), '');
    await p.selectOption('#pick-gsq', 'MOCK-BENCH'); await see(p, 'Logged under “Bench Press (Barbell)”', '#picks'); await see(p, 'logged under "Bench Press (Barbell)"', '#preview');
    await p.selectOption('#pick-gsq', ''); assert.doesNotMatch(await p.locator('#preview').innerText(), /Bench/);
  } },
  { name: 'history: sessions are recovered from Hevy, compared, and an edited one is left out', async run(w) {
    earlier(w, BEFORE, 14, 'p1'); earlier(w, AFTER, 7, 'p2'); earlier(w, { ...AFTER, id: 'zzzzzzzzzz' }, 3, 'p3'); w.site.mock.workouts.at(-1).exercises[0].sets[0].distance_meters = 400;
    w.site.mock.addLater(12, Math.floor(Date.now() / 1000) - 30 * 86_400);
    await w.page.goto(`${w.site.url}/race#history`); await signIn(w, 'code-a', '.actionbar a'); const p = w.page;
    await see(p, 'Biggest loss: Sled Push, 7s'); await see(p, 'Nothing equal before it'); await see(p, '1 more was changed in Hevy');
    assert.equal(await p.locator('#app h2').count(), 2); await p.locator('details summary').first().click(); await see(p, /on the next run/);
    assert.equal(w.site.mock.posts().length, 0);
  } },
  { name: 'accounts: a session with an owner is not shown to another one, and comes back to its own', async run(w) {
    // The times of this session stay. What came from the account, which is the comparison, does not.
    earlier(w); await raced(w); await signIn(w); await see(w.page, 'This is what will be saved'); await see(w.page, 'Your biggest loss', '#cost'); const p = w.page;
    await p.click('#logout'); await see(p, 'stays on this device', '#notice'); await see(p, 'This is your baseline', '#cost'); assert.doesNotMatch(await p.locator('#cost').innerText(), /faster|slower|Compared with \d/);
    await signIn(w, 'code-b'); await see(p, 'Plan your session', 'h1'); assert.equal((await draft(p)).log, null);
    await p.click('#logout'); await see(p, 'Not connected', '#account'); await signIn(w, 'code-a', '#routine a'); await see(p, 'Your result', 'h1');
    await confirmed(w); await see(p, 'every value is the same'); await p.click('#logout'); await see(p, 'Plan your session', 'h1');
    assert.doesNotMatch(await stored(p), /"splits"|GYM-A|gym a|demo_a|MOCK-/, 'training data after Disconnect');
  } },
];
