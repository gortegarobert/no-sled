// The register of writes. One per Hevy account, in a Durable Object with SQLite storage.
//
// Hevy documents no idempotency key, so the register is what makes a save happen once. It is
// written before the request goes out, it runs one operation at a time, and a row that is not
// proven to have failed blocks any other write of the same operation.
//
// It holds no training data and no Hevy user id: a random operation id, a keyed fingerprint of
// the content, the state, the Hevy id of the result and times. See docs/SECURITY.md.

export type Kind = 'workout' | 'routine';
/**
 * sending: claimed, the request is on its way.
 * unknown: it was sent and nobody knows how it ended.
 * absent: a complete search proved that it is not in Hevy. Only this state allows another try.
 * saved: it is in Hevy.
 * A refusal by Hevy proves that nothing was created, so its row is removed.
 */
export type OpState = 'sending' | 'unknown' | 'absent' | 'saved';
export interface Op { id: string; state: OpState; hevyId: string | null; at: number; scan: string | null }
export type Claim = { go: true } | { go: false; op: Op } | { go: false; conflict: true };
export type Outcome = { saved: string } | 'refused' | 'unknown' | 'absent';

export type Command = { kind: Kind; id: string; now: number } & (
  | { do: 'claim'; print: string }
  | { do: 'look'; print: string; sentAt: number }
  | { do: 'settle'; outcome: Outcome }
  | { do: 'scan'; scan: string | null }
  | { do: 'forget' });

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

export class Ledger {
  constructor(private readonly store: Storage) {}

  /** Runs before every command, because the last clean-up removes the table too. */
  private open(): Storage['sql'] {
    const { sql } = this.store;
    sql.exec(`CREATE TABLE IF NOT EXISTS op (
      kind TEXT NOT NULL, id TEXT NOT NULL, print TEXT NOT NULL, state TEXT NOT NULL,
      hevy_id TEXT, at INTEGER NOT NULL, touched INTEGER NOT NULL, scan TEXT,
      PRIMARY KEY (kind, id)) WITHOUT ROWID`);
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
  run(c: Command): Claim | Op | null {
    const { kind, id, now } = c;
    const sql = this.open();
    switch (c.do) {
      case 'claim': {
        const row = this.find(kind, id, c.print, now);
        if (row && row.print !== c.print) return { go: false, conflict: true };
        if (row && row.state !== 'absent') return { go: false, op: row };
        if (row) sql.exec('DELETE FROM op WHERE kind = ? AND id = ?', kind, row.id);
        sql.exec(`INSERT INTO op (kind, id, print, state, at, touched) VALUES (?, ?, ?, 'sending', ?, ?)`, kind, id, c.print, now, now);
        return { go: true };
      }
      case 'look': {
        const row = this.find(kind, id, c.print, now);
        if (row) return row.print === c.print ? row : null;
        // The browser is waiting for an answer about a save this register never saw, or no longer
        // has. It may have been lost on the way here. It still has to be looked up before a retry.
        sql.exec(`INSERT INTO op (kind, id, print, state, at, touched) VALUES (?, ?, ?, 'unknown', ?, ?)`, kind, id, c.print, c.sentAt, now);
        return this.find(kind, id, c.print, now);
      }
      case 'settle': {
        if (c.outcome === 'refused') sql.exec(`DELETE FROM op WHERE kind = ? AND id = ? AND state = 'sending'`, kind, id);
        else if (c.outcome === 'unknown') sql.exec(`UPDATE op SET state = 'unknown', touched = ? WHERE kind = ? AND id = ? AND state = 'sending'`, now, kind, id);
        else if (c.outcome === 'absent') sql.exec(`UPDATE op SET state = 'absent', scan = NULL, touched = ? WHERE kind = ? AND id = ? AND state IN ('unknown', 'sending')`, now, kind, id);
        else sql.exec(`UPDATE op SET state = 'saved', hevy_id = ?, scan = NULL, touched = ? WHERE kind = ? AND id = ?`, c.outcome.saved, now, kind, id);
        return null;
      }
      case 'scan': sql.exec('UPDATE op SET scan = ?, touched = ? WHERE kind = ? AND id = ?', c.scan, now, kind, id); return null;
      case 'forget': sql.exec('DELETE FROM op WHERE kind = ? AND id = ?', kind, id); return null;
    }
  }

  private find(kind: Kind, id: string, print: string, now: number): (Op & { print: string }) | null {
    const sql = this.store.sql;
    const r = sql.exec('SELECT * FROM op WHERE kind = ? AND id = ?', kind, id).toArray()[0]
      ?? (kind === 'workout' ? sql.exec(`SELECT * FROM op WHERE kind = 'workout' AND print = ?`, print).toArray()[0] : undefined);
    if (!r) return null;
    const at = Number(r.at), old = now - Number(r.touched);
    let state = r.state as OpState;
    if ((state === 'sending' && old > SENDING_MS) || (state === 'absent' && old > ABSENT_MS)) {
      // Written down, not just answered: a later update of this row must not bring the old state back.
      state = 'unknown';
      sql.exec(`UPDATE op SET state = 'unknown' WHERE kind = ? AND id = ?`, kind, String(r.id));
    }
    return { id: String(r.id), print: String(r.print), state, hevyId: (r.hevy_id as string | null) ?? null, at, scan: (r.scan as string | null) ?? null };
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
    claim: (kind: Kind, id: string, print: string, now: number) => ask<Claim>({ do: 'claim', kind, id, print, now }),
    look: (kind: Kind, id: string, print: string, now: number, sentAt: number) => ask<Op | null>({ do: 'look', kind, id, print, now, sentAt }),
    settle: (kind: Kind, id: string, outcome: Outcome, now: number) => ask<null>({ do: 'settle', kind, id, outcome, now }),
    scan: (kind: Kind, id: string, scan: string | null, now: number) => ask<null>({ do: 'scan', kind, id, scan, now }),
    forget: (kind: Kind, id: string, now: number) => ask<null>({ do: 'forget', kind, id, now }),
  };
};
export type LedgerClient = ReturnType<typeof ledgerOf>;
