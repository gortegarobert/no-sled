import { build } from 'esbuild';
import { mkdir, readFile, rm, writeFile, readdir } from 'node:fs/promises';

import { execFileSync } from 'node:child_process';

const out = 'dist/public';
// Which code this is. The page shows it, because for a while after a deploy Cloudflare serves the one before too.
const commit = () => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return 'local'; } };
const define = { VERSION: JSON.stringify((process.env.WORKERS_CI_COMMIT_SHA || commit()).trim().slice(0, 7)) };
await rm('dist', { recursive: true, force: true });
await mkdir(out, { recursive: true });
const { contact } = JSON.parse(await readFile('site.json', 'utf8'));
if (!contact) console.warn('site.json: no contact address yet. Required before anyone else connects.');
await build({ entryPoints: ['src/web/check.ts', 'src/web/race.ts', 'src/web/home.ts'], bundle: true, format: 'esm', target: 'es2022', minify: true, outdir: out, define });
await build({ entryPoints: ['src/worker/index.ts'], bundle: true, format: 'esm', target: 'es2022', outfile: 'dist/worker.js', external: ['cloudflare:workers'], define });
const safe = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
// The example of the home page is calculated here by the engine, so the page only moves through it.
const { outputFiles } = await build({ entryPoints: ['src/web/example.ts'], bundle: true, format: 'esm', target: 'es2022', write: false });
const { fill } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
const values = { ...fill(), CONTACT: safe(contact || 'address pending') };
const filled = (text) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => { if (!(name in values)) throw new Error(`Nothing to put in {{${name}}}`); return values[name]; });
for (const f of await readdir('src/web')) {
  if (!/\.(html|css)$/.test(f)) continue;
  await writeFile(`${out}/${f}`, filled(await readFile(`src/web/${f}`, 'utf8')));
}
// Every component of docs/DESIGN.md in every state. Outside dist/public, so it is never deployed.
await writeFile('dist/design-sample.html', filled(await readFile('src/design/sample.html', 'utf8')));
// Nothing that belongs on the server may reach a public file.
for (const f of await readdir(out)) {
  const text = await readFile(`${out}/${f}`, 'utf8');
  for (const word of ['client_secret', 'CLIENT_SECRET', 'SESSION_KEY', 'refresh_token', 'api/token']) {
    if (text.includes(word)) throw new Error(`${f} contains "${word}"`);
  }
}
