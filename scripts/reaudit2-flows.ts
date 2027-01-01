// The findings of the re-audit of commit f64eaa5 that only show in a browser. Each flow failed on
// that commit, except those marked "guard".
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { gate } from '../test/races.ts';
import { button, catalogue, confirm, connect, disconnect, fill, history, passed, ready, stored, until, type Flow, type World } from './flow.ts';
import { late, nothingLeft, ours, recover, secondTab, settle, signIn, text } from './reaudit-flows.ts';

const blockStorage = async (w: World) => {
  await w.ctx.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
  await w.page.reload(); await until(w.page, 's1', /Not connected/);
};
const report = (p: Page) => text(p, 'report');
const noSessionAnswer = (p: Page) => p.route('**/api/session', (r) => r.fulfill({ status: 503, json: { error: 'server' } }));
const lost = async (w: World, push?: string) => { await ready(w, push); w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/); w.site.mock.fault = null; };

// ---------------------------------------------------------------- M1
/** How the connection of account A ends without anybody pressing Disconnect in the first tab. */
const ENDS = {
  'the connection ran out': async (w: World, two: Page) => { w.site.skip(61 * 60_000); await two.reload(); await until(two, 's1', /Not connected/); await until(w.page, 's1', /Not connected/); },
  'the cookies were deleted': async (w: World, two: Page) => { await w.ctx.clearCookies(); await two.reload(); await until(two, 's1', /Not connected/); await until(w.page, 's1', /Not connected/); },
  'the connection ran out and this tab cannot ask': async (w: World, two: Page) => { await noSessionAnswer(w.page); w.site.skip(61 * 60_000); await two.reload(); await until(two, 's1', /Not connected/); await until(w.page, 's1', /went wrong/); },
  'another account connected and this tab cannot ask': async (w: World, two: Page) => { await noSessionAnswer(w.page); await signIn(w, 'code-b', two); await until(w.page, 's1', /went wrong/); },
};
const endings: Flow[] = Object.entries(ENDS).flatMap(([how, end]) => [false, true].map((blocked): Flow => ({
  name: `M1 ${how}${blocked ? ', storage blocked' : ''}: a history answer from before shows nothing`, async run(w) {
    if (blocked) await blockStorage(w);
    await connect(w); await catalogue(w.page); await w.page.selectOption('#historyPick', 'MOCK-CROW');
    const two = await secondTab(w), answer = await late(w.page, '**/api/history/**');
    await w.page.click('#history'); await answer.ready;
    await end(w, two);
    await answer.release();
    assert.equal(await text(w.page, 'historyOut'), '', 'the loads of the first account are back');
    assert.doesNotMatch(await report(w.page), /history_/, 'the report has the history of the first account');
    for (const p of [w.page, two]) await nothingLeft(p, 'after the answer');
    if (!blocked) assert.doesNotMatch(await stored(w.page), /history_/, 'the answer was stored');
  },
})));

export const REAUDIT2: Flow[] = [
  ...endings,
  { name: 'M1 the page is cleared as soon as it is known that the connection ended, before any other answer', async run(w) {
    await ready(w); await history(w.page);
    const two = await secondTab(w); await noSessionAnswer(w.page);
    await w.ctx.clearCookies(); await two.reload(); await until(two, 's1', /Not connected/); await until(w.page, 's1', /went wrong/);
    await nothingLeft(w.page, 'nothing was on its way');
  } },
  { name: 'M1 a read answered with "the connection has ended" clears this tab and the other one', async run(w) {
    await connect(w); await catalogue(w.page); await history(w.page);
    const two = await secondTab(w); await catalogue(two); await history(two);
    w.site.skip(61 * 60_000); await w.page.click('#history'); await settle(w.page); await settle(w.page);
    for (const p of [w.page, two]) { assert.match(await text(p, 's1'), /Not connected/); await nothingLeft(p, 'after that answer'); }
    assert.match(await w.page.locator('body').innerText(), /connection has ended/);
  } },
  { name: 'M1 guard: the form that was not sent comes back when the same account connects again', async run(w) {
    await ready(w, '82');
    const two = await secondTab(w); await ENDS['the cookies were deleted'](w, two);
    await connect(w);
    assert.equal(await w.page.inputValue('#tStation'), '82'); assert.equal(await w.page.locator('#preview').isVisible(), true);
    assert.equal(await w.page.isChecked('#did'), false); assert.equal(w.site.mock.posts().length, 0);
  } },
  { name: 'M1 guard: a save that is not verified comes back when the same account connects again', async run(w) {
    await lost(w);
    const two = await secondTab(w); await ENDS['the cookies were deleted'](w, two);
    await connect(w, 'code-b'); assert.equal(await button(w.page, 'Check in Hevy').count(), 0, 'shown to another account');
    await signIn(w, 'code-a'); await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/);
    assert.equal(ours(w), 1); assert.equal(w.site.mock.posts().length, 1);
  } },
  { name: 'M1 guard: storage blocked, the form and an unverified save come back in the tab that had them', async run(w) {
    await blockStorage(w); await ready(w, '82');
    const two = await secondTab(w); await ENDS['the cookies were deleted'](w, two);
    await connect(w, 'code-a', two); await until(w.page, 's1', /Connected/);
    assert.equal(await w.page.inputValue('#tStation'), '82', 'the form');
    await catalogue(w.page); await w.page.selectOption('#mapStation', 'MOCK-SLED'); await confirm(w.page);
    w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/); w.site.mock.fault = null;
    await w.ctx.clearCookies(); await two.reload(); await until(w.page, 's1', /Not connected/);
    await connect(w, 'code-a', two); await until(w.page, 's1', /Connected/);
    await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/);
    assert.equal(ours(w), 1); assert.equal(w.site.mock.posts().length, 1);
  } },
  { name: 'M1 storage blocked, Disconnect in another tab: an unverified save comes back with its account, and the form does not', async run(w) {
    await blockStorage(w); await lost(w, '82');
    const two = await secondTab(w); await disconnect(two); await until(w.page, 's1', /Not connected/); await nothingLeft(w.page, 'after Disconnect');
    await connect(w, 'code-b', two); await until(w.page, 's1', /demo_b/); await nothingLeft(w.page, 'another account');
    assert.equal(await button(w.page, 'Check in Hevy').count(), 0, 'shown to another account');
    await signIn(w, 'code-a', two); await until(w.page, 's1', /demo_a/);
    assert.equal(await button(w.page, 'Check in Hevy').count(), 1, 'the unverified save was forgotten');
    assert.equal(await w.page.inputValue('#tStation'), ''); assert.doesNotMatch(await report(w.page), /catalogue|matches/, 'kept more than Disconnect allows');
    await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/); assert.equal(ours(w), 1);
  } },
  { name: 'M1 guard: a save on its way when the connection ends somewhere else is not lost and not repeated', async run(w) {
    await ready(w);
    const two = await secondTab(w), g = gate(); w.site.mock.hold = (c) => (c.method === 'POST' ? g.wait() : undefined);
    await w.page.click('#save'); await g.reached; await ENDS['the cookies were deleted'](w, two);
    g.open(); w.site.mock.hold = null; await settle(w.page);
    await connect(w);
    const check = button(w.page, 'Check in Hevy'); if (await check.count()) await check.click();
    await until(w.page, 's4', /(Found|Saved) in Hevy/);
    assert.equal(ours(w), 1); assert.equal(w.site.mock.posts().length, 1);
  } },

  // ---------------------------------------------------------------- M5
  ...(['this tab', 'another tab'] as const).map((where): Flow => ({
    name: `M5 a recovery that began before a second save, made in ${where}, does not approve it`, async run(w) {
      const { two, answer } = await savedAgainDuringRecovery(w, where);
      await answer.release(); await w.page.locator('#recover:not([disabled])').waitFor(); await settle(w.page);
      for (const when of ['after the old answer', 'after a reload']) {
        for (const p of [w.page, two]) {
          await notPassed(p, when);
          assert.doesNotMatch(await report(p), /^recovered:/m, when); await noCount(p, when);
        }
        await w.page.reload(); await until(w.page, 's1', /Connected/);
      }
      assert.equal(await recover(w), false, 'no Disconnect since the second save'); await notPassed(w.page, 'pressed again');
      await disconnect(w.page); await connect(w); assert.equal(await recover(w), true, 'its own Disconnect and its own recovery');
      assert.deepEqual(await stepSix(w.page), { page: true, report: true, stored: true });
    },
  })),
  { name: 'M5 pressing Recover again after an old answer leaves the page, the report and the storage saying the same', async run(w) {
    const { answer } = await savedAgainDuringRecovery(w, 'this tab');
    await answer.release(); await w.page.locator('#recover:not([disabled])').waitFor(); await settle(w.page);
    await w.page.click('#recover'); await w.page.locator('#recover:not([disabled])').waitFor(); await settle(w.page);
    assert.match(await text(w.page, 's6'), /press Disconnect/);
    await notPassed(w.page, 'pressed again');
    await w.page.reload(); await until(w.page, 's1', /Connected/); await notPassed(w.page, 'after a reload');
  } },
  { name: 'M5 a count compared before does not stand when the list can no longer be read', async run(w) {
    await counted(w);
    w.site.mock.read = (c) => (c.path === '/v1/workouts' ? { page: 1, page_count: 1 } : undefined);
    assert.equal(await recover(w), false);
    for (const when of ['after the failed read', 'after a reload']) {
      await noCount(w.page, when); await notPassed(w.page, when);
      await w.page.reload(); await until(w.page, 's1', /Connected/);
    }
    w.site.mock.read = null; assert.equal(await recover(w), true); assert.match(await report(w.page), /workout_count: PASS/);
  } },
  { name: 'M5 a recovery left half done does not leave the earlier result behind', async run(w) {
    await counted(w);
    const answer = await late(w.page, /\/api\/workouts\?page=1$/, 1);
    await w.page.click('#recover'); await answer.ready; await w.page.reload(); await until(w.page, 's1', /Connected/); await answer.release();
    await notPassed(w.page, 'after a reload'); await noCount(w.page, 'after a reload');
  } },
  { name: 'M5 a count compared before a new save does not stand after it', async run(w) {
    await counted(w); await another(w.page);
    for (const when of ['after the save', 'after a reload']) {
      await noCount(w.page, when);
      await w.page.reload(); await until(w.page, 's1', /Connected/);
    }
  } },
  // Found while the design was made, not in the re-audit: the same mistake in step 4.
  { name: 'S4 after a good save and one without an answer, step 4 and the report speak only of the second', async run(w) {
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    // Another workout, from another moment.
    await w.page.fill('#when', new Date(Date.now() - 26 * 3_600_000).toISOString().slice(0, 16));
    await fill(w.page, '84'); await confirm(w.page); w.site.mock.fault = 'drop_after';
    await w.page.click('#save'); await until(w.page, 's4', /Pending/); w.site.mock.fault = null;
    for (const when of ['before the reload', 'after the reload', 'after disconnecting and connecting again']) {
      assert.equal(await passed(w.page, 's4'), false, `${when}: step 4 passed`);
      assert.match(await w.page.locator('#s4 [data-state]').innerText(), /Pending verification/, `${when}: step 4`);
      const said = await report(w.page), kept = await stored(w.page);
      assert.match(said, /^s4: PENDING/m, `${when}: the report does not say that it is pending`);
      assert.doesNotMatch(said, /Saved in Hevy|s[45]: PASS|^verify|marker_saved/m, `${when}: the report speaks of the first save`);
      assert.equal(await passed(w.page, 's5'), false, `${when}: step 5 passed`);
      assert.doesNotMatch(kept, /Saved in Hevy|\\"s[45]\\":\\"PASS|\\"verify|marker_saved/, `${when}: the first result is still stored`);
      if (when === 'before the reload') { await w.page.reload(); await until(w.page, 's1', /Connected/); await button(w.page, 'Check in Hevy').waitFor(); }
      else if (when === 'after the reload') { await disconnect(w.page); await connect(w); }
    }
    await button(w.page, 'Check in Hevy').click(); await until(w.page, 's5', /Identical/);
    assert.match(await report(w.page), /^s4: PASS Found in Hevy/m); assert.doesNotMatch(await report(w.page), /PENDING/);
  } },
  { name: 'S4 a result of the first save that another version left stored is not told as the second', async run(w) {
    await ready(w); w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/); w.site.mock.fault = null;
    await w.page.evaluate(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('ns_check.'))!, v = JSON.parse(localStorage.getItem(k)!); Object.assign(v.report, { s4: 'PASS Saved in Hevy', s5: 'PASS Identical after reading it back', verify: 'identical' }); localStorage.setItem(k, JSON.stringify(v)); });
    await w.page.reload(); await button(w.page, 'Check in Hevy').waitFor();
    for (const id of ['s4', 's5']) assert.equal(await passed(w.page, id), false, id);
    assert.match(await report(w.page), /^s4: PENDING/m); assert.doesNotMatch(await report(w.page), /Saved in Hevy|Identical|identical/);
  } },
  { name: 'S4 a save without an answer in another tab takes back what step 4 says here', async run(w) {
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    const two = await secondTab(w); await catalogue(two); await fill(two, '84'); await confirm(two);
    w.site.mock.fault = 'drop_after'; await two.click('#save'); await until(two, 's4', /Pending/); w.site.mock.fault = null; await settle(w.page);
    for (const id of ['s4', 's5']) assert.equal(await passed(w.page, id), false, id);
    await until(w.page, 's4', /Pending verification/); assert.match(await report(w.page), /^s4: PENDING/m);
  } },
  { name: 'M5 a save made in another tab takes back what step 6 says here', async run(w) {
    await counted(w); const two = await secondTab(w);
    for (const p of [w.page, two]) assert.equal(await passed(p, 's6'), true);
    await another(two); await settle(w.page);
    for (const p of [w.page, two]) { await notPassed(p, 'after the save'); await noCount(p, 'after the save'); assert.equal(await text(p, 'recoverOut'), ''); }
  } },
  { name: 'M5 a comparison of the count that began before a new save does not stand after it', async run(w) {
    await saved(w); await disconnect(w.page); await connect(w);
    const answer = await late(w.page, '**/api/workouts/count', 1);
    await w.page.click('#recover'); await answer.ready; await another(w.page);
    await answer.release(); await w.page.locator('#recover:not([disabled])').waitFor(); await settle(w.page);
    await noCount(w.page, 'after the old comparison'); await notPassed(w.page, 'after the old comparison');
  } },
  { name: 'M5 a workout read back late does not approve, or forget, the save that came after it', async run(w) {
    await ready(w); w.site.mock.read = (c) => (c.path === '/v1/workouts/workout-1' ? '<html>' : undefined);
    await w.page.click('#save'); await until(w.page, 's5', /could not read/); w.site.mock.read = null;
    const answer = await late(w.page, '**/api/workouts/workout-1', 1), g = gate();
    await button(w.page, 'Read it back').click(); await answer.ready;
    w.site.mock.hold = (c) => (c.method === 'POST' ? g.wait() : undefined);
    await fill(w.page, '101'); await confirm(w.page); await w.page.click('#save'); await g.reached;
    await answer.release();
    assert.equal(await passed(w.page, 's5'), false, 'step 5 passed for a save that has no answer yet');
    await w.page.reload(); await until(w.page, 's1', /Connected/); g.open(); w.site.mock.hold = null; await settle(w.page);
    assert.equal(await button(w.page, 'Check in Hevy').count(), 1, 'the save on its way was forgotten');
    await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/); assert.equal(ours(w), 2); assert.equal(w.site.mock.posts().length, 2);
  } },
  { name: 'M5 a check that ends after the athlete pressed Stop checking changes nothing', async run(w) {
    await lost(w); w.site.mock.fault = 503; await button(w.page, 'Check in Hevy').click(); await button(w.page, 'Stop checking').waitFor(); w.site.mock.fault = null;
    const answer = await late(w.page, '**/api/workouts/check', 1);
    await button(w.page, 'Check in Hevy').click(); await answer.ready; await button(w.page, 'Stop checking').click();
    await answer.release();
    assert.match(await text(w.page, 's4'), /Not verified/); assert.equal(await button(w.page, 'Check in Hevy').count(), 0);
  } },
  { name: 'same start: a second block with other times and no answer is not taken for the first', async run(w) {
    await ready(w, '78'); const when = await w.page.inputValue('#when');
    await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    await fill(w.page, '86'); await w.page.fill('#when', when); await confirm(w.page);
    w.site.mock.fault = 'drop_before'; await w.page.click('#save'); await until(w.page, 's4', /Pending/); w.site.mock.fault = null;
    w.site.skip(3 * 60_000); await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Not in Hevy/);
    await button(w.page, 'Save again').click(); await until(w.page, 's5', /Identical/); assert.equal(ours(w), 2);
  } },
  { name: 'M5 guard: a count that differs is reported, and the recovery still passes', async run(w) {
    await saved(w); await disconnect(w.page); await connect(w);
    w.site.mock.read = (c) => (c.path === '/v1/workouts/count' ? { workout_count: 5 } : undefined);
    assert.equal(await recover(w), true); assert.match(await report(w.page), /workout_count: FAIL count 5, list 1/);
    assert.deepEqual(await stepSix(w.page), { page: true, report: true, stored: true });
  } },
];

/** The report that this browser keeps, which is what a reload starts from. */
const onDisk = (p: Page): Promise<Record<string, string>> => p.evaluate(() => Object.assign({}, ...Object.values({ ...localStorage }).map((v) => JSON.parse(v).report)));
/** Step 6, as the page shows it, as the report says it and as it is stored. */
async function stepSix(p: Page) { return { page: await passed(p, 's6'), report: /^s6: PASS/m.test(await report(p)), stored: /^PASS/.test((await onDisk(p)).s6 ?? '') }; }
async function notPassed(p: Page, when: string) { const s = await stepSix(p); assert.deepEqual(s, { page: false, report: false, stored: false }, `${when}, step 6 passed: ${JSON.stringify(s)}`); }
/** No earlier comparison is shown as if it were today's. "not checked" is not a result. */
async function noCount(p: Page, when: string) {
  assert.doesNotMatch(await report(p), /workout_count: (PASS|FAIL)/, when); assert.doesNotMatch((await onDisk(p)).workout_count ?? '', /PASS|FAIL/, when);
}
async function saved(w: World) { await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/); }
/** A different workout, saved by the same connection. */
async function another(p: Page) { await catalogue(p); await fill(p, '101'); await confirm(p); await p.click('#save'); await until(p, 's5', /Identical/); }
/** Step 6 passed, and the count was the same as the list. */
async function counted(w: World) { await saved(w); await disconnect(w.page); await connect(w); assert.equal(await recover(w), true); assert.match(await report(w.page), /workout_count: PASS/); }
/** The first save is being recovered, its answer is kept back, and a second workout is saved meanwhile. */
async function savedAgainDuringRecovery(w: World, where: 'this tab' | 'another tab') {
  await saved(w); await disconnect(w.page); await connect(w);
  const two = where === 'another tab' ? await secondTab(w) : w.page;
  const answer = await late(w.page, /\/api\/workouts\?page=1$/, 1);
  await w.page.click('#recover'); await answer.ready;
  await another(two);
  assert.equal(ours(w), 2, 'two workouts in Hevy');
  return { two, answer };
}
