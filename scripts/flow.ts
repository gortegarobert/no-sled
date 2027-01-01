import assert from 'node:assert/strict';
import type { Browser, BrowserContext, Page } from 'playwright';
import { startMock, type Site } from './mock-server.ts';

export interface World { site: Site; ctx: BrowserContext; page: Page; errors: string[]; width: number; shot(name: string): Promise<void>; close(): Promise<void> }
export interface Flow { name: string; run(w: World): Promise<void> }

export async function open(browser: Browser, width: number, site?: Site): Promise<World> {
  const s = site ?? (await startMock());
  s.mock.history = [{ workout_id: 'w', workout_start_time: new Date(Date.now() - 5 * 86_400_000).toISOString(), exercise_template_id: 'MOCK-CROW', weight_kg: 62.5, reps: 8, set_type: 'normal' }];
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
  ctx.setDefaultTimeout(5000);
  const errors: string[] = [];
  ctx.on('page', (p) => {
    p.on('console', (m) => { if (m.type() === 'error' && !/status of 4|status of 5/.test(m.text())) errors.push(m.text()); });
    p.on('pageerror', (e) => errors.push(String(e)));
  });
  const page = await ctx.newPage();
  await page.goto(`${s.url}/check`);
  return {
    site: s, ctx, page, errors, width,
    async shot(name) { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}.png`, fullPage: true }); },
    async close() { await ctx.close(); s.close(); },
  };
}

/** Waits until a step shows this text. If it never does, the failure says what it showed instead. */
export async function until(p: Page, id: string, text: RegExp) {
  const state = p.locator(`#${id} [data-state]`);
  try { await state.filter({ hasText: text }).waitFor(); } catch { assert.fail(`${id} never said ${text}. It says "${await state.textContent()}"`); }
}
export const passed = async (p: Page, id: string) => /\bpass\b/.test((await p.locator(`#${id}`).getAttribute('class')) ?? '');
export const stored = (p: Page) => p.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));

export async function connect(w: World, who: Site['consent'] = 'code-a', p = w.page) {
  w.site.consent = who;
  await p.click('#connect');
  await until(p, 's1', who === 'code-b' ? /Connected as demo_b/ : /Connected as demo_a/);
}
export const disconnect = async (p: Page) => { await p.click('#logout'); await until(p, 's1', /Not connected/); };
export const catalogue = async (p: Page) => { await p.click('#catalogue'); await until(p, 's2', /10 exercises/); };
export async function history(p: Page) { await p.selectOption('#historyPick', 'MOCK-CROW'); await p.click('#history'); await until(p, 's3', /1 set read/); }

export async function fill(p: Page, push = '78') {
  await p.selectOption('#division', 'MO'); await p.selectOption('#format', 'H');
  await p.fill('#level', '8'); await p.fill('#machine', 'gym a');
  await p.selectOption('#rpe', '8.5');
  for (const [id, v] of [['tIn', '12'], ['tStation', push], ['tOut', '12'], ['tRun', '167']]) await p.fill(`#${id}`, v!);
  await p.selectOption('#mapStation', 'MOCK-SLED');
}
export async function preview(p: Page) { await p.click('#blockForm button[type=submit]'); await p.locator('#preview').waitFor(); }
export async function confirm(p: Page) { await preview(p); await p.check('#did'); }
/** Connected, with the exercise list read and a block ready to save. */
export async function ready(w: World, push?: string) { await connect(w); await catalogue(w.page); await fill(w.page, push); await confirm(w.page); }
export const button = (p: Page, name: string) => p.getByRole('button', { name });
