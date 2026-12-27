/**
 * The scans of sold systems, packed system by system.
 *
 * A sale takes a scan's value away, not its physics, so every body ever sold stays here: 82,219 rows in 6,387 systems
 * on the owner's journals. As objects they were 101 MB of the server's memory, and nearly all of them lie unread for a
 * whole session. Packed they are 19 MB, and a system is unpacked when something asks for one of its bodies (about
 * 0.15 ms on a slow core), the last {@link OPEN_MAX} of them staying open.
 *
 * It is a `Map` by body key, as the store's other scans are:
 * - the rows it hands out are read-only: a change made to one is lost when its system is packed again. A new row goes in
 *   through {@link set};
 * - a walk goes system by system and unpacks each for that moment only, so it never holds them all. Take what is needed
 *   from a row and let it go: a list of every row is the 101 MB again;
 * - what is asked of every system again and again (its arrival star, its helium) goes through {@link fact}, which keeps
 *   the answer until the system's rows change.
 *
 * The journal cache holds the same packs (journalMergeCacheEncoding.ts), so a start copies them and unpacks nothing.
 */
import { deserialize, serialize } from "node:v8";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import type { ExplorationScanRecord } from "../shared/types.js";
import { bodyKey } from "../shared/bodyKey.js";

type Rec = ExplorationScanRecord;

/** The packs as the journal cache writes them: one entry per system in each list, the bytes one after another. */
export interface SoldScansPacked {
  systems: number[];
  /** Rows in each system. */
  counts: number[];
  /** Bytes of each system's pack. */
  sizes: number[];
  bytes: Uint8Array;
}

interface System {
  count: number;
  /** Null while its open rows are newer than any pack. */
  pack: Uint8Array | null;
  facts: Map<string, unknown> | null;
}

/** Systems kept unpacked: a boxel's worth, and more than one screen looks at. */
const OPEN_MAX = 48;

function packRows(rows: readonly Rec[]): Uint8Array {
  // A copy of its own size: zlib's answer is a piece of a 16 KB buffer, which it would keep alive.
  return new Uint8Array(deflateRawSync(serialize(rows), { level: 1 }));
}

const unpackRows = (pack: Uint8Array): Rec[] => deserialize(inflateRawSync(pack)) as Rec[];

/** The system address in a body key (`<address>:<bodyId>`, shared/bodyKey.ts); NaN for anything else. */
function systemOfKey(key: string): number {
  const at = key.indexOf(":");
  return at > 0 ? Number(key.slice(0, at)) : NaN;
}

export class PackedSoldScans extends Map<string, Rec> {
  private readonly systems = new Map<number, System>();
  /** The unpacked ones, the one used longest ago first. */
  private readonly open = new Map<number, Map<string, Rec>>();
  private readonly lists = new WeakMap<Map<string, Rec>, readonly Rec[]>();
  private rows = 0;

  /** The system's rows, unpacked and kept open; undefined when nothing of it was sold. */
  private rowsOf(systemAddress: number): Map<string, Rec> | undefined {
    const had = this.open.get(systemAddress);
    if (had) {
      this.open.delete(systemAddress);
      this.open.set(systemAddress, had);
      return had;
    }
    const pack = this.systems.get(systemAddress)?.pack;
    if (!pack) return undefined;
    const rows = new Map(unpackRows(pack).map((r) => [bodyKey(r.systemAddress, r.bodyId), r]));
    this.keepOpen(systemAddress, rows);
    return rows;
  }

  private keepOpen(systemAddress: number, rows: Map<string, Rec>): void {
    this.open.set(systemAddress, rows);
    if (this.open.size <= OPEN_MAX) return;
    const oldest = this.open.keys().next().value!;
    this.packOf(oldest);
    this.open.delete(oldest);
  }

  /** The system's pack, made anew when its open rows changed since the last one. */
  private packOf(systemAddress: number): Uint8Array {
    const s = this.systems.get(systemAddress)!;
    return (s.pack ??= packRows([...this.open.get(systemAddress)!.values()]));
  }

  /** A changed system: its rows as they are now, no pack and no facts yet. */
  private changed(systemAddress: number, rows: Map<string, Rec>): void {
    this.lists.delete(rows);
    if (rows.size) this.systems.set(systemAddress, Object.assign(this.systems.get(systemAddress) ?? {}, { count: rows.size, pack: null, facts: null }));
    else {
      this.systems.delete(systemAddress);
      this.open.delete(systemAddress);
    }
  }

  /** The system's rows as a list; the same one until they change or the system is packed away. */
  inSystem(systemAddress: number): readonly Rec[] {
    const rows = this.rowsOf(systemAddress);
    if (!rows) return [];
    let list = this.lists.get(rows);
    if (!list) this.lists.set(rows, (list = [...rows.values()]));
    return list;
  }

  /** The systems with sold scans. */
  systemAddresses(): Iterable<number> {
    return this.systems.keys();
  }

  /** How many rows the system has, without unpacking it. */
  countIn(systemAddress: number): number {
    return this.systems.get(systemAddress)?.count ?? 0;
  }

  /**
   * Something worked out from the system's rows alone, kept until they change. `name` says what; the system is not kept
   * open for it, so asking it of every system leaves the open ones as they are.
   */
  fact<T>(systemAddress: number, name: string, work: (rows: readonly Rec[]) => T): T {
    const s = this.systems.get(systemAddress);
    if (!s) return work([]);
    const facts = (s.facts ??= new Map());
    if (!facts.has(name)) facts.set(name, work(this.read(systemAddress, s)));
    return facts.get(name) as T;
  }

  /** A system's rows for one look: the open ones, else unpacked and not kept. */
  private read(systemAddress: number, s: System): Rec[] {
    const rows = this.open.get(systemAddress);
    return rows ? [...rows.values()] : unpackRows(s.pack!);
  }

  /** Everything as packs, for the journal cache. */
  packed(): SoldScansPacked {
    const packs = [...this.systems.keys()].map((a) => this.packOf(a));
    const bytes = new Uint8Array(packs.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of packs) {
      bytes.set(p, at);
      at += p.length;
    }
    return { systems: [...this.systems.keys()], counts: [...this.systems.values()].map((s) => s.count), sizes: packs.map((p) => p.length), bytes };
  }

  /** Holds what {@link packed} gave, in place of whatever was here. */
  holdPacked(p: SoldScansPacked): void {
    this.clear();
    // A copy: bytes read from the cache are a view of the whole file, which it would keep alive.
    const bytes = p.bytes.slice();
    let at = 0;
    for (const [i, systemAddress] of p.systems.entries()) {
      this.systems.set(systemAddress, { count: p.counts[i]!, pack: bytes.subarray(at, (at += p.sizes[i]!)), facts: null });
      this.rows += p.counts[i]!;
    }
  }

  override get size(): number {
    return this.rows;
  }
  override get(key: string): Rec | undefined {
    return this.rowsOf(systemOfKey(key))?.get(key);
  }
  override has(key: string): boolean {
    return this.rowsOf(systemOfKey(key))?.has(key) ?? false;
  }
  override set(key: string, value: Rec): this {
    const systemAddress = value.systemAddress;
    let rows = this.rowsOf(systemAddress);
    if (!rows) this.keepOpen(systemAddress, (rows = new Map()));
    if (!rows.has(key)) this.rows++;
    rows.set(key, value);
    this.changed(systemAddress, rows);
    return this;
  }
  override delete(key: string): boolean {
    const systemAddress = systemOfKey(key);
    const rows = this.rowsOf(systemAddress);
    if (!rows?.delete(key)) return false;
    this.rows--;
    this.changed(systemAddress, rows);
    return true;
  }
  override clear(): void {
    this.systems.clear();
    this.open.clear();
    this.rows = 0;
  }
  override forEach(cb: (value: Rec, key: string, map: Map<string, Rec>) => void, thisArg?: unknown): void {
    for (const [k, r] of this.entries()) cb.call(thisArg, r, k, this);
  }
  override *values(): MapIterator<Rec> {
    for (const [systemAddress, s] of this.systems) yield* this.read(systemAddress, s);
  }
  override *keys(): MapIterator<string> {
    for (const r of this.values()) yield bodyKey(r.systemAddress, r.bodyId);
  }
  override *entries(): MapIterator<[string, Rec]> {
    for (const r of this.values()) yield [bodyKey(r.systemAddress, r.bodyId), r];
  }
  override [Symbol.iterator](): MapIterator<[string, Rec]> {
    return this.entries();
  }
}
