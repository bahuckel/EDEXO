/*
  The sold-scan archive read after the first page, not before it (1.4.4 §5b, owner 2026-12-03: "yes, try it").

  The journal cache holds every sold scan's physics (GameStateStore.soldExplorationScans: 64,923 rows, 51.5 MB of the
  owner's 102 MB payload), and turning them back into objects was about half of the start-up's cache read. Nothing on
  the first page needs most of them: the first push asks for the current system's sold scans and the physics of its
  bodies, nothing else. So the cache writes them as one serialized blob with their count and the systems they belong
  to (journalMergeCacheEncoding.ts), and this Map holds that blob unread:
  - `size` answers from the count, and a lookup for a system the archive has no row in answers "none" without reading
    (`mayHoldSystem`, `getIfHeld`, `hasIfHeld`);
  - anything else — a lookup in a system it may hold, a write, a walk over it — reads the blob first, then answers as
    the plain Map it then is;
  - the server reads it a few seconds after the first push anyway (journalPipeline.ts), so later screens never wait;
  - a write waits with it (`pending`, applied over the rows when they are read): a sale in the journal lines the start
    replays after the cache moved rows in and read the whole archive during the boot (the owner's newest log, 885 KB
    with two sales: its replay 35 ms on encoding 5, 0.5 s on 6). A lookup of a key written meanwhile answers from it.
  A save while it is still unread writes the same blob back (`unreadBlob`). Measured on the owner's cache:
  deserialize + decode 1.20-1.31 s → 0.70-0.79 s before the first push; the blob reads ~0.47 s later.
*/
import { deserialize } from "node:v8";
import type { ExplorationScanRecord } from "../shared/types.js";
import { internStrings } from "./journalMergeCacheEncoding.js";

/** The archive as the cache writes it: the rows serialized as one `[key, record][]`, their count and systems. */
export interface SoldScansBlob {
  blob: Uint8Array;
  count: number;
  systems: number[];
}

type Rec = ExplorationScanRecord;

/** The system address in a body key (`<address>:<bodyId>`, shared/bodyKey.ts); NaN for anything else. */
function systemOfKey(key: string): number {
  const at = key.indexOf(":");
  return at > 0 ? Number(key.slice(0, at)) : NaN;
}

export class LazySoldScans extends Map<string, Rec> {
  private unread: { blob: Uint8Array; count: number; systems: Set<number>; pending: Map<string, Rec> } | null = null;
  /** Called once the blob is read into the map (the store re-shares lists and drops its scan index). */
  private afterRead: ((rows: LazySoldScans) => void) | null = null;

  /** Holds `b` unread, replacing whatever the map held. `afterRead` runs once, when it is read. */
  holdUnread(b: SoldScansBlob, afterRead: (rows: LazySoldScans) => void): void {
    super.clear();
    this.unread = { blob: b.blob, count: b.count, systems: new Set(b.systems), pending: new Map() };
    this.afterRead = afterRead;
  }

  /** Whether the rows are in the map (nothing held unread). */
  get isRead(): boolean {
    return this.unread === null;
  }

  /** Reads the held blob into the map, once; a no-op when nothing is held. */
  read(): void {
    const u = this.unread;
    if (!u) return;
    this.unread = null;
    const rows = deserialize(u.blob) as [string, Rec][];
    // One copy of each repeated string, as the rest of the payload got at load (journalMergeCacheEncoding.ts).
    internStrings(rows);
    for (const [k, v] of rows) super.set(k, v);
    // Written while unread: newer than the rows.
    for (const [k, v] of u.pending) super.set(k, v);
    const after = this.afterRead;
    this.afterRead = null;
    after?.(this);
  }

  /** Whether `systemAddress` may have rows here: false only when it is known not to (held unread, not listed). */
  mayHoldSystem(systemAddress: number): boolean {
    const u = this.unread;
    if (!u) return true;
    if (u.systems.has(systemAddress)) return true;
    for (const k of u.pending.keys()) if (systemOfKey(k) === systemAddress) return true;
    return false;
  }

  /** {@link get}, but "none" without reading when the key's system has no row in the blob. */
  getIfHeld(key: string): Rec | undefined {
    const u = this.unread;
    if (u?.pending.has(key)) return u.pending.get(key);
    if (u && !u.systems.has(systemOfKey(key))) return undefined;
    return this.get(key);
  }

  /** {@link has}, but false without reading when the key's system has no row in the blob. */
  hasIfHeld(key: string): boolean {
    const u = this.unread;
    if (u?.pending.has(key)) return true;
    if (u && !u.systems.has(systemOfKey(key))) return false;
    return this.has(key);
  }

  /**
   * The blob as the cache wrote it while it is still unread, so a save writes it back without reading it; null when
   * rows were written meanwhile (the save reads, and writes them all).
   */
  unreadBlob(): SoldScansBlob | null {
    const u = this.unread;
    return u && u.pending.size === 0 ? { blob: u.blob, count: u.count, systems: [...u.systems] } : null;
  }

  /** Unread: the blob's count plus the keys written meanwhile (an overwritten row counted twice until it is read). */
  override get size(): number {
    return this.unread ? this.unread.count + this.unread.pending.size : super.size;
  }
  override get(key: string): Rec | undefined {
    const u = this.unread;
    if (u?.pending.has(key)) return u.pending.get(key);
    this.read();
    return super.get(key);
  }
  override has(key: string): boolean {
    if (this.unread?.pending.has(key)) return true;
    this.read();
    return super.has(key);
  }
  override set(key: string, value: Rec): this {
    const u = this.unread;
    if (u) {
      u.pending.set(key, value);
      return this;
    }
    return super.set(key, value);
  }
  override delete(key: string): boolean {
    this.read();
    return super.delete(key);
  }
  /** Drops a held blob unread: a reset is not a reason to read 50 MB. */
  override clear(): void {
    this.unread = null;
    this.afterRead = null;
    super.clear();
  }
  override forEach(cb: (value: Rec, key: string, map: Map<string, Rec>) => void, thisArg?: unknown): void {
    this.read();
    super.forEach(cb, thisArg);
  }
  override keys(): MapIterator<string> {
    this.read();
    return super.keys();
  }
  override values(): MapIterator<Rec> {
    this.read();
    return super.values();
  }
  override entries(): MapIterator<[string, Rec]> {
    this.read();
    return super.entries();
  }
  override [Symbol.iterator](): MapIterator<[string, Rec]> {
    this.read();
    return super[Symbol.iterator]();
  }
}
