/**
 * Rows by body, packed system by system: the scans of sold systems (packedSoldScans.ts) and the bodies (packedBodies.ts).
 *
 * A long history holds tens of thousands of each, and nearly all of them lie unread for a whole session. Packed they take
 * about a fifth of the memory, and a system is unpacked when something asks for one of its bodies (about 0.2 ms on a slow
 * core), the last {@link OPEN_MAX} of them staying open.
 *
 * It is a `Map` by body key, as the store's other scans are:
 * - the rows {@link get} hands out are read-only: a change made to one is lost when its system is packed again. A row to
 *   change comes from {@link edit}, and a new one goes in through {@link set};
 * - a walk goes system by system and unpacks each for that moment only, so it never holds them all. Take what is needed
 *   from a row and let it go: a list of every row is all that memory again;
 * - what is asked of every system again and again goes through {@link fact}, which keeps the answer until the system's
 *   rows change.
 *
 * The journal cache holds the same packs (journalMergeCacheEncoding.ts), so a start copies them and unpacks nothing.
 */
import { deserialize, serialize } from "node:v8";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { bodyKey, systemAddressOfBodyKey } from "../shared/bodyKey.js";

/** The packs as the journal cache writes them: one entry per system in each list, the bytes one after another. */
export interface PackedRows {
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
  facts: Record<string, unknown> | null;
  /** A number of its own for every state its rows were in ({@link PackedBySystem.versionOf}). */
  version: number;
}

let versions = 0;

/** Systems kept unpacked: a boxel's worth, and more than one screen looks at. */
const OPEN_MAX = 48;

export class PackedBySystem<Row extends { systemAddress: number; bodyId: number }> extends Map<string, Row> {
  private readonly systems = new Map<number, System>();
  /** The unpacked ones, the one used longest ago first. */
  private readonly open = new Map<number, Map<string, Row>>();
  private readonly lists = new WeakMap<Map<string, Row>, readonly Row[]>();
  private rows = 0;
  private openMax = OPEN_MAX;

  /** A row as it goes into a pack, and out of one. Plain data by default; `toPack` never changes the row it is given. */
  protected toPack(row: Row): unknown {
    return row;
  }
  protected fromPack(raw: unknown): Row {
    return raw as Row;
  }
  /** The system is about to be packed and its rows are at hand: the moment to work out a fact that is always wanted. */
  protected beforePack(_systemAddress: number): void {}

  private unpack(pack: Uint8Array): Row[] {
    return (deserialize(inflateRawSync(pack)) as unknown[]).map((r) => this.fromPack(r));
  }

  /** The system's rows, unpacked and kept open; undefined when it has none. */
  private rowsOf(systemAddress: number): Map<string, Row> | undefined {
    const had = this.open.get(systemAddress);
    if (had) {
      this.open.delete(systemAddress);
      this.open.set(systemAddress, had);
      return had;
    }
    const pack = this.systems.get(systemAddress)?.pack;
    if (!pack) return undefined;
    const rows = new Map(this.unpack(pack).map((r) => [bodyKey(r.systemAddress, r.bodyId), r]));
    this.keepOpen(systemAddress, rows);
    return rows;
  }

  private keepOpen(systemAddress: number, rows: Map<string, Row>): void {
    this.open.set(systemAddress, rows);
    if (this.open.size > this.openMax) this.putAwayOldest();
  }

  private putAwayOldest(): void {
    const oldest = this.open.keys().next().value!;
    this.packOf(oldest);
    this.open.delete(oldest);
  }

  /** Until {@link packAway}: nothing is packed. A read of every journal comes back to its systems again and again. */
  keepAllOpen(): void {
    this.openMax = Infinity;
  }

  /** The usual number open again, `atMost` systems packed in this call; true while there are more to pack. */
  packAway(atMost: number): boolean {
    this.openMax = OPEN_MAX;
    for (let n = 0; n < atMost && this.open.size > OPEN_MAX; n++) this.putAwayOldest();
    return this.open.size > OPEN_MAX;
  }

  /** The system's pack, made anew when its open rows changed since the last one. */
  private packOf(systemAddress: number): Uint8Array {
    const s = this.systems.get(systemAddress)!;
    if (!s.pack) {
      this.beforePack(systemAddress);
      const rows = [...this.open.get(systemAddress)!.values()].map((r) => this.toPack(r));
      // A copy of its own size: zlib's answer is a piece of a 16 KB buffer, which it would keep alive.
      s.pack = new Uint8Array(deflateRawSync(serialize(rows), { level: 1 }));
    }
    return s.pack;
  }

  /** A changed system: its rows as they are now, no pack and no facts yet. */
  private changed(systemAddress: number, rows: Map<string, Row>): void {
    this.lists.delete(rows);
    if (rows.size) this.systems.set(systemAddress, Object.assign(this.systems.get(systemAddress) ?? {}, { count: rows.size, pack: null, facts: null, version: ++versions }));
    else {
      this.systems.delete(systemAddress);
      this.open.delete(systemAddress);
    }
  }

  /** The row, to be changed in place at once: whatever was packed or worked out from its system before no longer counts. */
  edit(key: string): Row | undefined {
    const systemAddress = systemAddressOfBodyKey(key);
    const row = this.rowsOf(systemAddress)?.get(key);
    if (row) Object.assign(this.systems.get(systemAddress)!, { pack: null, facts: null, version: ++versions });
    return row;
  }

  /** The system's rows as a list; the same one until they change or the system is packed away. */
  inSystem(systemAddress: number): readonly Row[] {
    const rows = this.rowsOf(systemAddress);
    if (!rows) return [];
    let list = this.lists.get(rows);
    if (!list) this.lists.set(rows, (list = [...rows.values()]));
    return list;
  }

  /** The system's rows for one look: a walk over many systems leaves the open ones as they are. */
  peek(systemAddress: number): readonly Row[] {
    const rows = this.open.get(systemAddress);
    if (rows) return [...rows.values()];
    const pack = this.systems.get(systemAddress)?.pack;
    return pack ? this.unpack(pack) : [];
  }

  /** The systems with rows. */
  systemAddresses(): Iterable<number> {
    return this.systems.keys();
  }

  /** Another number whenever the system's rows have changed, without unpacking them; 0 while it has none. */
  versionOf(systemAddress: number): number {
    return this.systems.get(systemAddress)?.version ?? 0;
  }

  /** How many rows the system has, without unpacking it. */
  countIn(systemAddress: number): number {
    return this.systems.get(systemAddress)?.count ?? 0;
  }

  /**
   * Something worked out from the system's rows alone, kept until they change. `name` says what; the system is not kept
   * open for it, so asking it of every system leaves the open ones as they are.
   */
  fact<F>(systemAddress: number, name: string, work: (rows: readonly Row[]) => F): F {
    const s = this.systems.get(systemAddress);
    if (!s) return work([]);
    const facts = (s.facts ??= {});
    if (!(name in facts)) facts[name] = work(this.peek(systemAddress));
    return facts[name] as F;
  }

  /** A fact that came with the packs. */
  protected holdFact(systemAddress: number, name: string, value: unknown): void {
    const s = this.systems.get(systemAddress);
    if (s) (s.facts ??= {})[name] = value;
  }

  /** Everything as packs, for the journal cache. */
  packed(): PackedRows {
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
  holdPacked(p: PackedRows): void {
    this.clear();
    // A copy: bytes read from the cache are a view of the whole file, which it would keep alive.
    const bytes = p.bytes.slice();
    let at = 0;
    for (const [i, systemAddress] of p.systems.entries()) {
      this.systems.set(systemAddress, { count: p.counts[i]!, pack: bytes.subarray(at, (at += p.sizes[i]!)), facts: null, version: ++versions });
      this.rows += p.counts[i]!;
    }
  }

  override get size(): number {
    return this.rows;
  }
  override get(key: string): Row | undefined {
    return this.rowsOf(systemAddressOfBodyKey(key))?.get(key);
  }
  override has(key: string): boolean {
    return this.rowsOf(systemAddressOfBodyKey(key))?.has(key) ?? false;
  }
  override set(key: string, value: Row): this {
    const systemAddress = value.systemAddress;
    let rows = this.rowsOf(systemAddress);
    if (!rows) this.keepOpen(systemAddress, (rows = new Map()));
    if (!rows.has(key)) this.rows++;
    rows.set(key, value);
    this.changed(systemAddress, rows);
    return this;
  }
  override delete(key: string): boolean {
    const systemAddress = systemAddressOfBodyKey(key);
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
  override forEach(cb: (value: Row, key: string, map: Map<string, Row>) => void, thisArg?: unknown): void {
    for (const [k, r] of this.entries()) cb.call(thisArg, r, k, this);
  }
  override *values(): MapIterator<Row> {
    for (const systemAddress of this.systems.keys()) yield* this.peek(systemAddress);
  }
  override *keys(): MapIterator<string> {
    for (const r of this.values()) yield bodyKey(r.systemAddress, r.bodyId);
  }
  override *entries(): MapIterator<[string, Row]> {
    for (const r of this.values()) yield [bodyKey(r.systemAddress, r.bodyId), r];
  }
  override [Symbol.iterator](): MapIterator<[string, Row]> {
    return this.entries();
  }
}
