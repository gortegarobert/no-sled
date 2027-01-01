// Automated Chrome against the real Worker code and a SIMULATED Hevy.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { startMock } from './mock-server.ts';

const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = await startMock();
const { mock, url } = server;
mock.history = [{ workout_id: 'w', workout_start_time: new Date(Date.now() - 5 * 86_400_000).toISOString(), exercise_template_id: 'MOCK-CROW', weight_kg: 62.5, reps: 8, set_type: 'normal' }];
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const errors: string[] = [];
let code = 'code-a';
await ctx.route('https://hevy.com/**', (route) => {
  const q = new URL(route.request().url()).searchParams;
  mock.used.clear();
  return route.fulfill({ status: 302, headers: { location: `${q.get('redirect_uri')}?${code === 'decline' ? 'error=access_denied' : `code=${code}`}&state=${q.get('state')}` } });
});
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error' && !/status of 4|status of 5/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
const state = (p: Page, id: string) => p.locator(`#${id} [data-state]`);
const until = async (p: Page, id: string, text: RegExp) => { await state(p, id).filter({ hasText: text }).waitFor({ timeout: 8000 }); };
const passed = (name: string) => console.log(`ok  ${name}`);

async function fill(p: Page, push = '78') {
  await p.selectOption('#division', 'MO'); await p.selectOption('#format', 'H');
  await p.fill('#level', '8'); await p.fill('#machine', 'gym a');
  await p.selectOption('#rpe', '8.5');
  for (const [id, v] of [['tIn', '12'], ['tStation', push], ['tOut', '12'], ['tRun', '167']]) await p.fill(`#${id}`, v!);
  await p.selectOption('#mapStation', 'MOCK-SLED');
  await p.click('#blockForm button[type=submit]');
  await p.check('#did');
}

await page.goto(`${url}/check`);
for (const width of [320, 390, 430]) {
  await page.setViewportSize({ width, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `overflow at ${width}`);
  const small = await page.evaluate(() => [...document.querySelectorAll('button,.button,select,input:not([type=checkbox])')].filter((e) => (e as HTMLElement).offsetParent && (e as HTMLElement).offsetHeight < 48).length);
  assert.equal(small, 0, `small targets at ${width}`);
  if (shots) await page.screenshot({ path: `${shots}/start-${width}.png`, fullPage: true });
}
await page.setViewportSize({ width: 390, height: 844 });
passed('no overflow and 48 px controls at 320, 390 and 430');

code = 'decline'; await page.click('#connect'); await page.locator('#notice', { hasText: 'declined' }).waitFor();
passed('declined consent is explained');
code = 'code-a'; await page.click('#connect'); await until(page, 's1', /Connected as demo_a/);
assert.equal(new URL(page.url()).search, '');
const visible = await page.evaluate(() => JSON.stringify([document.cookie, { ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML]));
assert.ok(!/DO-NOT-LEAK|user-a|__Host/.test(visible));
passed('connected; no token or user id visible to page scripts');

await page.click('#catalogue'); await until(page, 's2', /10 exercises/);
await page.selectOption('#historyPick', 'MOCK-CROW'); await page.click('#history'); await until(page, 's3', /1 set read/);
assert.match(await page.locator('#historyOut').innerText(), /37\.5 kg.*8 reps at 62\.5 kg/);
passed('catalogue and history');

await fill(page);
assert.match(await page.locator('#previewText').innerText(), /Treadmill Sled Push: 25 m, machine level 8, machine GYM-A, RPE 8\.5 in 1:18 \(in place of Sled Push; logged under "Sled Push"\)/);
if (shots) await page.screenshot({ path: `${shots}/preview-390.png`, fullPage: true });
await page.evaluate(() => { const b = document.getElementById('save') as HTMLButtonElement; b.click(); b.click(); });
await until(page, 's5', /Identical/);
assert.equal(mock.posts().length, 1);
passed('double tap sends one request; read back identical');

await page.click('#logout'); await until(page, 's1', /Not connected/);
await page.click('#connect'); await until(page, 's1', /Connected/);
for (const id of ['s2', 's3', 's4', 's5']) assert.match((await page.locator(`#${id}`).getAttribute('class')) ?? '', /pass/, `${id} keeps its mark`);
await page.click('#recover'); await until(page, 's6', /1 recovered, identical/);
if (shots) await page.screenshot({ path: `${shots}/done-390.png`, fullPage: true });
passed('recovered after disconnecting and reconnecting');

await page.click('#catalogue'); await until(page, 's2', /10 exercises/);
mock.fault = 'drop_after'; await fill(page, '80'); await page.click('#save'); await until(page, 's4', /Pending verification/);
await page.reload(); await page.getByRole('button', { name: 'Check in Hevy' }).waitFor();
mock.fault = null; await page.getByRole('button', { name: 'Check in Hevy' }).click(); await until(page, 's4', /Found in Hevy/);
assert.equal(mock.posts().length, 2);
passed('lost answer: pending survives a reload and is found without a second request');

await until(page, 's1', /Connected/); await page.click('#catalogue'); await until(page, 's2', /10 exercises/);
mock.fault = 'drop_before'; await fill(page, '81'); await page.click('#save'); await until(page, 's4', /Pending/);
mock.fault = null; await page.getByRole('button', { name: 'Check in Hevy' }).click();
await page.getByRole('button', { name: 'Save again' }).click(); await until(page, 's4', /Saved in Hevy/);
assert.equal(mock.workouts.length, 3);
passed('truly lost request: saved again only after a check and a tap');

await page.click('#catalogue'); await until(page, 's2', /10 exercises/); await fill(page, '82');
const before = mock.posts().length;
server.skip(61 * 60_000); await page.click('#save'); await until(page, 's4', /connection has ended/);
assert.equal(mock.posts().length, before);
passed('expired connection: nothing is sent and the athlete is told');

await page.goto(`${url}/`); await page.goto(`${url}/privacy`);
if (shots) await page.screenshot({ path: `${shots}/privacy-390.png`, fullPage: true });
assert.deepEqual(errors, []);
passed('no script or security-policy errors');
await browser.close(); server.close();
