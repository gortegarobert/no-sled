// Two requests in an exact order, without waiting for a clock. Used by the node tests and, inside
// workerd with a real Durable Object, by scripts/worker-check.mjs.
import assert from 'node:assert/strict';
import type { Browser } from './browser.ts';

/** A point where something stops until the test says so. */
export function gate() {
  let open!: () => void, arrive!: () => void;
  const opened = new Promise<void>((done) => { open = done; }), reached = new Promise<void>((done) => { arrive = done; });
  return { open, reached, wait: () => { arrive(); return opened; } };
}

export const ROUTES = {
  workout: { path: '/api/workouts', list: 'workouts', lastRead: ['/v1/workouts/count', 2] },
  routine: { path: '/api/routines', list: 'routines', lastRead: ['/v1/routines', 1] },
} as const;
export type Kind = keyof typeof ROUTES;

/**
 * A save sent five minutes ago, that never arrived, is checked twice. The first check has its last
 * answer kept back. The second one ends, and the athlete saves again. `retry` says how that goes:
 *   on_its_way  Hevy has stored it and its answer is kept back while the old check ends
 *   lost        Hevy has stored it and its answer was lost before the old check ends
 * Then the old check ends, and the same save is sent once more.
 */
export async function oldCheckDuringRetry(b: Browser, s: any, kind: Kind, op: object, now: number, retry: 'on_its_way' | 'lost') {
  const { path, list, lastRead } = ROUTES[kind];
  const send = () => b.post(path, s, op);
  const look = () => b.post(`${path}/check`, s, { ...op, sentAt: now - 5 * 60_000 });
  const before = b.mock[list].length, old = gate(), writes = [gate(), gate()];
  let reads = 0, sent = 0;
  b.mock.hold = (c) => {
    if (c.method === 'POST') return writes[sent++]?.wait();
    return c.path === lastRead[0] && ++reads === lastRead[1] ? old.wait() : undefined;
  };
  const first = look();
  await old.reached;
  assert.equal((await look()).body.state, 'not_found', 'the second check, on its own');

  let again: ReturnType<typeof send>;
  if (retry === 'on_its_way') { again = send(); await writes[0]!.reached; } else {
    b.mock.fault = 'drop_after'; again = send(); await again; b.mock.fault = null;
  }
  old.open();
  const late = (await first).body;
  const third = send();
  // It is refused, or it reaches Hevy.
  await Promise.race([third, writes[retry === 'lost' ? 0 : 1]!.reached]);
  for (const w of writes) w.open();
  const results = { late, again: await again, third: await third, created: b.mock[list].length - before };
  b.mock.hold = null;
  return results;
}
