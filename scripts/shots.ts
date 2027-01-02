// Pictures of the pages for a person to look at. Simulated Hevy, automated browser.
//   npx tsx scripts/shots.ts folder      after npm run build. CHANNEL=chrome for Chrome, WIDTH=390
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import { AFTER } from '../src/web/example.ts';
import { confirmed, earlier, planned, run, see, signIn } from './race-flows.ts';
import { catalogue, confirm, connect, fill, history, open, ready, until } from './flow.ts';

const folder = process.argv[2] ?? 'shots', width = Number(process.env.WIDTH ?? 390);
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'msedge' });
// Twice the pixels, as on a phone.
const sharp = new Proxy(browser, { get: (b, k) => k === 'newContext' ? (o: object) => b.newContext({ ...o, deviceScaleFactor: 2 }) : Reflect.get(b, k) });
const w = await open(sharp, width), p = w.page;
await p.emulateMedia({ reducedMotion: 'reduce' });
const screen = (name: string) => p.screenshot({ path: `${folder}/${name}.png` });
/** The page in one piece. The window grows to fit it, so the action bar stays where it belongs. */
async function whole(name: string) {
  await p.setViewportSize({ width, height: await p.evaluate(() => document.documentElement.scrollHeight) });
  await screen(name); await p.setViewportSize({ width, height: 844 });
}
const top = (q: Page, id: string) => q.evaluate((x) => document.querySelector(x)!.scrollIntoView(), id);

await p.goto(w.site.url); await screen('1-home-first-screen'); await whole('2-home-whole');
await p.goto(`${w.site.url}/check`); await until(p, 's1', /Not connected/); await screen('3-check-start'); await whole('4-check-whole');
await connect(w); await screen('5-check-connected');
await catalogue(p); await history(p); await fill(p); await top(p, '#s4'); await screen('6-check-form');
await confirm(p); await top(p, '#preview'); await screen('7-check-preview');
w.site.mock.fault = 'drop_after'; await p.click('#save'); await until(p, 's4', /Pending/); await p.evaluate(() => document.querySelector('.save')!.scrollIntoView({ block: 'center' })); await screen('8-check-save-pending');
await p.goto(`${w.site.url}/privacy`); await screen('9-privacy-first-screen'); await whole('10-privacy-whole');
await w.close();
const r = await open(sharp, width);
await r.page.emulateMedia({ reducedMotion: 'reduce' });
await ready(r); r.site.mock.quota.workouts = 0; await r.page.click('#save'); await until(r.page, 's4', /limit/); await top(r.page, '#s4');
await r.page.screenshot({ path: `${folder}/11-check-save-refused.png` });
await r.close();

// The product: demo, plan, race and result. The clock of the page is moved, so the times are real ones.
const s = await open(sharp, width), q = s.page;
await q.emulateMedia({ reducedMotion: 'reduce' });
const shot = (name: string) => q.screenshot({ path: `${folder}/${name}.png` });
const all = async (name: string) => { await q.setViewportSize({ width, height: await q.evaluate(() => document.documentElement.scrollHeight) }); await shot(name); await q.setViewportSize({ width, height: 844 }); };
await q.goto(s.site.url); await top(q, '#demo'); await shot('12-demo-1-plan');
for (const n of ['2-race', '3-cost', '4-next']) { await q.click('#demoNext'); await shot(`13-demo-${n}`); }
earlier(s); await planned(s); await top(q, '#app'); await shot('14-plan-first-screen'); await all('15-plan-whole');
await q.check('#minutes-30'); await top(q, '#thePlan'); await shot('16-plan-does-not-fit'); await q.check('#minutes-60');
await q.click('#start'); await run(s, AFTER.splits.slice(0, 6)); await s.ctx.clock.fastForward(42_000); await q.waitForTimeout(300); await shot('17-race-station');
await q.click('#pause'); await shot('18-race-paused'); await q.click('#next'); await s.ctx.clock.fastForward((AFTER.splits[6]! - 42) * 1000); await q.click('#next'); await run(s, AFTER.splits.slice(7));
await see(q, 'Your result', 'h1'); await shot('19-result-first-screen'); await all('19a-result-without-account'); await q.click('#seeCompared'); await all('19b-result-without-account-example'); await q.evaluate(() => document.querySelector('#seeCompared')!.scrollIntoView({ block: 'start' })); await shot('19c-result-example-screen'); await q.click('#seeCompared'); await signIn(s); await see(q, 'Your biggest loss', '#cost'); await top(q, '#app'); await shot('20-result-compared'); await all('21-result-whole');
await confirmed(s); await see(q, 'every value is the same'); await top(q, '#saving'); await shot('22-result-saved');
await q.click('#toHistory'); await see(q, 'Biggest loss'); await top(q, '#app'); await all('23-history');
await s.close();

// The routine, without the permission to add exercises: what to add by hand. Then a station without its exercise, every station chosen, created, and one that Hevy did not keep whole.
const t = await open(sharp, width), u = t.page;
await u.emulateMedia({ reducedMotion: 'reduce' });
/** Only the routine, in one piece. */
const routine = async (name: string) => { await u.setViewportSize({ width, height: await u.evaluate(() => document.documentElement.scrollHeight) }); await u.locator('#routine').screenshot({ path: `${folder}/${name}.png` }); await u.setViewportSize({ width, height: 844 }); };
t.site.withoutPermission(); await planned(t); await u.check('#format-F'); await u.check('#minutes-90'); await signIn(t, 'code-a', '#routine a'); await u.click('#prepare'); await see(u, 'This is what will be created'); await routine('28-routine-add-by-hand');
t.site.mock.hasOwn(); await u.click('#rereadExercises'); await see(u, '16 exercises, in this order'); await u.locator('#picks summary').click(); await u.selectOption('#pick-tsp', '');
await top(u, '#routine'); await u.screenshot({ path: `${folder}/24-routine-station-missing.png` }); await routine('24a-routine-station-missing-whole');
await u.selectOption('#pick-tsp', 'own-1'); await u.locator('#routineNotes summary').click(); await routine('25-routine-complete-before-saving');
await u.check('#tick-routine'); await u.click('#saveRoutine'); await see(u, 'exercises are there, in order'); await routine('26-routine-read-back');
await u.click('#closeRoutine'); await u.click('#prepare'); await u.check('#tick-routine');
t.site.mock.read = (c, x) => (/^\/v1\/routines\/./.test(c.path) ? { routine: { ...x.routine, exercises: x.routine.exercises.filter((e: any) => !['MOCK-SKI', 'own-1', 'MOCK-ROW'].includes(e.exercise_template_id)) } } : undefined);
await u.click('#saveRoutine'); await see(u, 'Hevy did not keep'); await routine('27-routine-hevy-did-not-keep');
await t.close();

// With the permission: what will be added is said first, and then the routine has everything.
const n = await open(sharp, width), v = n.page;
const asOne = async (name: string) => { await v.setViewportSize({ width, height: await v.evaluate(() => document.documentElement.scrollHeight) }); await v.locator('#routine').screenshot({ path: `${folder}/${name}.png` }); await v.setViewportSize({ width, height: 844 }); };
await planned(n); await v.check('#format-F'); await v.check('#minutes-90'); await signIn(n, 'code-a', '#routine a'); await v.click('#prepare'); await see(v, 'are added to your own list'); await asOne('29-routine-exercises-to-add');
await v.check('#tick-routine'); await v.click('#saveRoutine'); await see(v, 'all 16 exercises are there, in order'); await asOne('30-routine-with-exercises-added');
await n.close();

// A session that does not know the gear: what it assumes, and each exercise and load to check.
const g = await open(sharp, width), h = g.page; g.site.mock.catalogue = [...g.site.mock.catalogue, { id: 'MOCK-GOB', title: 'Goblet Squat', type: 'weight_reps' }, { id: 'MOCK-DWL', title: 'Walking Lunge (Dumbbell)', type: 'short_distance_weight' }];
await h.goto(`${g.site.url}/race`); await h.selectOption('#division', 'MO'); await h.check('#format-F'); await signIn(g, 'code-a', '#routine a'); await h.click('#prepare'); await see(h, 'Check before you save');
await h.setViewportSize({ width, height: await h.evaluate(() => document.documentElement.scrollHeight) }); await h.locator('#routine').screenshot({ path: `${folder}/31-routine-gear-not-known.png` });
await g.close(); await browser.close();
