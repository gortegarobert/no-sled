// Pictures of the three pages for a person to look at. Simulated Hevy, automated browser.
//   npx tsx scripts/shots.ts folder      after npm run build. CHANNEL=chrome for Chrome, WIDTH=390
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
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
await r.close(); await browser.close();
