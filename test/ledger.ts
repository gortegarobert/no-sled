// The real register code over a real SQLite, without Cloudflare. It runs each command in one
// step, as a Durable Object does. It does not prove how Cloudflare itself behaves.
import { DatabaseSync } from 'node:sqlite';
import { Ledger, type LedgerNamespace, type Storage } from '../src/worker/ledger.ts';

export class LocalStorage implements Storage {
  private db = new DatabaseSync(':memory:');
  alarmAt: number | null = null;
  sql: Storage['sql'] = { exec: (query, ...values) => { const rows = this.db.prepare(query).all(...values) as Record<string, unknown>[]; return { toArray: () => rows }; } };
  async getAlarm() { return this.alarmAt; }
  async setAlarm(at: number) { this.alarmAt = at; }
  async deleteAll() { this.db.close(); this.db = new DatabaseSync(':memory:'); this.alarmAt = null; }
}
export class LocalLedger implements LedgerNamespace {
  objects = new Map<string, { store: LocalStorage; ledger: Ledger }>();
  /** Fail the next calls, to see what happens when Cloudflare does not answer. */
  down = false;
  /** Every command received, as it travels: what would be visible to whoever reads the storage. */
  seen: string[] = [];
  idFromName(name: string) { return name; }
  get(name: never) {
    let o = this.objects.get(name);
    if (!o) { const store = new LocalStorage(); o = { store, ledger: new Ledger(store) }; this.objects.set(name, o); }
    const { ledger } = o;
    return { fetch: async (r: Request) => { if (this.down) throw new Error('register down'); this.seen.push(await r.clone().text()); return ledger.fetch(r); } };
  }
  rows = () => [...this.objects.values()].flatMap((o) => { try { return o.store.sql.exec('SELECT * FROM op').toArray(); } catch { return []; } });
}
