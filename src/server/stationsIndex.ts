/**
 * Stations for the galaxy map and "nearest station with a service" (plan 7, owner 2026-10-13: "stations and systems,
 * including colonised ones, … nearest station with X service, same as the carrier thing"). Built from Spansh's
 * nightly station dump by docs/perf/build_stations.py into `stations.bin` (fleet carriers left out: the Carriers
 * screen has them), published beside the galaxy index and downloaded only when the commander asks.
 *
 * File: "EDEXOSTA", u32 version, u32 meta length, meta JSON (services[], types[] in bit / code order), u32 systems,
 * u32 stations, 22-byte system records (x y z f32, name offset u32, first station u32, count u16), 20-byte station
 * records (system u32, services u32, type u8, largest pad u8, distance f32, updated u16 days since 2014, name u32),
 * then length-prefixed UTF-8 strings.
 *
 * Read whole on first use (about 35 MB for 800 k stations), queried by a straight pass (a nearest search over every
 * system is a few milliseconds; the name search over a text of every name built on its first use), and let go with
 * the galaxy map's other caches when it idles.
 */
import {
  closeSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { getProjectRoot, resolveUserSettingsJsonPath } from "./paths.js";
import { GALAXY_INDEX_BASE_URL } from "./galaxyIndexFiles.js";
import { stallGuard } from "./stallGuard.js";
import { errorText } from "./errorText.js";
import { nearRoute, type Corridor, type NearRoute } from "./routeCorridor.js";

const MAGIC = "EDEXOSTA";
const SYS = 22;
const ST = 20;
const EPOCH_MS = Date.UTC(2014, 0, 1);
export const STATIONS_FILE = "stations.bin";
/** What the release holds: the index gzipped, and a few bytes saying what is in it (for the Update button). */
export const STATIONS_REMOTE = "stations.bin.gz";
export const STATIONS_META_REMOTE = "stations.meta.json";

/** The pad a station type always has at least (see {@link StationsIndex.padAt}); docs/perf/build_stations.py too. */
export const PAD_FLOOR: Readonly<Record<string, number>> = {
  "Space Construction Depot": 3,
  "Planetary Construction Depot": 3,
  "Coriolis Starport": 3,
  "Orbis Starport": 3,
  "Ocellus Starport": 3,
  "Dodec Starport": 3,
  "Asteroid base": 3,
  "Planetary Port": 3,
  "Mega ship": 3,
  Outpost: 2,
  "Planetary Outpost": 2,
};

/** A System Colonisation Ship's name, as the dump has it (see {@link StationsIndex.isColonyShip}). */
const COLONY_SHIP = /colonisation ?ship/i;

/** The game's raw `$EXT_PANEL_ColonisationShip:#index=1;` shown as the ship's name. */
export function displayStationName(name: string): string {
  return /^\$EXT_PANEL_ColonisationShip/i.test(name) ? "System Colonisation Ship" : name;
}

export interface StationsMeta {
  builtAt?: string;
  dump?: string;
  services: string[];
  types: string[];
  systems: number;
  stations: number;
}

export interface StationRow {
  name: string;
  system: string;
  x: number;
  y: number;
  z: number;
  type: string;
  /** "L", "M", "S" or "" (no pad: a settlement reached on foot, or not known). */
  pad: "L" | "M" | "S" | "";
  distanceLs: number;
  services: string[];
  /** YYYY-MM-DD of the station's last record. */
  updated: string | null;
  distanceLy: number;
  /** Its system's point on the map's Stations layer ({@link StationsIndex.pointOf}). */
  sys: number;
}

/** Which stations a search wants (see {@link StationsIndex.nearest}). */
export interface StationFilter {
  services?: readonly string[];
  mode?: "all" | "any";
  minPad?: "S" | "M" | "L" | "";
  maxDistanceLs?: number | null;
  settlements?: boolean;
  construction?: boolean;
}

/** A station along a route ({@link StationsIndex.alongRoute}): where it lies against the route (routeCorridor.ts). */
export interface StationAlongRow extends StationRow {
  alongLy: number;
  offRouteLy: number;
  detourLy: number;
  /** The route's system nearest it. */
  near: string;
}

export class StationsIndex {
  readonly meta: StationsMeta;
  readonly systemCount: number;
  readonly stationCount: number;
  private readonly sysAt: number;
  private readonly stAt: number;
  private readonly strAt: number;

  constructor(private readonly buf: Buffer) {
    if (buf.length < 24 || buf.toString("latin1", 0, 8) !== MAGIC) throw new Error("not a stations index");
    const version = buf.readUInt32LE(8);
    if (version !== 1) throw new Error(`stations index version ${version} is not supported`);
    const metaLen = buf.readUInt32LE(12);
    let at = 16 + metaLen;
    if (at + 8 > buf.length) throw new Error("stations index is truncated");
    this.meta = JSON.parse(buf.toString("utf8", 16, at)) as StationsMeta;
    this.systemCount = buf.readUInt32LE(at);
    this.stationCount = buf.readUInt32LE(at + 4);
    at += 8;
    this.sysAt = at;
    this.stAt = at + this.systemCount * SYS;
    this.strAt = this.stAt + this.stationCount * ST;
    if (this.strAt > buf.length) throw new Error("stations index is truncated");
    this.padFloor = new Uint8Array(this.meta.types.map((t) => PAD_FLOOR[t] ?? 0));
  }

  private str(off: number): string {
    const at = this.strAt + off;
    if (at >= this.buf.length) return "";
    const n = this.buf[at]!;
    return this.buf.toString("utf8", at + 1, at + 1 + n);
  }

  private readonly padFloor: Uint8Array;

  /**
   * A station's largest pad (0 none, 1 S, 2 M, 3 L): the dump's, raised to what its type always has. The game itself
   * reports an Orbital Construction Site as medium pads only, and Spansh with it — 46,213 of them — though large
   * ships dock there (owner, 2026-10-13; his Panther Clipper Mk II, 258 times, each Docked line saying "Large": 0),
   * and some starports, outposts and depots come with no pads recorded at all, which would leave them out as
   * installations. Settlements keep their own record: theirs really differ.
   */
  padAt(i: number): number {
    const o = this.stAt + i * ST;
    return Math.max(this.buf[o + 9]!, this.padFloor[this.buf[o + 8]!] ?? 0);
  }

  private points: Int32Array | null = null;
  /**
   * A system's point on the Stations layer: the layer leaves out systems with installations only (no landing pad),
   * so a system's point is the number of systems with a pad before it. -1 for one without.
   */
  pointOf(sys: number): number {
    if (!this.points) {
      const pts = new Int32Array(this.systemCount);
      let n = 0;
      for (let s = 0; s < this.systemCount; s++) {
        const so = this.sysAt + s * SYS;
        const first = this.buf.readUInt32LE(so + 16);
        const count = this.buf.readUInt16LE(so + 20);
        let padded = false;
        for (let i = first; i < first + count && !padded; i++) padded = this.padAt(i) > 0;
        pts[s] = padded ? n++ : -1;
      }
      this.points = pts;
    }
    return this.points[sys] ?? -1;
  }

  private colonyShips: Uint8Array | null = null;
  /**
   * Whether a station is a System Colonisation Ship (owner, 2026-10-15: listed with "Colony construction" off). Spansh's
   * dump types them as outposts and planetary outposts, named "System Colonisation Ship" or the game's raw
   * `$EXT_PANEL_ColonisationShip…`, so the construction-depot types never caught them: read by name, once, a name at a
   * time (the names are shared, so the regex runs once per distinct one).
   */
  isColonyShip(i: number): boolean {
    if (!this.colonyShips) {
      const flags = new Uint8Array(this.stationCount);
      const byName = new Map<number, boolean>();
      for (let k = 0; k < this.stationCount; k++) {
        const off = this.buf.readUInt32LE(this.stAt + k * ST + 16);
        let yes = byName.get(off);
        if (yes === undefined) byName.set(off, (yes = COLONY_SHIP.test(this.str(off))));
        if (yes) flags[k] = 1;
      }
      this.colonyShips = flags;
    }
    return this.colonyShips[i] === 1;
  }

  /** The services' bits for names (unknown names are ignored). */
  maskOf(names: readonly string[]): number {
    let m = 0;
    for (const n of names) {
      const i = this.meta.services.indexOf(n);
      if (i >= 0 && i < 32) m |= 1 << i;
    }
    return m >>> 0;
  }

  private row(i: number, sys: number, d: number): StationRow {
    const o = this.stAt + i * ST;
    const so = this.sysAt + sys * SYS;
    const mask = this.buf.readUInt32LE(o + 4);
    const pad = this.padAt(i);
    const day = this.buf.readUInt16LE(o + 14);
    return {
      name: displayStationName(this.str(this.buf.readUInt32LE(o + 16))),
      system: this.str(this.buf.readUInt32LE(so + 12)),
      x: this.buf.readFloatLE(so),
      y: this.buf.readFloatLE(so + 4),
      z: this.buf.readFloatLE(so + 8),
      type: this.meta.types[this.buf[o + 8]!] ?? "",
      pad: pad === 3 ? "L" : pad === 2 ? "M" : pad === 1 ? "S" : "",
      distanceLs: Math.round(this.buf.readFloatLE(o + 10)),
      services: this.meta.services.filter((_s, b) => (mask >>> b) & 1),
      updated: day > 0 ? new Date(EPOCH_MS + day * 86_400_000).toISOString().slice(0, 10) : null,
      distanceLy: Math.round(d * 10) / 10,
      sys: this.pointOf(sys),
    };
  }

  /**
   * The nearest stations to a point that have the services asked for (all of them, or any), a pad at least this
   * big, at most this far from the arrival star; settlements and colonisation construction sites only if asked.
   */
  nearest(q: StationFilter & { from: { x: number; y: number; z: number }; limit?: number }): StationRow[] {
    const ok = this.matcher(q);
    const limit = Math.max(1, Math.min(200, Math.floor(q.limit ?? 30) || 30));
    const best: { i: number; sys: number; d: number }[] = [];
    let worst = Infinity;
    for (let s = 0; s < this.systemCount; s++) {
      const so = this.sysAt + s * SYS;
      const dx = this.buf.readFloatLE(so) - q.from.x;
      const dy = this.buf.readFloatLE(so + 4) - q.from.y;
      const dz = this.buf.readFloatLE(so + 8) - q.from.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (best.length >= limit && d >= worst) continue;
      const first = this.buf.readUInt32LE(so + 16);
      const count = this.buf.readUInt16LE(so + 20);
      for (let i = first; i < first + count; i++) {
        if (!ok(i)) continue;
        best.push({ i, sys: s, d });
        if (best.length > limit) {
          best.sort((a, b) => a.d - b.d);
          best.length = limit;
        }
        if (best.length >= limit) worst = Math.max(...best.map((b) => b.d));
      }
    }
    best.sort((a, b) => a.d - b.d);
    return best.slice(0, limit).map((b) => this.row(b.i, b.sys, b.d));
  }

  /**
   * Whether a station passes the filter: the services asked for (all of them, or any), a pad at least this big, at
   * most this far from the arrival star; settlements and colonisation construction sites only if asked.
   */
  private matcher(q: StationFilter): (i: number) => boolean {
    const want = this.maskOf(q.services ?? []);
    const any = q.mode === "any";
    // A landing pad at least (owner, 2026-10-13: installations, with none, are of no interest).
    const minPad = q.minPad === "L" ? 3 : q.minPad === "M" ? 2 : 1;
    const maxLs = q.maxDistanceLs != null && q.maxDistanceLs > 0 ? q.maxDistanceLs : Infinity;
    const settlementTypes = new Set(["Settlement", "Surface Settlement"].map((t) => this.meta.types.indexOf(t)));
    const constructionTypes = new Set(
      ["Planetary Construction Depot", "Space Construction Depot"].map((t) => this.meta.types.indexOf(t)),
    );
    return (i) => {
      const o = this.stAt + i * ST;
      const mask = this.buf.readUInt32LE(o + 4);
      if (want && (any ? (mask & want) === 0 : (mask & want) >>> 0 !== want)) return false;
      if (this.padAt(i) < minPad) return false;
      const t = this.buf[o + 8]!;
      if (!q.settlements && settlementTypes.has(t)) return false;
      if (!q.construction && (constructionTypes.has(t) || this.isColonyShip(i))) return false;
      return this.buf.readFloatLE(o + 10) <= maxLs;
    };
  }

  /**
   * The stations along a route (GitHub issue #2, 2026-12-02): every station passing the filter whose system lies
   * within the corridor, in the order the route reaches them (then the nearer to the line first); `distanceLy` from
   * `from` (the ship), else from the route's first system. `total`: how many passed. More than `limit` (a route
   * through the bubble has thousands): `spread`, the route cut into `limit` equal stretches and the least detour of
   * each kept (then the nearer the arrival star), so the whole route is shown, not its first few light years.
   */
  alongRoute(
    q: StationFilter & { corridor: Corridor; from?: { x: number; y: number; z: number } | null; limit?: number },
  ): { rows: StationAlongRow[]; total: number; spread: boolean } {
    const ok = this.matcher(q);
    const limit = Math.max(1, Math.min(200, Math.floor(q.limit ?? 100) || 100));
    const from = q.from ?? q.corridor.points[0]!;
    type Hit = { i: number; sys: number; near: NearRoute };
    const hits: Hit[] = [];
    for (let s = 0; s < this.systemCount; s++) {
      const so = this.sysAt + s * SYS;
      const p = { x: this.buf.readFloatLE(so), y: this.buf.readFloatLE(so + 4), z: this.buf.readFloatLE(so + 8) };
      const first = this.buf.readUInt32LE(so + 16);
      const count = this.buf.readUInt16LE(so + 20);
      let near: NearRoute | null | undefined;
      for (let i = first; i < first + count; i++) {
        if (!ok(i)) continue;
        // The route's sums only for a system with a station worth listing, once.
        if (near === undefined) near = nearRoute(q.corridor, p);
        if (!near) break;
        hits.push({ i, sys: s, near });
      }
    }
    let pick = hits;
    const spread = hits.length > limit;
    if (spread) {
      // Each stretch's own list, shortest detour first; then a round: every stretch's best, then every one's second …
      const ls = (h: Hit) => this.buf.readFloatLE(this.stAt + h.i * ST + 10);
      const per = new Map<number, Hit[]>();
      const len = q.corridor.lengthLy || 1;
      for (const h of hits) {
        const k = Math.min(limit - 1, Math.floor((h.near.alongLy / len) * limit));
        const g = per.get(k);
        if (g) g.push(h);
        else per.set(k, [h]);
      }
      const groups = [...per.values()].map((g) => g.sort((a, b) => a.near.detourLy - b.near.detourLy || ls(a) - ls(b)));
      pick = [];
      for (let r = 0; pick.length < limit; r++) {
        let any = false;
        for (const g of groups) {
          if (r >= g.length) continue;
          any = true;
          pick.push(g[r]!);
          if (pick.length >= limit) break;
        }
        if (!any) break;
      }
    }
    pick.sort((a, b) => a.near.alongLy - b.near.alongLy || a.near.offLy - b.near.offLy);
    const r1 = (n: number) => Math.round(n * 10) / 10;
    const rows = pick.slice(0, limit).map((h) => {
      const row = this.row(h.i, h.sys, 0);
      return {
        ...row,
        distanceLy: r1(Math.hypot(row.x - from.x, row.y - from.y, row.z - from.z)),
        alongLy: r1(h.near.alongLy),
        offRouteLy: r1(h.near.offLy),
        detourLy: r1(h.near.detourLy),
        near: h.near.near,
      };
    });
    return { rows, total: hits.length, spread };
  }

  /**
   * One point per system for the map: position, its largest pad, how many stations with a landing pad, its name.
   * Called for every system (its place is its point on the Stations layer); `stations` 0: installations only.
   */
  forEachSystem(
    cb: (x: number, y: number, z: number, bestPad: number, stations: number, name: () => string) => void,
  ): void {
    for (let s = 0; s < this.systemCount; s++) {
      const so = this.sysAt + s * SYS;
      const first = this.buf.readUInt32LE(so + 16);
      const count = this.buf.readUInt16LE(so + 20);
      let pad = 0;
      let padded = 0;
      for (let i = first; i < first + count; i++) {
        const p = this.padAt(i);
        pad = Math.max(pad, p);
        if (p > 0) padded++;
      }
      cb(
        this.buf.readFloatLE(so),
        this.buf.readFloatLE(so + 4),
        this.buf.readFloatLE(so + 8),
        pad,
        padded,
        () => this.str(this.buf.readUInt32LE(so + 12)),
      );
    }
  }

  /**
   * Stations by name (the galaxy map's Find; owner, 2026-10-13: station names searchable, "Station_Name +
   * System_Name if a name for a station is duplicated somewhere else"). A station matches when its name holds the
   * words; with a space in them, "station system" matches too. Names starting with the words come first. `dup`:
   * another station somewhere has the same name (every one of them matches too, so the count is complete).
   * `sys` is the system's place in {@link forEachSystem}, which is the Stations layer's point for it.
   */
  search(
    query: string,
    limit = 12,
    /** Nearest to this first, over every match (review 1.2.16: it took the alphabetically first, then sorted). */
    from?: { x: number; y: number; z: number } | null,
  ): (StationRow & { dup: boolean })[] {
    const q = query.trim().toLowerCase();
    if (q.length < 3) return [];
    const withSystem = q.includes(" ");
    const hits: { i: number; sys: number; starts: boolean; name: string; system: string }[] = [];
    const seen = new Map<string, number>();
    const t = this.searchText();
    let at = t.text.indexOf(q);
    while (at >= 0) {
      const k = lineAt(t.starts, at);
      const start = t.starts[k]!;
      const nameLen = t.nameLen[k]!;
      // Without a space only the name may hold the words; with one, "station system" may too.
      if (withSystem || at + q.length <= start + nameLen) {
        const name = t.text.slice(start, start + nameLen);
        seen.set(name, (seen.get(name) ?? 0) + 1);
        if (hits.length < 50_000) {
          const end = k + 1 < t.starts.length ? t.starts[k + 1]! - 1 : t.text.length;
          hits.push({ i: t.station[k]!, sys: t.sys[k]!, starts: at === start, name, system: t.text.slice(start + nameLen + 1, end) });
        }
      }
      // One hit per station: on to the next line.
      const next = k + 1 < t.starts.length ? t.starts[k + 1]! : t.text.length;
      at = t.text.indexOf(q, next);
    }
    const distOf = (sys: number) => {
      if (!from) return 0;
      const so = this.sysAt + sys * SYS;
      return Math.hypot(
        this.buf.readFloatLE(so) - from.x,
        this.buf.readFloatLE(so + 4) - from.y,
        this.buf.readFloatLE(so + 8) - from.z,
      );
    };
    if (from) {
      const d = new Float64Array(hits.length);
      for (let k = 0; k < hits.length; k++) d[k] = distOf(hits[k]!.sys);
      const order = Array.from(hits.keys()).sort((a, b) => d[a]! - d[b]! || a - b);
      return order.slice(0, limit).map((k) => ({
        ...this.row(hits[k]!.i, hits[k]!.sys, d[k]!),
        dup: (seen.get(hits[k]!.name) ?? 0) > 1,
      }));
    }
    // The first `limit` in name order, kept as they come (a common word matches tens of thousands; sorting them all
    // cost more than finding them). Equal ones keep their order, as a stable sort would.
    const cmp = (a: (typeof hits)[number], b: (typeof hits)[number]) =>
      Number(b.starts) - Number(a.starts) || NAME_ORDER.compare(a.name, b.name) || NAME_ORDER.compare(a.system, b.system);
    const top: typeof hits = [];
    for (const h of hits) {
      if (top.length >= limit && cmp(h, top[top.length - 1]!) >= 0) continue;
      let lo = 0;
      let hi = top.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cmp(top[mid]!, h) <= 0) lo = mid + 1;
        else hi = mid;
      }
      top.splice(lo, 0, h);
      if (top.length > limit) top.pop();
    }
    return top.map((h) => ({ ...this.row(h.i, h.sys, 0), dup: (seen.get(h.name) ?? 0) > 1 }));
  }

  private searchCache: SearchText | null = null;
  /**
   * Every station with a pad as one lowercased line, "name system\n", built on the first search (review 2026-10-10:
   * each keystroke decoded and lowercased all 800 k names again, 75-155 ms). A search is then the string's own
   * indexOf over one text, and a hit's line is found by its start.
   */
  private searchText(): SearchText {
    if (this.searchCache) return this.searchCache;
    const parts: string[] = [];
    const starts: number[] = [];
    const nameLen: number[] = [];
    const station: number[] = [];
    const sys: number[] = [];
    let at = 0;
    for (let s = 0; s < this.systemCount; s++) {
      const so = this.sysAt + s * SYS;
      const first = this.buf.readUInt32LE(so + 16);
      const count = this.buf.readUInt16LE(so + 20);
      let sysName: string | null = null;
      for (let i = first; i < first + count; i++) {
        if (this.padAt(i) === 0) continue; // an installation: no pad, of no interest
        sysName ??= this.systemNameLower(s);
        const name = this.str(this.buf.readUInt32LE(this.stAt + i * ST + 16)).toLowerCase();
        const line = `${name} ${sysName}\n`;
        parts.push(line);
        starts.push(at);
        nameLen.push(name.length);
        station.push(i);
        sys.push(s);
        at += line.length;
      }
    }
    this.searchCache = {
      text: parts.join(""),
      starts: Uint32Array.from(starts),
      nameLen: Uint16Array.from(nameLen),
      station: Uint32Array.from(station),
      sys: Uint32Array.from(sys),
    };
    return this.searchCache;
  }

  /** The stations of the system at a point (the map's hover), nearest system within `withinLy`. */
  stationsNear(p: { x: number; y: number; z: number }, withinLy = 1): StationRow[] {
    let bestS = -1;
    let bestD = withinLy;
    for (let s = 0; s < this.systemCount; s++) {
      const so = this.sysAt + s * SYS;
      const d = Math.hypot(
        this.buf.readFloatLE(so) - p.x,
        this.buf.readFloatLE(so + 4) - p.y,
        this.buf.readFloatLE(so + 8) - p.z,
      );
      if (d <= bestD) {
        bestD = d;
        bestS = s;
      }
    }
    if (bestS < 0) return [];
    const so = this.sysAt + bestS * SYS;
    const first = this.buf.readUInt32LE(so + 16);
    const count = this.buf.readUInt16LE(so + 20);
    const out: StationRow[] = [];
    for (let i = first; i < first + count; i++) if (this.padAt(i) > 0) out.push(this.row(i, bestS, bestD));
    return out;
  }

  /*
    The systems by name: a hash of each lowercased name, sorted, with its record number beside it (audit 2026-10-22).
    A Map of 137 k lowercased names held 12 MB for the life of the index; these two arrays hold 1.1 MB, and a
    look-up checks the few records with its hash against the name itself, lowest record first.
  */
  private nameHashes: Uint32Array | null = null;
  private nameRecords: Uint32Array | null = null;

  private systemNameLower(s: number): string {
    return this.str(this.buf.readUInt32LE(this.sysAt + s * SYS + 12)).toLowerCase();
  }

  /**
   * A system by name, any case (Colonize, 1.3.0: coordinates and station facts before asking EDSM or Spansh): its
   * record number, or -1; the first record when two share a name. The hashes are built on the first call, one pass
   * over the system records.
   */
  systemIndex(name: string): number {
    if (!this.nameHashes || !this.nameRecords) {
      const n = this.systemCount;
      const hashes = new Uint32Array(n);
      for (let s = 0; s < n; s++) hashes[s] = nameHash(this.systemNameLower(s));
      const order = new Uint32Array(n);
      for (let s = 0; s < n; s++) order[s] = s;
      // By hash, then by record, so the first record with a name is met first.
      order.sort((a, b) => hashes[a]! - hashes[b]! || a - b);
      const sorted = new Uint32Array(n);
      for (let i = 0; i < n; i++) sorted[i] = hashes[order[i]!]!;
      this.nameHashes = sorted;
      this.nameRecords = order;
    }
    const want = name.trim().toLowerCase();
    const h = nameHash(want);
    const hashes = this.nameHashes;
    let lo = 0;
    let hi = hashes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (hashes[mid]! < h) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < hashes.length && hashes[i] === h; i++) {
      const s = this.nameRecords[i]!;
      if (this.systemNameLower(s) === want) return s;
    }
    return -1;
  }

  /** A system's coordinates and name as the dump spells it, by name in any case; null when not in the index. */
  system(name: string): { name: string; x: number; y: number; z: number } | null {
    const s = this.systemIndex(name);
    if (s < 0) return null;
    const so = this.sysAt + s * SYS;
    return {
      name: this.str(this.buf.readUInt32LE(so + 12)),
      x: this.buf.readFloatLE(so),
      y: this.buf.readFloatLE(so + 4),
      z: this.buf.readFloatLE(so + 8),
    };
  }

  /** One station by its system's and its own name, any case: type, pad, distance from the arrival star. */
  station(systemName: string, stationName: string): StationRow | null {
    const s = this.systemIndex(systemName);
    if (s < 0) return null;
    const so = this.sysAt + s * SYS;
    const first = this.buf.readUInt32LE(so + 16);
    const count = this.buf.readUInt16LE(so + 20);
    const want = stationName.trim().toLowerCase();
    for (let i = first; i < first + count; i++) {
      const raw = this.str(this.buf.readUInt32LE(this.stAt + i * ST + 16));
      if (raw.toLowerCase() === want || displayStationName(raw).toLowerCase() === want) return this.row(i, s, 0);
    }
    return null;
  }
}

/** {@link StationsIndex.search}'s text: line k starts at `starts[k]`, its name is `nameLen[k]` long. */
interface SearchText {
  text: string;
  starts: Uint32Array;
  nameLen: Uint16Array;
  station: Uint32Array;
  sys: Uint32Array;
}

/** The order `localeCompare` gives, made once: a search sorts up to 50,000 names. */
const NAME_ORDER = new Intl.Collator();

/** The line holding a position: the last start at or before it. */
function lineAt(starts: Uint32Array, pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (starts[mid]! <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** FNV-1a over the UTF-16 code units: the station index's name look-up ({@link StationsIndex.systemIndex}). */
function nameHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function userGalaxyDir(): string {
  return path.join(path.dirname(resolveUserSettingsJsonPath()), "galaxy");
}

/** The downloaded index, else a developer tree's `data/galaxy/stations.bin`. */
export function stationsFilePath(projectRoot = getProjectRoot()): string {
  const own = path.join(userGalaxyDir(), STATIONS_FILE);
  if (existsSync(own)) return own;
  return path.join(projectRoot, "data", "galaxy", STATIONS_FILE);
}

let cached: StationsIndex | null = null;

/*
  Held as read, without looking for the file again (audit 2026-10-22): Colonize asks once per seller row, and that
  was one or two existence checks on disk each time. A download clears it before the new file goes in, and the
  map's idle release lets it go, so the next call finds the file again.
*/
export function loadStationsIndex(): StationsIndex | null {
  if (cached) return cached;
  const file = stationsFilePath();
  if (!existsSync(file)) return null;
  cached = new StationsIndex(readFileSync(file));
  return cached;
}

export function clearStationsIndex(): void {
  cached = null;
}

export interface StationsStatus {
  present: boolean;
  stations: number | null;
  builtAt: string | null;
  dump: string | null;
  bytes: number | null;
  downloading: { done: number; total: number | null } | null;
  error: string | null;
  /** From the release's stations.meta.json: what a download would bring. Null until asked. */
  release: { stations: number; dump: string | null; bytes: number } | null;
}

let downloading: StationsStatus["downloading"] = null;
let lastError: string | null = null;
let release: StationsStatus["release"] = null;
let releaseAskedAt = 0;

/** The header only: the meta JSON, without reading 35 MB. */
function readHeaderMeta(file: string): StationsMeta | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const head = Buffer.alloc(64 * 1024);
    readSync(fd, head, 0, head.length, 0);
    if (head.toString("latin1", 0, 8) !== MAGIC) return null;
    const len = head.readUInt32LE(12);
    return JSON.parse(head.toString("utf8", 16, 16 + len)) as StationsMeta;
  } catch {
    return null;
  } finally {
    if (fd != null) closeSync(fd);
  }
}

export function stationsStatus(): StationsStatus {
  const file = stationsFilePath();
  const present = existsSync(file);
  const meta = present ? (cached?.meta ?? readHeaderMeta(file)) : null;
  return {
    present,
    stations: meta?.stations ?? null,
    builtAt: meta?.builtAt ?? null,
    dump: meta?.dump ?? null,
    bytes: present ? statSync(file).size : null,
    downloading,
    error: lastError,
    release,
  };
}

/**
 * Ask the release what it holds (a few hundred bytes), at most every ten minutes unless `force` (the auto refresh
 * asks on its own schedule). Quiet on failure.
 */
export async function probeStationsRelease(fetchImpl: typeof fetch = fetch, force = false): Promise<void> {
  if (!force && Date.now() - releaseAskedAt < 600_000) return;
  releaseAskedAt = Date.now();
  try {
    const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/${STATIONS_META_REMOTE}`, {
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return;
    const j = (await r.json()) as { stations?: number; dump?: string; bytes?: number };
    if (typeof j.stations === "number" && typeof j.bytes === "number")
      release = { stations: j.stations, dump: j.dump ?? null, bytes: j.bytes };
  } catch {
    /* the button shows no size */
  }
}

/** The release holds other data than the file here (another dump, or another count): a download would bring it. */
export function stationsReleaseIsNewer(s: StationsStatus = stationsStatus()): boolean {
  if (!s.present || !s.release) return false;
  return (s.release.dump != null && s.release.dump !== s.dump) || s.release.stations !== s.stations;
}

/** Download and unpack the index beside the settings; a `.part` until whole, so a cut download is never read. */
export async function downloadStations(onDone: () => void, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (downloading) return;
  lastError = null;
  const dir = userGalaxyDir();
  const part = path.join(dir, `${STATIONS_FILE}.part`);
  try {
    mkdirSync(dir, { recursive: true });
    downloading = { done: 0, total: null };
    const guard = stallGuard(STATIONS_REMOTE);
    const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/${STATIONS_REMOTE}`, { redirect: "follow", signal: guard.signal });
    if (!r.ok || !r.body) throw new Error(`${STATIONS_REMOTE}: HTTP ${r.status}`);
    const total = Number(r.headers.get("content-length"));
    downloading = { done: 0, total: Number.isFinite(total) && total > 0 ? total : null };
    const body = Readable.fromWeb(r.body as import("node:stream/web").ReadableStream<Uint8Array>);
    body.on("data", (chunk: Buffer) => {
      guard.touch();
      if (downloading) downloading = { ...downloading, done: downloading.done + chunk.length };
    });
    await pipeline(body, createGunzip(), createWriteStream(part), { signal: guard.signal }).finally(guard.done);
    new StationsIndex(readFileSync(part)); // refuse a file that is not one before it replaces the old
    clearStationsIndex();
    renameSync(part, path.join(dir, STATIONS_FILE));
    downloading = null;
    onDone();
  } catch (e) {
    downloading = null;
    lastError = errorText(e);
    rmSync(part, { force: true });
  }
}
