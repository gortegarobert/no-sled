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

const BENCH = { exercise_template_id: 'MOCK-BENCH', title: 'Bench Press (Barbell)', sets: [] };
/** Something the athlete saved in Hevy on their own. */
export function addForeign(b: Browser, kind: Kind, from: number) {
  if (kind === 'workout') b.mock.addLater(1, from);
  else b.mock.routines.push({ id: `other-routine-${b.mock.routines.length + 1}`, user: 'user-a', title: 'Push day', created_at: new Date(b.mock.now()).toISOString(), exercises: [BENCH] });
}
/**
 * A save whose answer was lost, although Hevy has it. Check A reads the list with the item in it, and
 * that answer is kept back. The athlete deletes the item, check B ends with "not there", and the
 * athlete confirms a retry, which creates another item. `retry` says how that goes:
 *   on_its_way  Hevy has stored it, and its answer arrives after check A ends
 *   lost        Hevy has stored it, and its answer was lost before check A ends
 * `skip` moves the server's clock. `twin` is the same workout under the id of another tab.
 */
export async function oldFindingDuringRetry(b: Browser, s: any, kind: Kind, op: object, skip: (ms: number) => unknown, retry: 'on_its_way' | 'lost', twin?: object) {
  const { path, list } = ROUTES[kind], all = () => b.mock[list] as any[];
  const send = (o = op) => b.post(path, s, o), look = async () => (await b.post(`${path}/check`, s, op)).body;
  const before = new Set(all().map((x) => x.id));
  b.mock.fault = 'drop_after';
  assert.equal((await send()).body.error, 'unknown_outcome', 'the first answer is lost');
  b.mock.fault = null;
  const deleted = all().at(-1).id;
  assert.ok(!before.has(deleted), 'Hevy has the first one');
  await skip(121_000);

  const old = gate(), answer = gate();
  let reads = 0, writes = 0;
  b.mock.hold = (c) => {
    if (c.method === 'POST') return retry === 'on_its_way' && !writes++ ? answer.wait() : undefined;
    return c.path === `/v1/${list}` && !reads++ ? old.wait() : undefined;
  };
  const checkA = look();
  // If something below fails, nothing may be left waiting: the failure has to be the one reported.
  try {
    await old.reached;
    b.mock[list] = all().filter((x) => x.id !== deleted);
    addForeign(b, kind, Math.floor(b.mock.now() / 1000) - 3600);
    const foreign = all().at(-1).id;
    assert.equal((await look()).state, 'not_found', 'check B, after the item was deleted');

    let again: ReturnType<typeof send>;
    if (retry === 'on_its_way') { again = send(); await answer.reached; } else { b.mock.fault = 'drop_after'; again = send(); await again; b.mock.fault = null; }
    const created = all().at(-1).id;
    assert.ok(created !== deleted && created !== foreign, 'Hevy has another one');
    old.open();
    const late = await checkA;
    answer.open();
    const retried = await again;
    b.mock.hold = null;
    const now = await look(), repeated = await send(), other = twin && (await send(twin));
    const which = (id: unknown) => (id === created ? 'the new one' : id === deleted ? 'the deleted one' : id);
    return {
      late: [late.state, which(late.id)], retried: [retried.res.status, which(retried.body.id)], now: [now.state, which(now.id)],
      repeated: [repeated.res.status, which(repeated.body.id)], twin: other ? [other.res.status, which(other.body.id)] : null,
      copies: all().filter((x) => !before.has(x.id) && x.id !== foreign).length,
    };
  } finally { old.open(); answer.open(); b.mock.hold = null; await checkA.catch(() => {}); }
}
/** What has to come out of it, for both kinds and both endings. */
export const expectedFinding = (kind: Kind, retry: 'on_its_way' | 'lost') => ({
  late: ['pending', undefined], retried: retry === 'lost' ? [502, undefined] : [201, 'the new one'], now: ['saved', 'the new one'],
  repeated: [200, 'the new one'], twin: kind === 'workout' ? [200, 'the new one'] : null, copies: 1,
});
