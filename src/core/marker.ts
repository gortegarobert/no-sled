import { DIVISIONS, FORMATS, STATIONS, type Unit } from './rules.ts';
import { RUN_MODES } from './plan.ts';
import { optionByCode } from './stations.ts';
import { SEGMENT_COUNT, type Performed, type SessionRecord } from './segments.ts';

// Compact, versioned, readable by machine. Lives in workout.description.
// [NS2|id|division+format+run|start|paused|splits|stations|edited|native|checksum]
// NS1 is the same without `native`. It is still read, but it cannot prove that the exercises
// around it are the ones that were saved. Full field reference: docs/MARKER.md
export const MARKER_VERSION = 'NS2';
export const ID_PATTERN = /^[a-z0-9]{10}$/;
export const MACHINE_MAX = 24;
export const MACHINE_PATTERN = new RegExp(`^[A-Z0-9-]{1,${MACHINE_MAX}}$`);
export const RPE_VALUES = [6, 7, 7.5, 8, 8.5, 9, 9.5, 10] as const;
const RUN_CODE = { treadmill: 'T', outdoor: 'O', track: 'K' } as const;
const UNIT_CODE: Record<Unit, string> = { m: 'd', reps: 'n', s: 't' };

const b36 = (n: number) => n.toString(36);
const x10 = (n: number) => b36(Math.round(n * 10));
export function checksum(s: string): string {
  let c = ~0;
  for (let i = 0; i < s.length; i++) {
    c ^= s.charCodeAt(i);
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ((~c) >>> 0).toString(36);
}

const station = (p: Performed | null) =>
  !p ? '-' : [p.code, UNIT_CODE[p.unit] + x10(p.value),
    ...(p.loadKg === null ? [] : ['w' + x10(p.loadKg)]), ...(p.level === null ? [] : ['l' + x10(p.level)]),
    ...(p.machine === null ? [] : ['m' + p.machine]), ...(p.rpe === null ? [] : ['r' + x10(p.rpe)])].join(',');

/** `native` is nativeCheck() of the exercises saved in the same workout. */
export function encodeMarker(input: SessionRecord, native: string): string {
  const r = validateRecord(input);
  if (!NATIVE_PATTERN.test(native)) throw new TypeError('Invalid exercise check');
  const body = [MARKER_VERSION, r.id, r.division + r.format + RUN_CODE[r.runMode], b36(r.startedAt), b36(r.pausedS),
    r.splits.map((s) => (s === null ? '-' : b36(s))).join('.'), r.stations.map(station).join(';'), r.edited.map(b36).join('.'), native].join('|');
  return `[${body}|${checksum(body)}]`;
}

const NATIVE_PATTERN = /^[0-9a-z]{1,7}$/;
/** The ids of every No Sled marker that starts in a text, even if the rest was cut or damaged. */
export const markerIds = (text: string | null | undefined): string[] =>
  [...(text ?? '').matchAll(/\[NS\d+\|([a-z0-9]{10})(?![a-z0-9])/g)].map((m) => m[1]!);

export type MarkerResult =
  /** `native` is null in NS1 markers, which did not carry it. */
  | { ok: true; record: SessionRecord; native: string | null }
  | { ok: false; why: 'missing' | 'unsupported_version' | 'ambiguous' | 'damaged' };

const num = (s: string, max: number) => {
  if (!/^[0-9a-z]{1,8}$/.test(s)) throw new Error('number');
  const n = parseInt(s, 36);
  if (!(n >= 0 && n <= max)) throw new Error('range');
  return n;
};

export function decodeMarker(text: string | null | undefined): MarkerResult {
  // Count the openings, not the complete markers: a cut second one is just as ambiguous.
  const openings = (text ?? '').match(/\[NS\d/g)?.length ?? 0;
  if (!openings) return { ok: false, why: 'missing' };
  if (openings > 1) return { ok: false, why: 'ambiguous' };
  const found = (text ?? '').match(/\[NS\d+\|[^\]\n]*\]/);
  if (!found) return { ok: false, why: 'damaged' };
  const inner = found[0].slice(1, -1);
  const version = inner.slice(0, inner.indexOf('|'));
  if (version !== 'NS1' && version !== MARKER_VERSION) return { ok: false, why: 'unsupported_version' };
  try {
    const cut = inner.lastIndexOf('|');
    const body = inner.slice(0, cut);
    if (checksum(body) !== inner.slice(cut + 1)) throw new Error('checksum');
    const f = body.split('|');
    if (f.length !== (version === 'NS1' ? 8 : 9)) throw new Error('fields');
    const [, id, head, start, paused, splits, stations, edited, native] = f as [string, string, string, string, string, string, string, string, string?];
    if (version !== 'NS1' && !NATIVE_PATTERN.test(native ?? '')) throw new Error('native');
    const runMode = RUN_MODES.find((m) => RUN_CODE[m] === head[3]);
    const record = {
      id, division: head.slice(0, 2), format: head[2], runMode, startedAt: num(start, 1e11), pausedS: num(paused, 86400),
      splits: splits.split('.').map((s) => (s === '-' ? null : num(s, 7200))),
      edited: edited ? edited.split('.').map((s) => num(s, SEGMENT_COUNT - 1)) : [],
      stations: stations.split(';').map((s): unknown => {
        if (s === '-') return null;
        const [code, work, ...rest] = s.split(',');
        const unit = (Object.keys(UNIT_CODE) as Unit[]).find((u) => UNIT_CODE[u] === work?.[0]);
        const get = (k: string) => rest.find((x) => x[0] === k)?.slice(1) ?? null;
        const d10 = (v: string | null) => (v === null ? null : num(v, 1e6) / 10);
        return { code, unit, value: d10(work!.slice(1)), loadKg: d10(get('w')), level: d10(get('l')), machine: get('m'), rpe: d10(get('r')) };
      }),
    };
    return { ok: true, record: validateRecord(record), native: native ?? null };
  } catch { return { ok: false, why: 'damaged' }; }
}

/** Closed schema. Used on the server for every write and on every marker read. */
export function validateRecord(x: unknown): SessionRecord {
  const fail = (m: string): never => { throw new TypeError(`Invalid session: ${m}`); };
  const obj = (v: unknown, keys: readonly string[], name: string) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return fail(name);
    const extra = Object.keys(v).find((k) => !keys.includes(k));
    return extra ? fail(`${name}.${extra}`) : (v as Record<string, unknown>);
  };
  const int = (v: unknown, lo: number, hi: number, name: string) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : fail(name));
  // Hevy stores repetitions and seconds as integers. Only metres can have decimals, and only here.
  const work = (v: unknown, unit: Unit, name: string) => (unit === 'm' ? tenth(v, 0.1, 5000, name) : int(v, 1, 5000, name));
  const tenth = (v: unknown, lo: number, hi: number, name: string) =>
    typeof v === 'number' && v >= lo && v <= hi && Math.abs(v * 10 - Math.round(v * 10)) < 1e-6 ? v : fail(name);

  const r = obj(x, ['id', 'division', 'format', 'runMode', 'startedAt', 'pausedS', 'splits', 'edited', 'stations'], 'session');
  if (typeof r.id !== 'string' || !ID_PATTERN.test(r.id)) fail('id');
  const division = DIVISIONS.find((d) => d === r.division) ?? fail('division');
  const format = FORMATS.find((d) => d === r.format) ?? fail('format');
  const runMode = RUN_MODES.find((d) => d === r.runMode) ?? fail('runMode');
  if (!Array.isArray(r.splits) || r.splits.length !== SEGMENT_COUNT) return fail('splits');
  const splits = r.splits.map((s, i) => (s === null ? null : int(s, 0, 7200, `splits.${i}`)));
  if (!Array.isArray(r.stations) || r.stations.length !== 8) return fail('stations');
  const stations = r.stations.map((s, i): Performed | null => {
    if (s === null) return null;
    const p = obj(s, ['code', 'unit', 'value', 'loadKg', 'level', 'machine', 'rpe'], `station ${i + 1}`);
    const o = typeof p.code === 'string' ? optionByCode(p.code) : null;
    if (!o || o.station !== STATIONS[i] || o.unit !== p.unit) return fail(`station ${i + 1} exercise`);
    if (p.machine !== null && (typeof p.machine !== 'string' || !MACHINE_PATTERN.test(p.machine))) fail(`station ${i + 1} machine`);
    if (p.rpe !== null && !RPE_VALUES.some((v) => v === p.rpe)) fail(`station ${i + 1} rpe`);
    if (p.level !== null && o.load !== 'level') fail(`station ${i + 1} level`);
    // A machine level is never a weight.
    if (p.loadKg !== null && (o.load === 'level' || o.load === 'none')) fail(`station ${i + 1} load`);
    return {
      code: o.code, unit: o.unit, value: work(p.value, o.unit, `station ${i + 1} work`),
      loadKg: p.loadKg === null ? null : tenth(p.loadKg, 0.5, 500, `station ${i + 1} load`),
      level: p.level === null ? null : tenth(p.level, 0, 100, `station ${i + 1} level`),
      machine: p.machine as string | null, rpe: p.rpe as number | null,
    };
  });
  if (!Array.isArray(r.edited)) return fail('edited');
  const edited = r.edited.map((e) => int(e, 0, SEGMENT_COUNT - 1, 'edited'));
  if (edited.some((e, i) => i > 0 && e <= edited[i - 1]!) || edited.some((e) => splits[e] === null)) fail('edited');
  return { id: r.id as string, division, format, runMode, startedAt: int(r.startedAt, 1.6e9, 4e9, 'startedAt'), pausedS: int(r.pausedS, 0, 86400, 'pausedS'), splits, edited, stations };
}

export function newSessionId(): string {
  let id = '';
  while (id.length < 10) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 252 && id.length < 10) id += (b % 36).toString(36);
  return id;
}
/**
 * Capitals, digits and hyphens. Accents are dropped and punctuation becomes a hyphen. A name that
 * cannot be written that way in full is refused, never cut: two machines must not end up the same.
 */
export function cleanMachine(s: string): string | null {
  const plain = s.normalize('NFD').replace(/\p{M}+/gu, '').toUpperCase();
  if (/(?![A-Z0-9])[\p{L}\p{N}]/u.test(plain)) throw new TypeError('Machine name: use letters from A to Z and digits.');
  const name = plain.replace(/[^A-Z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (name.length > MACHINE_MAX) throw new TypeError(`Machine name: ${MACHINE_MAX} characters at most. This one has ${name.length}.`);
  return name || null;
}
