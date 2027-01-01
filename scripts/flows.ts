import assert from 'node:assert/strict';
import { button, catalogue, confirm, connect, disconnect, fill, history, passed, ready, until, type Flow } from './flow.ts';

export const FLOWS: Flow[] = [
  { name: 'no overflow and 48 px controls, on every page', async run({ page, site, width, shot }) {
    for (const path of ['/race', '/check', '/privacy', '/']) {
      await page.goto(site.url + path);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `overflow on ${path}`);
      const small = await page.evaluate(() => [...document.querySelectorAll('button,.button,select,input:not([type=checkbox]):not([type=radio])')].filter((e) => (e as HTMLElement).offsetParent && (e as HTMLElement).offsetHeight < 48).length);
      assert.equal(small, 0, `small targets on ${path}`);
      await shot(path === '/' ? 'home' : path.slice(1));
    }
  } },
  { name: 'declined consent is explained', async run(w) {
    w.site.consent = 'decline';
    await w.page.click('#connect'); await w.page.locator('#notice', { hasText: 'declined' }).waitFor();
  } },
  { name: 'connected: no token or user id visible to page scripts', async run(w) {
    await connect(w);
    assert.equal(new URL(w.page.url()).search, '');
    const visible = await w.page.evaluate(() => JSON.stringify([document.cookie, { ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML]));
    assert.ok(!/DO-NOT-LEAK|user-a|__Host/.test(visible));
  } },
  { name: 'exercise list and history', async run(w) {
    await connect(w); await catalogue(w.page); await history(w.page);
    assert.match(await w.page.locator('#historyOut').innerText(), /37\.5 kg.*8 reps at 62\.5 kg/);
  } },
  { name: 'double tap sends one request; read back identical', async run(w) {
    await ready(w);
    assert.match(await w.page.locator('#previewText').innerText(), /Treadmill Sled Push: 25 m, machine level 8, machine GYM-A, RPE 8\.5 in 1:18 \(in place of Sled Push; logged under "Sled Push"\)/);
    await w.shot('preview');
    await w.page.evaluate(() => { const b = document.getElementById('save') as HTMLButtonElement; b.click(); b.click(); });
    await until(w.page, 's5', /Identical/);
    assert.equal(w.site.mock.posts().length, 1);
  } },
  { name: 'recovered after disconnecting and reconnecting', async run(w) {
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    await disconnect(w.page); await connect(w);
    for (const id of ['s2', 's4', 's5']) assert.ok(await passed(w.page, id), `${id} keeps its mark`);
    await w.page.click('#recover'); await until(w.page, 's6', /1 recovered, identical/);
    await w.shot('done');
  } },
  { name: 'lost answer: pending survives a reload and is found without a second request', async run(w) {
    await ready(w, '80');
    w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending verification/);
    await w.page.reload(); await button(w.page, 'Check in Hevy').waitFor();
    w.site.mock.fault = null; await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/);
    assert.equal(w.site.mock.posts().length, 1);
  } },
  { name: 'truly lost request: saved again only after a check and a tap', async run(w) {
    await ready(w, '81');
    w.site.mock.fault = 'drop_before'; await w.page.click('#save'); await until(w.page, 's4', /Pending/);
    assert.equal(await button(w.page, 'Save again').count(), 0);
    w.site.mock.fault = null; await button(w.page, 'Check in Hevy').click();
    await w.page.locator('#saveOut', { hasText: 'could still arrive' }).waitFor();
    assert.equal(await button(w.page, 'Save again').count(), 0, 'offered too early');
    w.site.skip(3 * 60_000); await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Not in Hevy/);
    await button(w.page, 'Save again').click(); await until(w.page, 's4', /Saved in Hevy/);
    assert.equal(w.site.mock.workouts.length, 1);
  } },
  { name: 'expired connection: nothing is sent and the athlete is told', async run(w) {
    await ready(w, '82');
    w.site.skip(61 * 60_000); await w.page.click('#save'); await until(w.page, 's4', /connection has ended/);
    assert.equal(w.site.mock.posts().length, 0);
  } },
  { name: 'two sessions in a row are both saved', async run(w) {
    await ready(w, '83'); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    await fill(w.page, '84'); await confirm(w.page); await w.page.click('#save');
    await until(w.page, 's5', /Identical/);
    for (let i = 0; i < 50 && w.site.mock.workouts.length < 2; i++) await w.page.waitForTimeout(50);
    assert.equal(w.site.mock.workouts.length, 2);
  } },
];
