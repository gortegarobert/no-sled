import { build } from 'esbuild';
import { mkdir, readFile, rm, writeFile, readdir } from 'node:fs/promises';

const out = 'dist/public';
await rm('dist', { recursive: true, force: true });
await mkdir(out, { recursive: true });
const { contact } = JSON.parse(await readFile('site.json', 'utf8'));
if (!contact) console.warn('site.json: no contact address yet. Required before anyone else connects.');
await build({ entryPoints: ['src/web/check.ts'], bundle: true, format: 'esm', target: 'es2022', minify: true, outdir: out });
await build({ entryPoints: ['src/worker/index.ts'], bundle: true, format: 'esm', target: 'es2022', outfile: 'dist/worker.js', external: ['cloudflare:workers'] });
const safe = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
for (const f of await readdir('src/web')) {
  if (!/\.(html|css)$/.test(f)) continue;
  await writeFile(`${out}/${f}`, (await readFile(`src/web/${f}`, 'utf8')).replace('{{CONTACT}}', safe(contact || 'address pending')));
}
// Nothing that belongs on the server may reach a public file.
for (const f of await readdir(out)) {
  const text = await readFile(`${out}/${f}`, 'utf8');
  for (const word of ['client_secret', 'CLIENT_SECRET', 'SESSION_KEY', 'refresh_token', 'api/token']) {
    if (text.includes(word)) throw new Error(`${f} contains "${word}"`);
  }
}
