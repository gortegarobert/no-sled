// A real Chrome or Edge against the real Worker code and a SIMULATED Hevy.
// Every flow runs in its own browser profile and its own simulated Hevy, once per screen width.
//   CHROME=/path/to/browser   use this executable
//   CHANNEL=msedge            force Edge (or chrome)
//   WIDTHS=390                run at these widths only
//   ONLY=M4,A1                run only the flows whose name contains one of these
//   SHOTS=folder              save screenshots
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync } from 'node:fs';
import { chromium, type Browser } from 'playwright';
import { startMock } from './mock-server.ts';
import { open, type Flow } from './flow.ts';
import { FLOWS } from './flows.ts';
import { AUDIT } from './audit-flows.ts';
import { REAUDIT } from './reaudit-flows.ts';
import { REAUDIT2 } from './reaudit2-flows.ts';
import { DESIGN } from './design-flows.ts';
import { RACE } from './race-flows.ts';
import { CORE } from './core-flows.ts';

const WIDTHS = (process.env.WIDTHS ?? '320,390,430').split(',').map(Number);

// Anything that is not this computer goes to a local proxy that refuses it and writes it down.
// It also sees what page events miss, such as a connection the browser opens in advance.
const outside: string[] = [];
const wall = createServer((req, res) => { outside.push(new URL(req.url!).host); res.writeHead(403).end(); });
wall.on('connect', (req, socket) => { outside.push(req.url!); socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
await new Promise<void>((done) => wall.listen(0, '127.0.0.1', done));
const proxy = { server: `http://127.0.0.1:${(wall.address() as AddressInfo).port}`, bypass: 'localhost,127.0.0.1' };
const toHevy = () => outside.filter((h) => /(^|\.)(hevy|hevyapp)\.com(:|$)/.test(h));

async function launch(): Promise<{ browser: Browser; which: string }> {
  const { CHROME, CHANNEL } = process.env;
  const choices = CHROME ? [{ executablePath: CHROME }] : CHANNEL ? [{ channel: CHANNEL }] : [{ channel: 'chrome' }, { channel: 'msedge' }, { executablePath: '/usr/bin/google-chrome' }, { executablePath: '/usr/bin/chromium' }];
  for (const c of choices) {
    try { return { browser: await chromium.launch({ ...c, proxy }), which: Object.values(c)[0]! }; } catch { /* not installed: try the next one */ }
  }
  throw new Error('No Chrome or Edge found. Set CHROME to the path of its executable.');
}

if (process.env.SHOTS) mkdirSync(process.env.SHOTS, { recursive: true });
const { browser, which } = await launch();
const ua = await (await browser.newPage()).evaluate(() => navigator.userAgent);
console.log(`Browser: ${/Edg\//.test(ua) ? 'Microsoft Edge' : 'Chrome'} ${browser.version()} (${which}) on ${process.platform} ${process.arch}. Hevy: simulated.`);

const only = process.env.ONLY?.split(',');
const flows = [...FLOWS, ...AUDIT, ...REAUDIT, ...REAUDIT2, ...DESIGN, ...RACE, ...CORE].filter((f) => !only || only.some((o) => f.name.includes(o)));
const failures: string[] = [];
async function run(f: Flow, width: number) {
  const w = await open(browser, width);
  const before = toHevy().length;
  try {
    await f.run(w);
    assert.deepEqual(w.errors, [], 'script or security-policy errors');
    assert.equal(toHevy().length, before, `the browser tried to reach ${toHevy().slice(before).join(', ')}`);
    console.log(`ok    ${width}  ${f.name}`);
  } catch (e) {
    failures.push(`${width}  ${f.name}`);
    console.log(`FAIL  ${width}  ${f.name}\n        ${String(e instanceof Error ? `${e.name}: ${e.message}` : e).split('\n').slice(0, 3).join('\n        ')}`);
  }
  await w.close();
}
for (const width of WIDTHS) for (const f of flows) await run(f, width);

// Proof that the guard works: with the production sign-in address, the attempt is seen and refused.
if (!only) {
  const w = await open(browser, 390, await startMock({ realSignIn: true }));
  await w.page.click('#connect').catch(() => {});
  for (let i = 0; i < 40 && !toHevy().length; i++) await w.page.waitForTimeout(50);
  const caught = toHevy().length > 0;
  if (!caught) failures.push('network guard');
  console.log(`${caught ? 'ok  ' : 'FAIL'}       network guard: a visit to the real hevy.com is refused and detected`);
  await w.close();
}
await browser.close(); wall.close(); wall.closeAllConnections();
const total = flows.length * WIDTHS.length + (only ? 0 : 1);
console.log(`\n${total - failures.length} of ${total} passed at ${WIDTHS.join(', ')} px.`);
if (failures.length) process.exitCode = 1;
