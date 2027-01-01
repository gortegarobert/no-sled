// The findings of the external audit that only show in a browser. Each flow failed on commit
// 9cdf8e9, except those marked "guard".
import assert from 'node:assert/strict';
import { button, catalogue, confirm, connect, disconnect, fill, history, passed, preview, ready, stored, until, type Flow, type World } from './flow.ts';

const ours = (w: World) => w.site.mock.workouts.filter((x) => String(x.title).startsWith('No Sled')).length;
/** Press whatever an impatient athlete could press after a lost answer. */
async function insist(w: World) {
  await button(w.page, 'Check in Hevy').click();
  await w.page.waitForTimeout(400);
  const again = button(w.page, 'Save again');
  if (await again.count()) { await again.click(); await w.page.waitForTimeout(400); }
}
const TRAINING = /GYM-A|gym a|62\.5|1:18|2:47|"splits"|"stations"|"machine"|MOCK-/;
const visible = (w: World) => w.page.evaluate(() => [document.querySelector('main')!.innerText, ...[...document.querySelectorAll('input')].map((i) => i.value)].join('\n'));
const FIELDS = { division: 'MO', format: 'H', option: 'tsp', work: '25', level: '8', rpe: '8.5', tIn: '12', tStation: '82', tOut: '12', tRun: '167', mapStation: 'MOCK-SLED', mapRun: 'MOCK-RUN' };
const fields = (w: World) => w.page.evaluate((ids) => Object.fromEntries(ids.map((i) => [i, (document.getElementById(i) as HTMLInputElement).value])), Object.keys(FIELDS));

export const AUDIT: Flow[] = [
  { name: 'A1 lost answer and 30 later workouts: found, never saved twice', async run(w) {
    await ready(w); w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/);
    w.site.mock.fault = null; w.site.mock.addLater(30, Math.floor(Date.now() / 1000) - 1700);
    await insist(w);
    assert.equal(ours(w), 1, 'workouts in Hevy');
    await until(w.page, 's4', /Found in Hevy/);
  } },
  { name: 'A1 lost answer and a description cut by Hevy: never saved twice', async run(w) {
    await ready(w); Object.assign(w.site.mock, { fault: 'drop_after', descriptionLimit: 120 });
    await w.page.click('#save'); await until(w.page, 's4', /Pending/);
    w.site.mock.fault = null; await insist(w);
    assert.equal(ours(w), 1, 'workouts in Hevy');
    await until(w.page, 's4', /Found in Hevy/); await until(w.page, 's5', /something changed/);
  } },
  { name: 'A1 the same block saved from two tabs at once is one workout', async run(w) {
    await connect(w);
    const two = await w.ctx.newPage(); await two.goto(`${w.site.url}/check`); await until(two, 's1', /Connected/);
    const when = await w.page.inputValue('#when');
    for (const p of [w.page, two]) { await catalogue(p); await p.fill('#when', when); await fill(p); await confirm(p); }
    w.site.mock.latency = 300;
    await Promise.all([w.page.click('#save'), two.click('#save')]);
    await w.page.waitForTimeout(900);
    assert.equal(ours(w), 1, 'workouts in Hevy');
  } },
  { name: 'A1 guard: reloading while the save is on its way keeps one workout', async run(w) {
    await ready(w); w.site.mock.latency = 800; await w.page.click('#save'); await w.page.waitForTimeout(150);
    await w.page.reload(); await w.page.waitForTimeout(900);
    await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/);
    assert.equal(ours(w), 1);
  } },
  { name: 'M1 disconnecting removes training data from the page and from storage', async run(w) {
    await ready(w); await history(w.page); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    // A second block, previewed and not sent, is on the page too.
    await fill(w.page, '84'); await preview(w.page);
    assert.match(await visible(w), TRAINING);
    await disconnect(w.page);
    assert.doesNotMatch(await visible(w), TRAINING);
    assert.doesNotMatch(await stored(w.page), TRAINING); assert.doesNotMatch(await stored(w.page), /history_|catalogue|matches/);
    await w.page.reload(); await until(w.page, 's1', /Not connected/);
    assert.doesNotMatch(await visible(w), TRAINING);
  } },
  { name: 'M1 a second account inherits nothing from the first', async run(w) {
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/); await disconnect(w.page);
    await connect(w, 'code-b');
    for (const id of ['s2', 's3', 's4', 's5', 's6']) assert.equal(await passed(w.page, id), false, `${id} came from the first account`);
    assert.doesNotMatch(await w.page.locator('#report').innerText(), /s[2-6]:|verify|marker/);
  } },
  { name: 'M1 an unresolved save is offered only to its own account', async run(w) {
    await ready(w); w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/); w.site.mock.fault = null;
    await disconnect(w.page); assert.equal(await button(w.page, 'Check in Hevy').count(), 0, 'shown while disconnected');
    await connect(w, 'code-b'); assert.equal(await button(w.page, 'Check in Hevy').count(), 0, 'shown to another account');
    await disconnect(w.page); await connect(w); await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/);
    assert.equal(ours(w), 1);
  } },
  { name: 'M2 saved, but the answer was null: pending, not "nothing was sent"', async run(w) {
    await ready(w); w.site.mock.fault = 'null_body'; await w.page.click('#save'); await until(w.page, 's4', /Pending verification/);
    w.site.mock.fault = null; await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/);
    assert.equal(ours(w), 1);
  } },
  { name: 'M3 12.5 repetitions are stopped in the form, 12 are not', async run(w) {
    await connect(w); await catalogue(w.page); await fill(w.page);
    await w.page.selectOption('#option', 'dsq'); await w.page.fill('#load', '20');
    await w.page.fill('#work', '12.5'); await w.page.click('#blockForm button[type=submit]'); await w.page.waitForTimeout(150);
    assert.equal(await w.page.locator('#preview').isVisible(), false, '12.5 repetitions reached the preview');
    await w.page.fill('#work', '12'); await preview(w.page);
    assert.match(await w.page.locator('#previewText').innerText(), /Dumbbell Squat: 12 reps/);
  } },
  { name: 'M4 after an expired connection the form and preview come back, and nothing is saved alone', async run(w) {
    await ready(w, '82');
    const before = await w.page.locator('#previewText').innerText();
    w.site.skip(61 * 60_000); await w.page.click('#save'); await until(w.page, 's4', /connection has ended/);
    await connect(w);
    for (const step of ['after connecting', 'after a reload']) {
      assert.deepEqual(await fields(w), FIELDS, step);
      assert.equal((await w.page.inputValue('#machine')).toLowerCase(), 'gym a', step);
      assert.equal(await w.page.locator('#previewText').innerText(), before, step);
      assert.equal(await w.page.isChecked('#did'), false, step); assert.equal(await w.page.isDisabled('#save'), true, step);
      await w.page.reload(); await until(w.page, 's1', /Connected/);
    }
    assert.equal(w.site.mock.posts().length, 0);
    await w.page.check('#did'); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    assert.equal(ours(w), 1);
  } },
  { name: 'M4 guard: another account cannot see the unsent form', async run(w) {
    await ready(w, '82'); w.site.skip(61 * 60_000); await w.page.click('#save'); await until(w.page, 's4', /connection has ended/);
    await connect(w, 'code-b');
    assert.equal(await w.page.inputValue('#tStation'), ''); assert.equal(await w.page.locator('#preview').isVisible(), false);
    assert.doesNotMatch(await visible(w), TRAINING);
  } },
  { name: 'M5 recovery passes only after a new sign-in with the same account', async run(w) {
    const recover = async () => { await w.page.click('#recover'); await w.page.waitForTimeout(400); return passed(w.page, 's6'); };
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    assert.equal(await recover(), false, 'same connection');
    await w.page.reload(); await until(w.page, 's1', /Connected/); assert.equal(await recover(), false, 'after a reload');
    await disconnect(w.page); await connect(w, 'code-b'); assert.equal(await recover(), false, 'another account');
    await disconnect(w.page); await connect(w); assert.equal(await recover(), true, 'the same account, connected again');
  } },
  { name: 'guard: with browser storage blocked, saving and checking still work', async run(w) {
    await w.ctx.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }));
    await w.page.reload(); await ready(w); w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/);
    w.site.mock.fault = null; await button(w.page, 'Check in Hevy').click(); await until(w.page, 's5', /Identical/);
    assert.equal(ours(w), 1);
  } },
  { name: 'B4 a request limit is not promised to end in five minutes', async run(w) {
    await ready(w); w.site.mock.quota.workouts = 0; await w.page.click('#save'); await until(w.page, 's4', /limit|too many/);
    const text = await w.page.locator('#s4 [data-state]').innerText();
    assert.doesNotMatch(text, /Wait five minutes/); assert.match(text, /24 hours/);
  } },
  { name: 'A3 a block without its level can be saved, and says it cannot be compared yet', async run(w) {
    await connect(w); await catalogue(w.page); await fill(w.page); await w.page.fill('#level', ''); await preview(w.page);
    assert.match(await w.page.locator('#preview').innerText(), /cannot be compared yet.*machine level/is);
    await w.page.check('#did'); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
  } },
];
