// What the connection check keeps in this browser. One entry per Hevy account, under a tag that
// does not reveal who it is. An account never sees the entry of another one.
import type { Mapping, Template } from '../core/hevy.ts';
import type { SaveState } from '../core/save.ts';
import type { SessionRecord } from '../core/segments.ts';

/** A save that has not been verified. It needs the workout itself to look for it or to send it again. */
export interface Op { state: SaveState; record: SessionRecord; mapping: Mapping }
/** A form that was not sent. `id` is set once it was previewed, and survives every retry. */
export interface Form { values: Record<string, string>; run: Template | null; station: Template | null; id: string | null }
/**
 * What step 6 needs to recognise the saved workout: its Hevy id, a checksum and when it was saved.
 * `left` is when the server confirmed that this account was disconnected after that save, and null
 * until then. Both times come from the server. A new save starts again without it.
 */
export interface Proof { hevyId: string; mark: string; at: number; left: number | null }
export interface Kept { v: 2; at: number; left: number; report: Record<string, unknown>; form: Form | null; op: Op | null; proof: Proof | null }

const PREFIX = 'ns_check.';
export const KEEP_MS = 30 * 86_400_000;
/** Written by the first version, without separating accounts. */
const OLD = ['ns_check_report', 'ns_check_save'];
export const STEPS = ['s1', 's2', 's3', 's4', 's5', 's6'] as const;
export type Step = (typeof STEPS)[number];

export const keyOf = (account: string) => PREFIX + account;
export const nothing = (): Kept => ({ v: 2, at: 0, left: 0, report: {}, form: null, op: null, proof: null });
export const unresolved = (k: Kept) => k.op?.state.s === 'sending' || k.op?.state.s === 'pending';

const parse = (raw: string | null): Kept | null => { try { const k = JSON.parse(raw ?? 'null') as Kept | null; return k?.v === 2 ? { ...nothing(), ...k } : null; } catch { return null; } };
export const load = (s: Storage, account: string): Kept => { try { return parse(s.getItem(keyOf(account))) ?? nothing(); } catch { return nothing(); } };
/** false when the browser did not store it. */
export function save(s: Storage, account: string, k: Kept, now: number): boolean {
  try {
    if (k.form || k.op || k.proof || Object.keys(k.report).length) s.setItem(keyOf(account), JSON.stringify({ ...k, at: now }));
    else s.removeItem(keyOf(account));
    return true;
  } catch { return false; }
}

/**
 * After disconnecting: which steps passed, what step 6 needs, and a save that is still unverified.
 * `closed` is the server's time, or null if it did not close a connection of this account.
 */
export function leave(k: Kept, now: number, closed: number | null): Kept {
  const report = Object.fromEntries(STEPS.flatMap((s) => { const m = /^(PASS|FAIL)\b/.exec(String(k.report[s] ?? '')); return m && s !== 's1' ? [[s, m[1]!]] : []; }));
  return { ...nothing(), left: now, report, proof: k.proof && { ...k.proof, left: closed ?? k.proof.left ?? null }, op: unresolved(k) ? k.op : null };
}

/**
 * Save, then Disconnect, then a new sign-in, all on the server's clock. An expired connection or a
 * second sign-in without Disconnect do not prove that the workout was recovered from nothing.
 */
export const startedAgain = (p: Proof | null, since = 0): boolean => typeof p?.left === 'number' && p.left >= p.at && since > p.left;

/** Removes entries nobody came back for, and everything from the first version. */
export function sweep(s: Storage, now: number): void {
  try {
    for (const k of OLD) s.removeItem(k);
    for (const k of Array.from({ length: s.length }, (_, i) => s.key(i)!)) {
      if (k.startsWith(PREFIX) && (parse(s.getItem(k))?.at ?? 0) < now - KEEP_MS) s.removeItem(k);
    }
  } catch { /* storage is blocked */ }
}
