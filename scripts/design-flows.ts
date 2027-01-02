// The visual rules of docs/DESIGN.md that a browser can measure. They read the page and change nothing.
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { button, catalogue, connect, disconnect, history, preview, fill, ready, until, type Flow } from './flow.ts';

/** Runs in the page. The names that tsx adds to functions do not exist there. */
const inPage = <T>(p: Page, read: () => T) => p.evaluate(`(() => { const __name = (f) => f; return (${read})(); })()`) as Promise<Awaited<T>>;
const PAGES = ['/', '/race', '/check', '/privacy'];

/** Text under 4.5:1 against what is really behind it, small targets and text that does not fit. */
const measure = (p: Page) => inPage(p, () => {
  const rgb = (c: string) => { const m = c.match(/[\d.]+/g)!.map(Number); return { c: m.slice(0, 3), a: m[3] ?? 1 }; };
  const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
  const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };
  const behind = (e: Element | null): number[] => { for (; e; e = e.parentElement) { const b = rgb(getComputedStyle(e).backgroundColor); if (b.a === 1) return b.c; } return [255, 255, 255]; };
  const name = (e: Element) => `${e.tagName.toLowerCase()}#${e.id}.${e.className} "${(e.textContent ?? '').trim().slice(0, 30)}"`;
  const wrong: string[] = [];
  for (const e of document.querySelectorAll<HTMLElement>('body *')) {
    if (!e.getClientRects().length || e.closest('svg')) continue;
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) || e.matches('input,select');
    const r = ratio(rgb(getComputedStyle(e).color).c, behind(e));
    if (own && r < 4.5) wrong.push(`contrast ${r.toFixed(2)}: ${name(e)}`);
    // A link inside a sentence is as tall as its line. Everything else has to be easy to hit.
    const inline = e.matches('p:not(.row) a, li a, .small a');
    const target = e.matches('input[type=checkbox],input[type=radio]') ? e.closest('label')! : e;
    if (e.matches('a,button,select,input,summary') && !inline && target.getBoundingClientRect().height < 48) wrong.push(`target ${target.getBoundingClientRect().height}: ${name(e)}`);
    if (e.matches('input,select,button,.button')) {
      const edge = ratio(rgb(getComputedStyle(e).borderTopColor).c, behind(e.parentElement));
      if (edge < 3 && !e.matches('[type=checkbox]')) wrong.push(`edge ${edge.toFixed(2)}: ${name(e)}`);
    }
    if (own && !e.matches('select') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') wrong.push(`cut: ${name(e)}`);
  }
  if (document.documentElement.scrollWidth > innerWidth) wrong.push(`sideways scroll: ${document.documentElement.scrollWidth}`);
  return wrong;
});
export const clean = async (p: Page, where: string) => { const wrong = await measure(p); assert.ok(!wrong.length, `${where}: ${wrong.join('; ')}`); };
/** What the page says is next: the step with "Now", the step filled in the strip, and the filled buttons. */
const now = (p: Page) => inPage(p, () => {
  const volt = 'rgb(201, 255, 31)', amber = 'rgb(255, 178, 36)';
  const bg = (e: Element) => getComputedStyle(e).backgroundColor;
  return {
    steps: [...document.querySelectorAll<HTMLElement>('.step')].filter((s) => s.querySelector<HTMLElement>('.now')!.offsetParent).map((s) => s.id),
    strip: [...document.querySelectorAll('.strip a')].filter((a) => [volt, amber].includes(bg(a))).map((a) => a.textContent),
    filled: [...new Set([...document.querySelectorAll<HTMLElement>('.step button,.step .button')].filter((b) => b.offsetParent && bg(b) === volt).map((b) => b.closest('.step')!.id))],
  };
});
const at = async (p: Page, n: number, when: string) => {
  const x = await now(p);
  assert.deepEqual([x.steps, x.strip], [[`s${n}`], [String(n)]], when);
  assert.ok(x.filled.every((s) => s === `s${n}`), `${when}: main actions lit in ${x.filled}`);
};
/** How the save looks: the colour of its number, the sign before its state and whether the tape is there. */
const look = (p: Page) => inPage(p, () => {
  const s = document.querySelector('#s4')!, state = s.querySelector<HTMLElement>('.state')!;
  return { number: getComputedStyle(s.querySelector('.n')!).backgroundColor, sign: state.offsetParent ? getComputedStyle(state, '::before').content.replace(/["\s]/g, '') : '', tape: getComputedStyle(document.querySelector('.save')!).borderTopWidth };
});
const BONE = 'rgb(242, 238, 227)', AMBER = 'rgb(255, 178, 36)', RED = 'rgb(255, 106, 85)';

const strip4 = (p: Page) => p.locator('.strip a[href="#s4"]').evaluate((e) => getComputedStyle(e).backgroundColor);
const filled = (p: Page) => p.locator('.steps button:visible,.steps .button:visible').evaluateAll((all) => all.filter((b) => getComputedStyle(b).backgroundColor === 'rgb(201, 255, 31)').map((b) => b.textContent));

export const DESIGN: Flow[] = [
  { name: 'design: contrast, targets, edges and text that fits, on every page', async run(w) {
    for (const path of PAGES) {
      await w.page.goto(w.site.url + path); await clean(w.page, path);
      // A device with none of the condensed faces. Arial is on Windows, and Linux has one of the same widths.
      await w.page.evaluate(() => document.documentElement.style.setProperty('--display', 'Arial'));
      await clean(w.page, `${path} without the condensed faces`);
    }
    await w.page.goto(`${w.site.url}/check`);
    await connect(w); await catalogue(w.page); await history(w.page); await w.page.click('#matches summary'); await fill(w.page); await preview(w.page);
    await clean(w.page, 'with a preview open');
    await w.page.evaluate(() => document.body.style.setProperty('font-family', 'Verdana')); await clean(w.page, 'with a preview open and a wide face');
  } },
  { name: 'design: whatever has the keyboard is marked and not covered by the bars', async run(w) {
    await w.page.emulateMedia({ reducedMotion: 'reduce' });
    for (const path of PAGES) {
      await w.page.goto(w.site.url + path);
      const total = await w.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('a,button,input,select,summary')].filter((e) => e.offsetParent && !(e as HTMLButtonElement).disabled).length);
      for (let i = 0; i < total; i++) {
        await w.page.keyboard.press('Tab');
        const bad = await w.page.evaluate(() => {
          const e = document.activeElement as HTMLElement, s = getComputedStyle(e);
          if (e === document.body) return null;
          const r = e.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          const seen = hit && (e.contains(hit) || hit.contains(e));
          return s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 3 && seen ? null : `${e.tagName}#${e.id} "${e.textContent!.slice(0, 20)}" ${s.outlineStyle} ${s.outlineWidth}, over it: ${hit?.tagName}.${hit?.className}`;
        });
        assert.ok(!bad, `${path}: ${bad}`);
      }
    }
  } },
  { name: 'design: one step is next, and it is the right one', async run(w) {
    await until(w.page, 's1', /Not connected/); await at(w.page, 1, 'not connected');
    await connect(w); await at(w.page, 2, 'connected');
    await w.page.route('**/api/templates*', async (x) => { await new Promise((done) => setTimeout(done, 400)); await x.continue(); });
    await w.page.click('#catalogue'); await until(w.page, 's2', /Reading/);
    assert.equal(await w.page.locator('#catalogue').evaluate((e) => getComputedStyle(e).borderTopStyle), 'dashed', 'a button that is working looks disabled');
    await until(w.page, 's2', /10 exercises/); await at(w.page, 3, 'exercises read');
    // Step 3 can stay open, for somebody with no sets. Working in step 4 moves the mark there.
    await w.page.focus('#level'); await at(w.page, 4, 'writing the block');
    await fill(w.page); await preview(w.page); await at(w.page, 4, 'preview open');
    await w.page.locator('.to-preview').click(); await w.page.check('#did');
    await w.page.click('#save'); await until(w.page, 's5', /Identical/); await at(w.page, 3, 'saved, and step 3 still open');
    await history(w.page); await at(w.page, 6, 'saved and read back');
    await disconnect(w.page); await at(w.page, 1, 'disconnected'); await connect(w); await at(w.page, 6, 'back');
  } },
  { name: 'design: a save without an answer looks like neither a success nor a refusal', async run(w) {
    await ready(w); await w.page.click('#save'); await until(w.page, 's5', /Identical/);
    assert.deepEqual(await look(w.page), { number: BONE, sign: '✓', tape: '0px' });
    await fill(w.page, '84'); await preview(w.page); await w.page.check('#did');
    w.site.mock.fault = 'drop_after'; await w.page.click('#save'); await until(w.page, 's4', /Pending/);
    assert.deepEqual(await look(w.page), { number: AMBER, sign: '?', tape: '12px' }); await at(w.page, 4, 'pending');
    assert.deepEqual(await filled(w.page), ['Check in Hevy'], 'checking is the only main action');
    await w.shot('pending');
    // After a reload the step still says what happened to the save before. That must not be read as this one.
    await w.page.reload(); await button(w.page, 'Check in Hevy').waitFor();
    const again = await look(w.page);
    assert.deepEqual([again.number, again.tape], [AMBER, '12px']); assert.notEqual(again.sign, '✓'); await at(w.page, 4, 'pending after a reload');
    w.site.mock.fault = null; await button(w.page, 'Check in Hevy').click(); await until(w.page, 's4', /Found in Hevy/);
    assert.deepEqual(await look(w.page), { number: BONE, sign: '✓', tape: '0px' });
    await catalogue(w.page); await fill(w.page, '85'); await preview(w.page); await w.page.check('#did');
    w.site.mock.quota.workouts = 0; await w.page.click('#save'); await until(w.page, 's4', /limit/);
    assert.deepEqual(await look(w.page), { number: RED, sign: '✕', tape: '0px' });
    assert.deepEqual([await strip4(w.page), await filled(w.page)], [RED, ['See preview']]);
    await w.shot('refused');
  } },
  { name: 'design: figures keep their width', async run(w) {
    await w.page.goto(w.site.url);
    const widths = await w.page.evaluate(() => ['num', 'clock', 'lane-n'].map((c) => [...'0123456789'].map((d) => {
      const e = document.createElement('span'); e.className = c; e.style.cssText = 'position:absolute;width:auto'; e.textContent = d.repeat(8);
      (c === 'num' ? document.querySelector('.lane')! : document.body).append(e);
      const x = e.getBoundingClientRect().width; e.remove(); return Math.round(x * 10);
    })));
    for (const x of widths) assert.equal(new Set(x).size, 1, `digits of different widths: ${x}`);
  } },
];
