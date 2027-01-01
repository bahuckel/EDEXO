/**
 * The neutron stars the star file (neutronIndex.ts) does not have yet, from EDEXO-API: ones scanned since the file was
 * made, and ones only a plotted route has shown so far (the game names every system's star class on a route, visited or
 * not). Asked for by map sector (1,280 ly) along the way a plan goes, and kept beside the settings: a sector asked for
 * once is asked again after half a day, and then only for what came since. Nothing to download by hand, and a plan never
 * waits long for it: what has not come by then is there for the next one.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { writeFileAtomicAsync } from "./atomicWrite.js";
import { sharedEdexoApi, type EdexoApiClient } from "./edexoApiClient.js";
import { loadSectorNames } from "./expedition.js";
import { edexoApiFirst } from "./lookupPolicy.js";
import type { NeutronIndex, NeutronStar } from "./neutronIndex.js";
import { getProjectRoot } from "./paths.js";
import { userGalaxyDir } from "./releaseFile.js";
import { predictedGrid } from "./starGrid.js";
import { proceduralSystemName } from "../shared/id64.js";
import { SECTOR_ORIGIN, SECTOR_SIZE_LY } from "../shared/sectorName.js";

type Pt = { x: number; y: number; z: number };
type Sector = [number, number, number];

/** Record numbers of these stars in the planner's index start here: above the file's, below secondNeutrons.ts's. */
export const NEWER_FROM = 1 << 28;
/** One star: x, y, z from the sector's corner (1/32 ly, u16), 1 when somebody scanned it (u16), id64 (u64). */
const STAR_B = 16;
const GRID_LY = 80;
/** Sectors a request may name (the service's own limit). */
const ASK_MAX = 128;
/** A sector is asked about again after this, for what came since ... */
const AGAIN_MS = 12 * 3_600_000;
/** ... and whole after this: a star that turned out to be none goes then. */
const WHOLE_AGAIN_MS = 60 * 86_400_000;
/** An EDEXO-API that does not have the question yet is not asked again for so long. */
const NOT_THERE_MS = 3_600_000;
const ASK_TIMEOUT_MS = 20_000;

/** What is kept of a sector, as the service answers it. */
interface Kept {
  /** The service's `asOf` (epoch seconds), and when all of it was asked for (ms). */
  asOf: number;
  whole: number;
  /** When it was last asked for (ms). */
  at: number;
  n: number;
  stars: string;
  names?: Record<string, string>;
}

/** The sectors within `beside` ly of the way through these points, in its order. */
export function sectorsAlong(points: readonly Pt[], beside?: number): Sector[] {
  const O = [SECTOR_ORIGIN.x, SECTOR_ORIGIN.y, SECTOR_ORIGIN.z];
  const out = new Map<string, Sector>();
  for (let i = 0; i + 1 < points.length; i++) {
    const [p, q] = [points[i]!, points[i + 1]!].map((w) => [w.x, w.y, w.z]) as [number[], number[]];
    const length = Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!, q[2]! - p[2]!);
    const r = beside ?? besideLy(length);
    const steps = Math.max(1, Math.ceil(length / 200));
    for (let s = 0; s <= steps; s++) {
      const at = p.map((v, k) => v + ((q[k]! - v) * s) / steps);
      const lo = at.map((v, k) => Math.floor((v - r - O[k]!) / SECTOR_SIZE_LY));
      const hi = at.map((v, k) => Math.floor((v + r - O[k]!) / SECTOR_SIZE_LY));
      for (let x = lo[0]!; x <= hi[0]!; x++)
        for (let y = lo[1]!; y <= hi[1]!; y++)
          for (let z = lo[2]!; z <= hi[2]!; z++) {
            const c: Sector = [x, y, z];
            if (c.some((v) => v < 0 || v > 255) || out.has(c.join())) continue;
            const gap = Math.hypot(...c.map((v, k) => Math.max(O[k]! + v * SECTOR_SIZE_LY - at[k]!, 0, at[k]! - O[k]! - (v + 1) * SECTOR_SIZE_LY)));
            if (gap <= r) out.set(c.join(), c);
          }
    }
  }
  return [...out.values()];
}

/** How far off the straight line a plan goes: the further the trip, the more a way round pays. */
const besideLy = (length: number): number => Math.min(1500, Math.max(600, length * 0.05));

/** A sector of an answer, checked; null when it is none. */
function sectorOf(v: unknown): Pick<Kept, "n" | "stars" | "names"> | null {
  const o = v as { n?: unknown; stars?: unknown; names?: unknown } | null;
  if (!o || typeof o !== "object" || typeof o.n !== "number" || typeof o.stars !== "string") return null;
  if (Buffer.byteLength(o.stars, "base64") !== o.n * STAR_B) return null;
  const names = Object.entries((o.names ?? {}) as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].length <= 80);
  return { n: o.n, stars: o.stars, ...(names.length ? { names: Object.fromEntries(names) } : {}) };
}

/** What came since, put onto what was kept: a star in both is the newer one's. */
export function mergeSector(old: Pick<Kept, "n" | "stars" | "names">, fresh: Pick<Kept, "n" | "stars" | "names">): Pick<Kept, "n" | "stars" | "names"> {
  const byId = new Map<bigint, { rec: Buffer; name?: string }>();
  for (const s of [old, fresh]) {
    const buf = Buffer.from(s.stars, "base64");
    for (let i = 0; i < s.n; i++) byId.set(buf.readBigUInt64LE(i * STAR_B + 8), { rec: buf.subarray(i * STAR_B, (i + 1) * STAR_B), name: s.names?.[i] });
  }
  const rows = [...byId.values()];
  const names = Object.fromEntries(rows.flatMap((r, i) => (r.name ? [[i, r.name]] : [])));
  return { n: rows.length, stars: Buffer.concat(rows.map((r) => r.rec)).toString("base64"), ...(Object.keys(names).length ? { names } : {}) };
}

/** The newer stars along one way, ready for a plan. */
export interface NewerStars {
  stars: NeutronStar[];
  grid: ReturnType<typeof predictedGrid<NeutronStar>>;
  /** By place in `stars`: the address, and the name where the address does not give it. */
  ids: bigint[];
  names: Map<number, string>;
}

type Known = Pick<NeutronIndex, "within" | "nameOf"> & Partial<Pick<NeutronIndex, "eachToward" | "addressOf" | "starCounts" | "sectorIds">>;

const FILE = "neutrons-newer.json";

export class NewerNeutrons {
  private kept: Map<string, Kept> | null = null;
  private built: { index: Known; sectors: Set<string>; stars: NewerStars } | null = null;
  private asking: Promise<void> = Promise.resolve();
  private notThereUntil = 0;

  constructor(
    private readonly file: () => string = () => path.join(userGalaxyDir(), FILE),
    private readonly now: () => number = Date.now,
  ) {}

  /** Lets go of the memory (galaxyMemory.ts); the file stays. */
  clear(): void {
    this.kept = null;
    this.built = null;
  }

  private load(): Map<string, Kept> {
    if (this.kept) return this.kept;
    const out = new Map<string, Kept>();
    try {
      if (existsSync(this.file())) {
        const j = JSON.parse(readFileSync(this.file(), "utf8")) as { version?: number; sectors?: Record<string, Kept> };
        if (j.version === 1)
          for (const [k, v] of Object.entries(j.sectors ?? {})) {
            const s = sectorOf(v);
            if (s && [v.asOf, v.whole, v.at].every((t) => Number.isFinite(t))) out.set(k, { ...s, asOf: v.asOf, whole: v.whole, at: v.at });
          }
      }
    } catch {
      // Unreadable: asked for again.
    }
    return (this.kept = out);
  }

  /**
   * The newer stars along the way through these points, those `index` has left out; null when there are none. What is
   * missing is asked for first, for `waitMs` at the longest; the rest of it still comes, for the next plan.
   */
  async along(index: Known | null, points: readonly Pt[], waitMs: number, api: EdexoApiClient = sharedEdexoApi()): Promise<NewerStars | null> {
    if (!index?.sectorIds) return null;
    const sectors = sectorsAlong(points);
    const asked = this.askAfterTheLast(sectors, api);
    if (waitMs > 0) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([asked, new Promise<void>((go) => (timer = setTimeout(go, waitMs)))]);
      clearTimeout(timer);
    }
    return this.build(index, sectors);
  }

  /** One run at a time: two plans along one way ask for it once. */
  private askAfterTheLast(sectors: Sector[], api: EdexoApiClient): Promise<void> {
    return (this.asking = this.asking.then(() => this.ask(sectors, api)).catch((e) => console.warn("[edexo-compare] newer neutron stars:", e)));
  }

  private async ask(sectors: Sector[], api: EdexoApiClient): Promise<void> {
    const now = this.now();
    if (now < this.notThereUntil || !edexoApiFirst("systems") || !api.usable) return;
    const kept = this.load();
    let left = sectors.filter((s) => {
      const k = kept.get(s.join());
      return !k || now - k.at >= AGAIN_MS;
    });
    let changed = false;
    while (left.length) {
      const part = left.slice(0, ASK_MAX);
      const body = { sectors: part.map((s) => [...s, this.since(kept.get(s.join()), now)]) };
      const r = await api.postJsonAnswer<{ asOf?: number; sectors?: Record<string, unknown> }>("/v1/neutrons", body, ASK_TIMEOUT_MS);
      if (r.value === null) this.notThereUntil = now + NOT_THERE_MS;
      const asOf = r.value?.asOf;
      if (!r.value?.sectors || typeof asOf !== "number") break;
      const came = new Set<string>();
      for (const s of part) {
        const key = s.join();
        const fresh = sectorOf(r.value.sectors[key]);
        if (!fresh) continue;
        came.add(key);
        const old = kept.get(key);
        const since = old && this.since(old, now) > 0 ? old : null;
        kept.set(key, { ...(since ? (fresh.n ? mergeSector(since, fresh) : since) : fresh), asOf, whole: since?.whole ?? now, at: now });
      }
      // The service leaves out what did not fit its answer: those go again. None at all would go on for ever.
      if (!came.size) break;
      changed = true;
      left = left.filter((s) => !came.has(s.join()));
    }
    if (!changed) return;
    this.built = null;
    await writeFileAtomicAsync(this.file(), JSON.stringify({ version: 1, sectors: Object.fromEntries(kept) }));
  }

  private since(k: Kept | undefined, now: number): number {
    return k && now - k.whole < WHOLE_AGAIN_MS ? k.asOf : 0;
  }

  /** The stars of these sectors, as the planner takes them; the last ones built stay for the plans after it. */
  private build(index: Known, sectors: Sector[]): NewerStars | null {
    const kept = this.load();
    const full = sectors.filter((s) => (kept.get(s.join())?.n ?? 0) > 0);
    const last = this.built;
    if (last?.index === index && full.every((s) => last.sectors.has(s.join()))) return last.stars.stars.length ? last.stars : null;
    const stars: NeutronStar[] = [];
    const ids: bigint[] = [];
    const names = new Map<number, string>();
    for (const s of full) {
      const k = kept.get(s.join())!;
      const had = index.sectorIds!(...s);
      const buf = Buffer.from(k.stars, "base64");
      const [x0, y0, z0] = [SECTOR_ORIGIN.x + s[0] * SECTOR_SIZE_LY, SECTOR_ORIGIN.y + s[1] * SECTOR_SIZE_LY, SECTOR_ORIGIN.z + s[2] * SECTOR_SIZE_LY];
      for (let j = 0; j < k.n; j++) {
        const o = j * STAR_B;
        const id = buf.readBigUInt64LE(o + 8);
        if (had.has(id)) continue;
        const name = k.names?.[j];
        if (name) names.set(stars.length, name);
        stars.push({
          i: NEWER_FROM + stars.length,
          x: x0 + buf.readUInt16LE(o) / 32,
          y: y0 + buf.readUInt16LE(o + 2) / 32,
          z: z0 + buf.readUInt16LE(o + 4) / 32,
          scoopLs: null,
          ...(buf.readUInt16LE(o + 6) ? {} : { routeOnly: true }),
        });
        ids.push(id);
      }
    }
    const built: NewerStars = { stars, grid: predictedGrid(stars, GRID_LY), ids, names };
    this.built = { index, sectors: new Set(full.map((s) => s.join())), stars: built };
    return stars.length ? built : null;
  }
}

export const newerNeutrons = new NewerNeutrons();

/** The file's neutron stars with these beside them. */
export function withNewer(known: Known, newer: NewerStars, root = getProjectRoot()): Known {
  const { eachToward, addressOf, starCounts } = known;
  const { grid, ids, names } = newer;
  const sectors = loadSectorNames(root);
  return {
    within(p, r) {
      const out = known.within(p, r);
      grid.within(p, r, (s) => out.push(s));
      return out;
    },
    // Absent where the index has none: the planner then goes by `within`.
    ...(eachToward
      ? {
          eachToward(p, r, to, visit, floor) {
            eachToward.call(known, p, r, to, visit, floor);
            grid.eachToward(p, r, to, visit, floor);
          },
        }
      : {}),
    // The file's alone: these are there only beside the straight way, which would look the denser for it.
    ...(starCounts ? { starCounts: (signal) => starCounts.call(known, signal) } : {}),
    nameOf(i) {
      if (i < NEWER_FROM) return known.nameOf(i);
      const j = i - NEWER_FROM;
      return names.get(j) ?? proceduralSystemName(ids[j]!, (x, y, z) => sectors.byCell.get(`${x},${y},${z}`)?.name ?? null) ?? `Neutron star ${ids[j]}`;
    },
    addressOf: (i) => (i < NEWER_FROM ? (addressOf?.call(known, i) ?? 0) : Number(ids[i - NEWER_FROM]!)),
  };
}
