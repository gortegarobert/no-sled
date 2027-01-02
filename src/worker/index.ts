import { DurableObject } from 'cloudflare:workers';
import { createApp, type Context, type Env } from './app.ts';
import { Ledger, type Storage } from './ledger.ts';

const app = createApp({ fetch: (input, init) => fetch(input, init), now: () => Date.now(), wait: (ms) => new Promise((done) => setTimeout(done, ms)) });
export default { fetch: (request: Request, env: Env, ctx: Context) => app(request, env, ctx) };

/** One per Hevy account. All the logic is in ledger.ts, where it can be tested without Cloudflare. */
export class WriteLedger extends DurableObject {
  private readonly ledger: Ledger;
  constructor(ctx: { storage: Storage }, env: Env) { super(ctx, env); this.ledger = new Ledger(ctx.storage); }
  override fetch(request: Request) { return this.ledger.fetch(request); }
  override alarm() { return this.ledger.alarm(); }
}
