// The findings of the second external audit that only show in a browser. Each flow failed on
// commit 5d07e2f, except those marked "guard".
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { gate } from '../test/races.ts';
import { button, catalogue, confirm, connect, disconnect, fill, history, passed, preview, ready, stored, until, type Flow, type World } from './flow.ts';

export const ours = (w: World) => w.site.mock.workouts.filter((x) => String(x.title).startsWith('No Sled')).length;
export const text = (p: Page, id: string) => p.locator(`#${id}`).innerText();
const visible = (p: Page) => p.evaluate(() => [document.querySelector('main')!.innerText, ...[...document.querySelectorAll('input')].map((i) => i.value)].join('\n'));
const PRIVATE = /62\.5|8 reps|37\.5|set read|GYM-A|gym a|1:18|10 exercises|Saved in Hevy|Identical|MOCK-/;
export const settle = (p: Page) => p.waitForTimeout(250);

/** The next answer to this address is ready, and is kept back until `release`. */
export async function late(p: Page, url: string | RegExp, times?: number) {
  const g = gate();
  await p.route(url, async (route) => {
    const res = await route.fetch();
    await g.wait();
    await route.fulfill({ response: res }).catch(() => { /* the page no longer wants it */ });
  }, { times });
  return { ready: g.reached, async release() { g.open(); await settle(p); } };
}
export const secondTab = async (w: World) => { const p = await w.ctx.newPage(); await p.goto(`${w.site.url}/check`); await until(p, 's1', /Connected/); return p; };
export const nothingLeft = async (p: Page, when: string) => {
  assert.doesNotMatch(await visible(p), PRIVATE, when);
  // Nor the failure of something that was asked for an account that is gone.
  assert.doesNotMatch(await visible(p), /offline/, when);
  for (const id of ['historyOut', 'matches', 'saveOut', 'verifyOut', 'recoverOut', 'previewText']) assert.equal(await p.locator(`#${id}`).textContent(), '', `${when}: ${id}`);
};
export const recover = async (w: World) => { await w.page.click('#recover'); await w.page.locator('#recover:not([disabled])').waitFor(); await settle(w.page); return passed(w.page, 's6'); };
/** Another sign-in from the same site, without pressing Disconnect. */
export const signIn = async (w: World, who: 'code-a' | 'code-b', p = w.page) => { w.site.consent = who; await p.goto(`${w.site.url}/auth/start?to=/check`); await until(p, 's1', who === 'code-b' ? /demo_b/ : /demo_a/); };

export const REAUDIT: Flow[] = [
  { name: 'A1.2 the count says zero and the workout is there: found, never offered again', async run(w) {
    await ready(w); w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/);
    w.site.mock.fault = null; w.site.skip(121_000);
    w.site.mock.read = (c) => (c.path === '/v1/workouts/count' ? { workout_count: 0 } : undefined);
    await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy|Not in Hevy/);
    assert.equal(await button(w.page, 'Save again').count(), 0, 'a second copy was offered');
    await until(w.page, 's4', /Found in Hevy/); assert.equal(ours(w), 1);
  } },
  { name: 'A1.2 a list that cannot be read: the page does not say that it looked through everything', async run(w) {
    await ready(w); w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/);
    w.site.mock.fault = null; w.site.skip(121_000);
    w.site.mock.read = (c) => (c.path === '/v1/workouts/count' ? { workout_count: 0 } : c.path === '/v1/workouts' ? { page: 1, page_count: 1 } : undefined);
    await button(w.page, 'Check in Hevy').click(); await settle(w.page);
    assert.doesNotMatch(await text(w.page, 's4'), /every workout|not there|save it again\./i);
    assert.equal(await button(w.page, 'Save again').count(), 0);
    w.site.mock.read = null; await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/); assert.equal(ours(w), 1);
  } },
  { name: 'A3 two machine names of 26 characters, typed and pasted, are refused whole and never cut', async run(w) {
    await connect(w); await catalogue(w.page); await fill(w.page);
    for (const [name, how] of [['TREADMILL-SPORT-FLOOR-01-A', 'type'], ['TREADMILL-SPORT-FLOOR-01-B', 'paste']] as const) {
      await w.page.fill('#machine', ''); await w.page.focus('#machine');
      if (how === 'type') await w.page.keyboard.type(name); else await w.page.keyboard.insertText(name);
      await w.page.click('#blockForm button[type=submit]'); await settle(w.page);
      assert.equal(await w.page.inputValue('#machine'), name, 'the name was cut');
      assert.equal(await w.page.locator('#preview').isVisible(), false, 'it reached the preview');
      assert.match(await text(w.page, 's4'), /Machine name: 24 characters at most\. This one has 26\./);
    }
    await w.page.fill('#machine', 'TREADMILL-SPORT-FLOOR-01'); await preview(w.page);
    assert.match(await text(w.page, 'previewText'), /machine TREADMILL-SPORT-FLOOR-01/);
    assert.equal(w.site.mock.posts().length, 0);
  } },
  { name: 'M1 a history answer that arrives after disconnecting shows nothing', async run(w) {
    await connect(w); await catalogue(w.page); await w.page.selectOption('#historyPick', 'MOCK-CROW');
    const answer = await late(w.page, '**/api/history/**');
    await w.page.click('#history'); await answer.ready;
    await disconnect(w.page); await nothingLeft(w.page, 'before the answer');
    await answer.release(); await nothingLeft(w.page, 'after the answer');
    assert.doesNotMatch(await stored(w.page), /history_|set read/);
  } },
  { name: 'M1 a history answer that arrives after another tab connected another account shows nothing', async run(w) {
    await connect(w); await catalogue(w.page); await w.page.selectOption('#historyPick', 'MOCK-CROW');
    const two = await secondTab(w), answer = await late(w.page, '**/api/history/**');
    await w.page.click('#history'); await answer.ready;
    await disconnect(two); await connect(w, 'code-b', two);
    await answer.release();
    for (const p of [w.page, two]) await nothingLeft(p, 'after the answer');
    assert.doesNotMatch(await text(w.page, 's1'), /demo_a/, 'the first tab still shows the first account');
  } },
  { name: 'M1 another account connected from another tab without disconnecting: the first tab lets go', async run(w) {
    await connect(w); await catalogue(w.page); await w.page.selectOption('#historyPick', 'MOCK-CROW');
    const two = await secondTab(w), answer = await late(w.page, '**/api/history/**');
    await w.page.click('#history'); await answer.ready;
    await signIn(w, 'code-b', two);
    await answer.release(); await until(w.page, 's1', /demo_b/);
    for (const p of [w.page, two]) await nothingLeft(p, 'after the answer');
  } },
  { name: 'M1 a page that is loading while another tab disconnects does not bring the account back', async run(w) {
    await ready(w); w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/); w.site.mock.fault = null;
    const two = await secondTab(w), answer = await late(w.page, '**/api/session', 1);
    await w.page.reload(); await answer.ready; await disconnect(two); await until(w.page, 's1', /Not connected/);
    // Nobody is left to correct this page if it believes the old answer.
    await two.close(); await answer.release(); await until(w.page, 's1', /Not connected/); await nothingLeft(w.page, 'after the answer');
  } },
  { name: 'M1 a page that is loading when the connection ends somewhere else does not bring the account back', async run(w) {
    await ready(w); w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/); w.site.mock.fault = null;
    const two = await secondTab(w), answer = await late(w.page, '**/api/session', 1);
    // Nobody presses Disconnect here. The other tab only finds out that there is no connection.
    await w.page.reload(); await answer.ready; await w.ctx.clearCookies(); await two.reload(); await until(two, 's1', /Not connected/);
    await two.close(); await answer.release(); await until(w.page, 's1', /Not connected/); await nothingLeft(w.page, 'after the answer');
  } },
  { name: 'M1 with browser storage blocked, disconnecting in one tab clears the other', async run(w) {
    await w.ctx.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
    await w.page.reload(); await connect(w); await catalogue(w.page); await history(w.page);
    const two = await secondTab(w); await disconnect(two);
    await until(w.page, 's1', /Not connected/); await nothingLeft(w.page, 'the first tab');
  } },
  { name: 'M1 an exercise list or a workout read back after disconnecting shows nothing', async run(w) {
    await connect(w);
    const list = await late(w.page, '**/api/templates**');
    await w.page.click('#catalogue'); await list.ready; await disconnect(w.page); await list.release(); await nothingLeft(w.page, 'exercise list');
    await w.page.unroute('**/api/templates**');
    await ready(w);
    const back = await late(w.page, '**/api/workouts/*');
    await w.page.click('#save'); await back.ready; await disconnect(w.page); await back.release(); await nothingLeft(w.page, 'read back');
    assert.equal(await passed(w.page, 's5'), false);
  } },
  { name: 'M1 a save that ends after disconnecting shows nothing, and is found by its own account', async run(w) {
    await ready(w);
    const g = gate(); w.site.mock.hold = (c) => (c.method === 'POST' ? g.wait() : undefined);
    await w.page.click('#save'); await g.reached;
    await disconnect(w.page); g.open(); w.site.mock.hold = null; await settle(w.page);
    await nothingLeft(w.page, 'after the save'); assert.doesNotMatch(await text(w.page, 'report'), /s4|s5|marker/);
    await connect(w, 'code-b'); assert.equal(await button(w.page, 'Check in Hevy').count(), 0);
    await disconnect(w.page); await connect(w); await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/);
    assert.equal(ours(w), 1); assert.equal(w.site.mock.posts().length, 1);
  } },
  { name: 'M2 saved without an id, and the check fails: it may be in Hevy, and is never called "not saved"', async run(w) {
    await ready(w); w.site.mock.fault = 'no_id'; await w.page.click('#save'); await until(w.page, 's4', /Pending verification/);
    w.site.mock.fault = null; w.site.skip(121_000);
    const unreadable = () => { w.site.mock.read = (c) => (c.path === '/v1/workouts' ? '<html>' : undefined); };
    for (const [what, set] of [['429', () => { w.site.mock.fault = 429; }], ['503', () => { w.site.mock.fault = 503; }], ['unreadable', unreadable]] as const) {
      set(); await button(w.page, 'Check in Hevy').click(); await settle(w.page);
      const s4 = await text(w.page, 's4');
      assert.doesNotMatch(s4, /nothing was (saved|sent)|not saved/i, what);
      assert.match(s4, /may already be in Hevy/, what); assert.match(s4, /do not save it again/i, what);
      assert.match(s4, /Pending verification/, what);
      assert.equal(await button(w.page, 'Save again').count(), 0, what);
      w.site.mock.fault = null; w.site.mock.read = null;
    }
    await w.page.reload(); await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/);
    assert.equal(ours(w), 1); assert.equal(w.site.mock.posts().length, 1);
  } },
  { name: 'M5 a new sign-in without pressing Disconnect does not pass step 6', async run(w) {
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    await signIn(w, 'code-a');
    assert.equal(await recover(w), false); assert.match(await text(w.page, 's6'), /press Disconnect/i);
  } },
  { name: 'M5 an expired connection and a new sign-in, without Disconnect, do not pass step 6', async run(w) {
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    w.site.skip(61 * 60_000); await w.page.reload(); await until(w.page, 's1', /Not connected/); await connect(w);
    assert.equal(await recover(w), false);
  } },
  { name: 'M5 Disconnect and the same account again pass step 6, and only for the last save', async run(w) {
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    await disconnect(w.page); await connect(w); assert.equal(await recover(w), true);
    await catalogue(w.page); await fill(w.page, '84'); await confirm(w.page); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    w.site.skip(61 * 60_000); await w.page.reload(); await until(w.page, 's1', /Not connected/); await connect(w);
    assert.equal(await recover(w), false, 'the Disconnect of the first save counted for the second');
  } },
  { name: 'privacy has to be confirmed again for every save', async run(w) {
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    await w.page.check('#private'); assert.match(await text(w.page, 'report'), /private_seen_in_hevy: yes/);
    await fill(w.page, '84'); await confirm(w.page); await w.page.click('#save');
    await w.page.waitForFunction(() => /Identical/.test(document.querySelector('#s5 [data-state]')!.textContent!) && !document.querySelector('#saveOut')!.textContent);
    for (let i = 0; i < 50 && ours(w) < 2; i++) await settle(w.page);
    assert.equal(await w.page.isChecked('#private'), false, 'still ticked for the second workout');
    assert.doesNotMatch(await text(w.page, 'report'), /private_seen_in_hevy: yes/);
  } },
  { name: 'step 6 compares the count with the list, and a count that fails changes nothing else', async run(w) {
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    await disconnect(w.page); w.site.mock.addLater(12, Math.floor(Date.now() / 1000) - 1700); await connect(w);
    assert.equal(await recover(w), true);
    assert.ok(w.site.mock.calls.some((c) => c.path === '/v1/workouts/count'), 'the count was never asked for');
    assert.match(await text(w.page, 's6'), /Hevy counts 13 workouts, and its list has 13/); assert.match(await text(w.page, 'report'), /workout_count: PASS/);
    w.site.mock.read = (c) => (c.path === '/v1/workouts/count' ? { workout_count: 12 } : undefined);
    assert.equal(await recover(w), true); assert.match(await text(w.page, 's6'), /Hevy counts 12 workouts, but its list has 13/); assert.match(await text(w.page, 'report'), /workout_count: FAIL/);
    w.site.mock.read = (c) => (c.path === '/v1/workouts/count' ? '<html>' : undefined);
    assert.equal(await recover(w), true, 'a count that cannot be read is not a failed recovery'); assert.match(await text(w.page, 'report'), /workout_count: not checked/);
    assert.equal(w.site.mock.posts().length, 1);
  } },
];
