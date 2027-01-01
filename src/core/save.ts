// Write safety. The Hevy API documents no idempotency key, so exactly-once delivery cannot be
// promised. What this guarantees: one request at a time, and never a silent retry.
export type SaveKind = 'workout' | 'routine';
export type SaveState =
  | { s: 'idle' }
  | { s: 'sending'; kind: SaveKind; id: string; at: number }
  | { s: 'pending'; kind: SaveKind; id: string; at: number; checked: number }
  | { s: 'saved'; kind: SaveKind; id: string; hevyId: string }
  | { s: 'rejected'; kind: SaveKind; id: string; why: string };
export type SaveEvent =
  | { e: 'send'; kind: SaveKind; id: string; at: number }
  | { e: 'created'; hevyId: string }
  | { e: 'refused'; why: string }
  | { e: 'lost' }
  | { e: 'reloaded' }
  | { e: 'found'; hevyId: string }
  | { e: 'not_found' }
  | { e: 'retry_confirmed'; at: number };

export function reduceSave(s: SaveState, e: SaveEvent): SaveState {
  switch (e.e) {
    case 'send': return s.s === 'idle' || s.s === 'rejected' ? { s: 'sending', kind: e.kind, id: e.id, at: e.at } : s;
    case 'created': return s.s === 'sending' ? { s: 'saved', kind: s.kind, id: s.id, hevyId: e.hevyId } : s;
    case 'refused': return s.s === 'sending' ? { s: 'rejected', kind: s.kind, id: s.id, why: e.why } : s;
    // A lost answer and a reload in the middle of a request look the same: it may have been saved.
    case 'lost': case 'reloaded': return s.s === 'sending' ? { s: 'pending', kind: s.kind, id: s.id, at: s.at, checked: 0 } : s;
    case 'found': return s.s === 'pending' ? { s: 'saved', kind: s.kind, id: s.id, hevyId: e.hevyId } : s;
    case 'not_found': return s.s === 'pending' ? { ...s, checked: s.checked + 1 } : s;
    // Only after at least one look in Hevy, and only when the athlete asks.
    case 'retry_confirmed': return s.s === 'pending' && s.checked > 0 ? { s: 'sending', kind: s.kind, id: s.id, at: e.at } : s;
  }
}
/** Server answers that prove nothing was created. Anything else is an unknown outcome. */
export const DEFINITE_REFUSALS = ['invalid', 'reauth', 'forbidden', 'routine_limit', 'rate_limited'] as const;
