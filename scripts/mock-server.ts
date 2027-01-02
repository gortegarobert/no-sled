// Local only. Runs the real Worker code against a simulated Hevy. No real account is involved.
// The simulated sign-in page is a second local server, so no browser ever needs hevy.com.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { createApp, type Env } from '../src/worker/app.ts';
import { LocalLedger } from '../test/ledger.ts';
import { MockHevy } from '../test/mock-hevy.ts';

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript' };
const listen = async (s: Server, port = 0) => { await new Promise<void>((done) => s.listen(port, '127.0.0.1', done)); return (s.address() as AddressInfo).port; };

/** `realSignIn` keeps the production sign-in address. Only the test of the network guard uses it. */
export async function startMock({ port = 0, realSignIn = false } = {}) {
  const mock = new MockHevy();
  const site = { mock, consent: 'code-a' as 'code-a' | 'code-b' | 'decline', url: '', skip: (_ms: number) => {}, close: () => {}, withoutPermission: () => {} };
  let shift = 0;
  const now = () => Date.now() + shift;
  site.skip = (ms) => { shift += ms; };
  mock.now = now;

  // Answers at once, as if the athlete had tapped Allow or Deny on Hevy's page.
  const hevy = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (u.pathname !== '/oauth/authorize') { res.writeHead(404).end(); return; }
    mock.used.clear();
    const back = new URL(u.searchParams.get('redirect_uri')!);
    if (site.consent === 'decline') back.searchParams.set('error', 'access_denied'); else back.searchParams.set('code', site.consent);
    back.searchParams.set('state', u.searchParams.get('state')!);
    res.writeHead(302, { location: back.href }).end();
  });
  const authorizeUrl = realSignIn ? undefined : `http://127.0.0.1:${await listen(hevy)}/oauth/authorize`;

  const env: Env = {
    HEVY_CLIENT_ID: 'mock-client', HEVY_CLIENT_SECRET: mock.secret, SESSION_KEY: 'local-mock-key-'.repeat(4), HEVY_ADDS_EXERCISES: 'yes',
    ASSETS: { async fetch(req) {
      let p = new URL(req.url).pathname;
      if (p === '/') p = '/index.html'; else if (!/\.\w+$/.test(p)) p += '.html';
      if (!/^\/[\w.-]+$/.test(p)) return new Response('Not found', { status: 404 });
      try { return new Response(await readFile(`dist/public${p}`), { headers: { 'content-type': TYPES[p.split('.').pop()!] ?? 'text/plain' } }); } catch { return new Response('Not found', { status: 404 }); }
    } },
    LEDGER: new LocalLedger(),
  };
  /** As it is today in production: the Hevy app cannot add exercises. */
  site.withoutPermission = () => { delete env.HEVY_ADDS_EXERCISES; };
  const app = createApp({ fetch: mock.fetch, now, authorizeUrl });
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const r = await app(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: chunks.length ? Buffer.concat(chunks) : undefined }), env);
    res.statusCode = r.status;
    r.headers.forEach((v, k) => { if (k !== 'set-cookie') res.setHeader(k, v); });
    res.setHeader('set-cookie', r.headers.getSetCookie());
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  site.url = `http://localhost:${await listen(server, port)}`;
  site.close = () => { for (const s of [server, hevy]) { s.close(); s.closeAllConnections(); } };
  return site;
}
export type Site = Awaited<ReturnType<typeof startMock>>;
if (process.argv[1]?.endsWith('mock-server.ts')) console.log((await startMock({ port: 8787 })).url);
