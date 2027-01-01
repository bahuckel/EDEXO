/**
 * The neutron stars newer than the star file (server/newerNeutrons.ts): asked of EDEXO-API by map sector along a plan's
 * way, kept in a file, asked again only for what came since, and mixed in with the file's own.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EdexoApiClient } from "../src/server/edexoApiClient.js";
import { setLookupMode } from "../src/server/lookupPolicy.js";
import { parseLiveHops } from "../src/server/neutronLive.js";
import type { NeutronStar } from "../src/server/neutronIndex.js";
import { planNeutronRoute } from "../src/server/neutronRoute.js";
import { mergeSector, NewerNeutrons, NEWER_FROM, sectorsAlong, withNewer } from "../src/server/newerNeutrons.js";
import { SECTOR_ORIGIN, SECTOR_SIZE_LY } from "../src/shared/sectorName.js";

type P = { x: number; y: number; z: number };
type Star = P & { id: bigint; scanned?: boolean; name?: string };
const AXES = ["x", "y", "z"] as const;
const sectorOf = (p: P) => AXES.map((a) => Math.floor((p[a] - SECTOR_ORIGIN[a]) / SECTOR_SIZE_LY));

/** A sector as the service answers it. */
function packed(stars: Star[]) {
  const buf = Buffer.alloc(stars.length * 16);
  const names: Record<string, string> = {};
  stars.forEach((s, i) => {
    sectorOf(s).forEach((n, k) => buf.writeUInt16LE((s[AXES[k]!] - SECTOR_ORIGIN[AXES[k]!] - n * SECTOR_SIZE_LY) * 32, i * 16 + k * 2));
    buf.writeUInt16LE(s.scanned ? 1 : 0, i * 16 + 6);
    buf.writeBigUInt64LE(s.id, i * 16 + 8);
    if (s.name) names[i] = s.name;
  });
  return { n: stars.length, stars: buf.toString("base64"), ...(Object.keys(names).length ? { names } : {}) };
}

/** A service with these stars (`added`: when each came); what it was asked is in `asks`. */
function service(stars: (Star & { added?: number })[], more: { fits?: number; status?: number } = {}) {
  const asks: number[][][] = [];
  let asOf = 1000;
  const api = new EdexoApiClient({
    base: "http://service",
    isEnabled: () => true,
    post: async (_url, body) => {
      const sectors = (JSON.parse(body) as { sectors: number[][] }).sectors;
      asks.push(sectors);
      if (more.status) return { status: more.status, body: "{}" } as never;
      const out = Object.fromEntries(
        sectors.slice(0, more.fits ?? sectors.length).map((s) => [
          s.slice(0, 3).join(),
          packed(stars.filter((t) => sectorOf(t).join() === s.slice(0, 3).join() && (t.added ?? 0) >= s[3]!)),
        ]),
      );
      return { status: 200, body: JSON.stringify({ asOf, sectors: out }) } as never;
    },
  });
  return { api, asks, later: (t: number) => (asOf = t) };
}

/** The star file's part of an index. */
const indexOf = (stars: NeutronStar[], ids: bigint[] = []) => ({
  within: (p: P, r: number) => stars.filter((s) => Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) <= r),
  nameOf: (i: number) => `N${i}`,
  addressOf: (i: number) => i,
  sectorIds: () => new Set(ids),
});

const SOL = { name: "Sol", x: 0, y: 0, z: 0 };
const END = { name: "End", x: 900, y: 0, z: 0 };
const A: Star = { id: 101n, x: 100, y: 0, z: 0, name: "Somebody's Star" };
const B: Star = { id: 102n, x: 400, y: 0, z: 0, scanned: true };

let dir: string;
let now: number;
const keeper = () => new NewerNeutrons(() => path.join(dir, "newer.json"), () => now);

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-newer-"));
  now = 1_800_000_000_000;
  vi.stubEnv("EDEXO_API_URL", "http://service");
  setLookupMode("api-then-others");
});
afterEach(() => {
  vi.unstubAllEnvs();
  setLookupMode("api-then-others");
  rmSync(dir, { recursive: true, force: true });
});

describe("the sectors along a way", () => {
  it("are the ones it comes through, and those within reach beside it, each once", () => {
    const at = { x: SECTOR_ORIGIN.x + 10.5 * SECTOR_SIZE_LY, y: SECTOR_ORIGIN.y + 10.5 * SECTOR_SIZE_LY, z: SECTOR_ORIGIN.z + 10.5 * SECTOR_SIZE_LY };
    const to = { ...at, x: at.x + 2 * SECTOR_SIZE_LY };
    expect(sectorsAlong([at, to], 100)).toEqual([[10, 10, 10], [11, 10, 10], [12, 10, 10]]);
    expect(sectorsAlong([at, to, at], 100)).toHaveLength(3);
    expect(sectorsAlong([at, to], 700)).toHaveLength(3 + 2 + 3 * 4); // one more at each end, and the four beside each
    expect(sectorsAlong([at], 100)).toEqual([]);
  });
});

describe("asking and keeping", () => {
  it("asks once for a way's sectors, keeps the answer in its file, and a start later needs no question", async () => {
    const s = service([A, B]);
    const got = await keeper().along(indexOf([]), [SOL, END], 1000, s.api);
    expect(got!.stars.map((t) => [t.i, t.x, t.routeOnly])).toEqual([[NEWER_FROM, 100, true], [NEWER_FROM + 1, 400, undefined]]);
    expect(s.asks).toHaveLength(1);
    expect(s.asks[0]!.every((a) => a[3] === 0)).toBe(true);
    const again = keeper();
    expect((await again.along(indexOf([]), [SOL, END], 1000, s.api))!.stars).toHaveLength(2);
    expect(s.asks).toHaveLength(1);
  });

  it("asks half a day later for what came since, and puts it onto what it had", async () => {
    const stars: (Star & { added?: number })[] = [A, B];
    const s = service(stars);
    const k = keeper();
    await k.along(indexOf([]), [SOL, END], 1000, s.api);
    now += 13 * 3_600_000;
    s.later(2000);
    stars.push({ id: 103n, x: 500, y: 0, z: 0, added: 1500 }, { ...A, scanned: true, added: 1500 });
    stars.splice(0, 1);
    const got = await k.along(indexOf([]), [SOL, END], 1000, s.api);
    expect(s.asks[1]!.every((a) => a[3] === 1000)).toBe(true);
    expect(got!.stars.map((t) => [t.x, t.routeOnly]).sort()).toEqual([[100, undefined], [400, undefined], [500, true]]);
    // Two months on all of it again: a star taken out by the service goes.
    now += 61 * 86_400_000;
    stars.splice(0, 1);
    expect((await k.along(indexOf([]), [SOL, END], 1000, s.api))!.stars).toHaveLength(2);
    expect(s.asks[2]!.every((a) => a[3] === 0)).toBe(true);
  });

  it("goes on asking for the sectors an answer had no room for, and stops when none comes", async () => {
    const s = service([A, B], { fits: 3 });
    const all = sectorsAlong([SOL, END]).length;
    expect((await keeper().along(indexOf([]), [SOL, END], 1000, s.api))!.stars).toHaveLength(2);
    expect(s.asks).toHaveLength(Math.ceil(all / 3));
    const none = service([A], { fits: 0 });
    dir = mkdtempSync(path.join(tmpdir(), "edexo-newer-"));
    expect(await keeper().along(indexOf([]), [SOL, END], 1000, none.api)).toBeNull();
    expect(none.asks).toHaveLength(1);
  });

  it("leaves a service alone that does not have the question yet, and plans without", async () => {
    const s = service([A], { status: 404 });
    const k = keeper();
    expect(await k.along(indexOf([]), [SOL, END], 1000, s.api)).toBeNull();
    await k.along(indexOf([]), [SOL, END], 1000, s.api);
    expect(s.asks).toHaveLength(1);
    now += 2 * 3_600_000;
    await k.along(indexOf([]), [SOL, END], 1000, s.api);
    expect(s.asks).toHaveLength(2);
  });

  it("does not ask with EDEXO-API switched off in Options, and reads what it kept", async () => {
    const s = service([A, B]);
    await keeper().along(indexOf([]), [SOL, END], 1000, s.api);
    setLookupMode("others-only");
    now += 100 * 86_400_000;
    expect((await keeper().along(indexOf([]), [SOL, END], 1000, s.api))!.stars).toHaveLength(2);
    expect(s.asks).toHaveLength(1);
  });

  it("does not hold up a plan for a slow answer, and has it for the next one", async () => {
    let answer!: () => void;
    const inner = service([A]);
    const api = new EdexoApiClient({
      base: "http://service",
      isEnabled: () => true,
      post: async (url, body, headers, ms) => {
        await new Promise<void>((go) => (answer = go));
        return (inner.api as unknown as { post: (...a: unknown[]) => Promise<never> }).post(url, body, headers, ms);
      },
    });
    const k = keeper();
    expect(await k.along(indexOf([]), [SOL, END], 20, api)).toBeNull();
    answer();
    await vi.waitFor(async () => expect((await k.along(indexOf([]), [SOL, END], 0, api))?.stars).toHaveLength(1));
  });

  it("reads past a broken file and a broken sector", async () => {
    writeFileSync(path.join(dir, "newer.json"), "{ no json");
    const s = service([A]);
    expect((await keeper().along(indexOf([]), [SOL, END], 1000, s.api))!.stars).toHaveLength(1);
    const j = JSON.parse(readFileSync(path.join(dir, "newer.json"), "utf8")) as { sectors: Record<string, { n: number }> };
    for (const v of Object.values(j.sectors)) v.n += 1;
    writeFileSync(path.join(dir, "newer.json"), JSON.stringify(j));
    expect((await keeper().along(indexOf([]), [SOL, END], 1000, s.api))!.stars).toHaveLength(1);
    expect(s.asks).toHaveLength(2);
  });

  it("asks nothing for an index that is no star file (none downloaded)", async () => {
    const s = service([A]);
    expect(await keeper().along(null, [SOL, END], 1000, s.api)).toBeNull();
    expect(s.asks).toHaveLength(0);
  });
});

describe("in a plan", () => {
  it("they stand beside the file's stars, without the ones it has", async () => {
    const s = service([A, B]);
    const known = indexOf([{ i: 7, x: 400, y: 0, z: 0, scoopLs: null }], [B.id]);
    const newer = (await keeper().along(known, [SOL, END], 1000, s.api))!;
    expect(newer.stars).toHaveLength(1);
    const index = withNewer(known, newer);
    expect(index.within(SOL, 1000).map((t) => index.nameOf(t.i)).sort()).toEqual(["N7", "Somebody's Star"]);
    expect([7, NEWER_FROM].map((i) => index.addressOf!(i))).toEqual([7, 101]);
    // How dense the stars stand is the file's to say: these are there only along the straight way.
    const counts = { x0: 0, y0: 0, z0: 0, nx: 1, ny: 1, nz: 1, n: new Uint16Array(1) };
    expect(await withNewer({ ...known, starCounts: async () => counts }, newer).starCounts!()).toBe(counts);
    const route = await planNeutronRoute(index, [SOL, END], { rangeLy: 100, boost: 4, jumpsPerTank: 10, jumpsNow: 10 }, 200);
    expect(route.hops.filter((h) => h.routeOnly).map((h) => [h.name, h.address])).toEqual([["Somebody's Star", 101]]);
    // The flown route keeps the mark.
    expect(parseLiveHops(route.hops)!.map((h) => h.routeOnly)).toEqual(route.hops.map((h) => h.routeOnly));
  });

  it("a star that came twice is kept once, as it is now", () => {
    const m = mergeSector(packed([A, B]), packed([{ ...A, scanned: true, name: "New Name" }]));
    expect(m.n).toBe(2);
    expect(m.names).toEqual({ 0: "New Name" });
    expect(Buffer.from(m.stars, "base64").readUInt16LE(6)).toBe(1);
  });
});
