// The register of writes. One per Hevy account, in a Durable Object with SQLite storage.
//
// Hevy documents no idempotency key, so the register is what makes a save happen once. It is
// written before the request goes out, it runs one operation at a time, and a row that is not
// proven to have failed blocks any other write of the same operation.
//
// Hevy is read between two commands, so an answer about an old attempt can arrive when there is
// already a new one. Every attempt has its own random code, `gen`, and what is learned about one
// attempt, good or bad, changes only that attempt.
//
// It holds no exercises, loads or times of the workout and no Hevy user id. It does hold data about
// saves: what each field says is in docs/SECURITY.md.

/** An exercise has the code of ours as its id, so an account has one row for each, whatever the tab. */
export type Kind = 'workout' | 'routine' | 'exercise';
/**
 * sending: claimed, the request is on its way.
 * unknown: it was sent and nobody knows how it ended.
 * absent: a complete search proved that it is not in Hevy. Only this state allows another try.
 * saved: it is in Hevy.
 * A refusal by Hevy proves that nothing was created, so its row is removed.
 */
export type OpState = 'sending' | 'unknown' | 'absent' | 'saved';
export interface Op { id: string; state: OpState; hevyId: string | null; at: number; scan: string | null; gen: string }
export type Claim = { go: true; gen: string } | { go: false; op: Op } | { go: false; no: 'conflict' | 'too_old' | 'register_full' };
export type Outcome = { saved: string } | 'refused' | 'unknown' | 'absent';

export type Command = { kind: Kind; id: string; now: number } & (
  | { do: 'claim'; print: string; old: boolean }
  | { do: 'look'; print: string; sentAt: number }
  | { do: 'settle'; gen: string; outcome: Outcome }
  | { do: 'scan'; gen: string; scan: string | null }
  | { do: 'forget'; gen: string });
/** null: that id belongs to other content. */
export type Look = Op | { no: 'register_full' } | null;

export interface Storage {
  sql: { exec(query: string, ...values: (string | number | null)[]): { toArray(): Record<string, unknown>[] } };
  getAlarm(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
  deleteAll(): Promise<void>;
}

/** Longer than the 20 s limit of a request to Hevy. After this, a claim nobody closed is unknown. */
export const SENDING_MS = 30_000;
/** A negative search is only worth something if the first request had time to arrive. Our own margin. */
export const QUIET_MS = 120_000;
/** How long "it is not in Hevy" stays true enough to try again. */
export const ABSENT_MS = 600_000;
/** Rows outlive the period in which the same workout is still accepted (MAX_AGE_MS in app.ts). */
export const KEEP_MS = 40 * 86_400_000;
/**
 * Saves on record per account. Rows cannot be removed early, because a missing row allows a write, so
 * past this point new saves are refused. It allows 12 a day, every day, for the whole 40 days.
 */
export const MAX_ROWS = 500;

export class Ledger {
  constructor(private readonly store: Storage) {}

  /** Runs before every command, because the last clean-up removes the table too. */
  private open(): Storage['sql'] {
    const { sql } = this.store;
    sql.exec(`CREATE TABLE IF NOT EXISTS op (
      kind TEXT NOT NULL, id TEXT NOT NULL, print TEXT NOT NULL, state TEXT NOT NULL,
      hevy_id TEXT, at INTEGER NOT NULL, touched INTEGER NOT NULL, scan TEXT,
      PRIMARY KEY (kind, id)) WITHOUT ROWID`);
    // Added after the first deployment, so it is added here for a new table and for an old one alike.
    if (!sql.exec(`SELECT 1 FROM pragma_table_info('op') WHERE name = 'gen'`).toArray().length) sql.exec(`ALTER TABLE op ADD COLUMN gen TEXT NOT NULL DEFAULT ''`);
    // The same workout started in two tabs has two ids and one content. Routines are left out: they
    // have no start time, so saving the same plan twice can be on purpose.
    sql.exec(`CREATE UNIQUE INDEX IF NOT EXISTS op_content ON op (print) WHERE kind = 'workout'`);
    return sql;
  }

  async fetch(request: Request): Promise<Response> {
    const c = (await request.json()) as Command;
    const answer = this.run(c);
    if ((await this.store.getAlarm()) === null) await this.store.setAlarm(c.now + KEEP_MS);
    return Response.json(answer ?? null);
  }

  /** No awaits in here: each command is one uninterrupted step. */
  run(c: Command): Claim | Look {
    const { kind, id, now } = c;
    const sql = this.open();
    switch (c.do) {
      case 'claim': {
        const row = this.find(kind, id, c.print, now);
        if (row && row.print !== c.print) return { go: false, no: 'conflict' };
        if (row && row.state !== 'absent') return { go: false, op: row };
        // From here on it would be a new write. Only that has an age limit and needs room.
        if (c.old) return { go: false, no: 'too_old' };
        if (!row && this.full()) return { go: false, no: 'register_full' };
        if (row) sql.exec('DELETE FROM op WHERE kind = ? AND id = ?', kind, row.id);
        return { go: true, gen: this.add(kind, id, c.print, 'sending', now, now) };
      }
      case 'look': {
        const row = this.find(kind, id, c.print, now);
        if (row) return row.print === c.print ? row : null;
        // The browser is waiting for an answer about a save this register never saw, or no longer
        // has. It may have been lost on the way here. It still has to be looked up before a retry.
        if (this.full()) return { no: 'register_full' };
        this.add(kind, id, c.print, 'unknown', c.sentAt, now);
        return this.find(kind, id, c.print, now);
      }
      // These answer with the row as it is afterwards: the caller may have been left behind.
      case 'settle': {
        if (c.outcome === 'refused') sql.exec(`DELETE FROM op WHERE kind = ? AND id = ? AND gen = ? AND state = 'sending'`, kind, id, c.gen);
        else if (c.outcome === 'unknown') sql.exec(`UPDATE op SET state = 'unknown', touched = ? WHERE kind = ? AND id = ? AND gen = ? AND state = 'sending'`, now, kind, id, c.gen);
        else if (c.outcome === 'absent') sql.exec(`UPDATE op SET state = 'absent', scan = NULL, touched = ? WHERE kind = ? AND id = ? AND gen = ? AND state = 'unknown'`, now, kind, id, c.gen);
        else {
          // Only for the attempt that asked. What an old search found may have been deleted since, and its
          // id would then hide the one that a later attempt created.
          sql.exec(`UPDATE op SET state = 'saved', hevy_id = ?, scan = NULL, touched = ? WHERE kind = ? AND id = ? AND gen = ? AND state IN ('sending', 'unknown')`, c.outcome.saved, now, kind, id, c.gen);
          // Two searches of one attempt disagree: one found it and another one proved that it is not
          // there. Neither is believed, and a new search decides.
          sql.exec(`UPDATE op SET state = 'unknown', gen = ?, touched = ? WHERE kind = ? AND id = ? AND gen = ? AND state = 'absent'`, crypto.randomUUID(), now, kind, id, c.gen);
        }
        return this.find(kind, id, '', now);
      }
      case 'scan': sql.exec(`UPDATE op SET scan = ?, touched = ? WHERE kind = ? AND id = ? AND gen = ? AND state = 'unknown'`, c.scan, now, kind, id, c.gen); return this.find(kind, id, '', now);
      case 'forget': sql.exec(`DELETE FROM op WHERE kind = ? AND id = ? AND gen = ? AND state = 'saved'`, kind, id, c.gen); return null;
    }
  }

  private full = () => Number(this.store.sql.exec('SELECT COUNT(*) AS n FROM op').toArray()[0]!.n) >= MAX_ROWS;
  private add(kind: Kind, id: string, print: string, state: OpState, at: number, now: number): string {
    const gen = crypto.randomUUID();
    this.store.sql.exec('INSERT INTO op (kind, id, print, state, at, touched, gen) VALUES (?, ?, ?, ?, ?, ?, ?)', kind, id, print, state, at, now, gen);
    return gen;
  }

  private find(kind: Kind, id: string, print: string, now: number): (Op & { print: string }) | null {
    const sql = this.store.sql;
    const r = sql.exec('SELECT * FROM op WHERE kind = ? AND id = ?', kind, id).toArray()[0]
      ?? (kind === 'workout' ? sql.exec(`SELECT * FROM op WHERE kind = 'workout' AND print = ?`, print).toArray()[0] : undefined);
    if (!r) return null;
    const at = Number(r.at), old = now - Number(r.touched);
    let state = r.state as OpState, gen = String(r.gen);
    if ((state === 'sending' && old > SENDING_MS) || (state === 'absent' && old > ABSENT_MS)) {
      // Written down, not just answered: a later update of this row must not bring the old state back.
      // Nor may a check that began before the last search expired, so that one gets a new code.
      if (state === 'absent') gen = crypto.randomUUID();
      state = 'unknown';
      sql.exec(`UPDATE op SET state = 'unknown', gen = ? WHERE kind = ? AND id = ?`, gen, kind, String(r.id));
    }
    return { id: String(r.id), print: String(r.print), state, hevyId: (r.hevy_id as string | null) ?? null, at, scan: (r.scan as string | null) ?? null, gen };
  }

  /** Removes old rows, and the whole store once it is empty. */
  async alarm(now = Date.now()): Promise<void> {
    const sql = this.open();
    sql.exec('DELETE FROM op WHERE touched <= ?', now - KEEP_MS);
    const oldest = sql.exec('SELECT MIN(touched) AS t FROM op').toArray()[0]?.t;
    if (typeof oldest === 'number') await this.store.setAlarm(oldest + KEEP_MS); else await this.store.deleteAll();
  }
}

/** What the Worker needs from a Durable Object namespace. */
export interface LedgerNamespace { idFromName(name: string): unknown; get(id: never): { fetch(request: Request): Promise<Response> } }
/** Nothing can be written without the register. If it does not answer, nothing is sent. */
export class LedgerDown extends Error {}

export const ledgerOf = (ns: LedgerNamespace | undefined, account: string) => {
  const ask = async <T>(c: Command): Promise<T> => {
    try {
      const stub = ns!.get(ns!.idFromName(account) as never);
      const res = await stub.fetch(new Request('https://ledger/', { method: 'POST', body: JSON.stringify(c) }));
      if (!res.ok) throw new Error();
      return (await res.json()) as T;
    } catch { throw new LedgerDown(); }
  };
  return {
    claim: (kind: Kind, id: string, print: string, old: boolean, now: number) => ask<Claim>({ do: 'claim', kind, id, print, old, now }),
    look: (kind: Kind, id: string, print: string, now: number, sentAt: number) => ask<Look>({ do: 'look', kind, id, print, now, sentAt }),
    settle: (kind: Kind, id: string, gen: string, outcome: Outcome, now: number) => ask<Op | null>({ do: 'settle', kind, id, gen, outcome, now }),
    scan: (kind: Kind, id: string, gen: string, scan: string | null, now: number) => ask<Op | null>({ do: 'scan', kind, id, gen, scan, now }),
    forget: (kind: Kind, id: string, gen: string, now: number) => ask<null>({ do: 'forget', kind, id, gen, now }),
  };
};
export type LedgerClient = ReturnType<typeof ledgerOf>;
