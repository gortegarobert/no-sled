// Local only. Runs the real Worker code against a simulated Hevy. No real account is involved.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createApp, type Env } from '../src/worker/app.ts';
import { MockHevy } from '../test/mock-hevy.ts';

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript' };
export async function startMock(port = 0) {
  const mock = new MockHevy();
  let now = () => Date.now();
  const env: Env = {
    HEVY_CLIENT_ID: 'mock-client', HEVY_CLIENT_SECRET: mock.secret, SESSION_KEY: 'local-mock-key-'.repeat(4),
    ASSETS: { async fetch(req) {
      let p = new URL(req.url).pathname;
      if (p === '/') p = '/index.html'; else if (!/\.\w+$/.test(p)) p += '.html';
      if (!/^\/[\w.-]+$/.test(p)) return new Response('Not found', { status: 404 });
      try { return new Response(await readFile(`dist/public${p}`), { headers: { 'content-type': TYPES[p.split('.').pop()!] ?? 'text/plain' } }); } catch { return new Response('Not found', { status: 404 }); }
    } },
  };
  const app = createApp({ fetch: mock.fetch, now: () => now() });
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const r = await app(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: chunks.length ? Buffer.concat(chunks) : undefined }), env);
    res.statusCode = r.status;
    r.headers.forEach((v, k) => { if (k !== 'set-cookie') res.setHeader(k, v); });
    res.setHeader('set-cookie', r.headers.getSetCookie());
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  const { port: actual } = server.address() as { port: number };
  return { mock, url: `http://localhost:${actual}`, skip: (ms: number) => { const old = now; now = () => old() + ms; }, close: () => server.close() };
}
if (process.argv[1]?.endsWith('mock-server.ts')) console.log((await startMock(8787)).url);
