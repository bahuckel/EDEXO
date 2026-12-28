/**
 * The Expedition's "High helium" (server/expeditionHelium.ts): what a boxel reads and from where, the order, the area, the
 * boxel's name, finished boxels left out, and the commander's own readings over the files'.
 */
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BoxelLookupRecord, BoxelLookupService, LookupSystemFacts } from "../src/server/boxelLookup.js";
import { loadHeliumTable } from "../src/server/boxelHelium.js";
import { fileMetalOf, loadMetalTable, metalBoxelsIn } from "../src/server/boxelMetal.js";
import type { BioIndex } from "../src/server/bioIndex.js";
import { boxelsWithin, loadSectorNames, systemPrefixOf } from "../src/server/expedition.js";
import { recordedInBoxels } from "../src/server/expeditionRows.js";
import { heliumOfReading } from "../src/server/expeditionHelium.js";
import { knownSystemsOf } from "../src/server/expeditionKnown.js";
import { clearExpeditionCache, expeditionCandidates, expeditionField, type ExpeditionDeps } from "../src/server/expeditionService.js";
import { parseTarget } from "../src/server/expeditionTargets.js";
import { boxelFinished, setGalaxyHuntLookupService, systemStateOf } from "../src/server/galaxyHuntLookups.js";
import { GameStateStore } from "../src/server/gameState.js";
import { boxelOfAddress } from "../src/server/ownBoxels.js";
import { loadPriceList } from "../src/server/priceList.js";
import { loadRegionMap } from "../src/server/regionMapData.js";
import { MASS_CODE_LETTERS } from "../src/shared/boxelAdvice.js";
import { parseBoxelNameFilter } from "../src/shared/boxelNameFilter.js";
import { factorForHelium, heliumFromFactor, HELIUM_FLOORS, starReadingHolds } from "../src/shared/heliumFromStars.js";
import { id64Boxel } from "../src/shared/id64.js";

const root = path.resolve(__dirname, "..");
const from = { x: 0, y: 0, z: 20000 };
const deps = (store: GameStateStore | null = null): ExpeditionDeps => ({
  root,
  index: null,
  prices: loadPriceList(root),
  species: [],
  regionMap: loadRegionMap(root),
  catalogue: null,
  store,
});
const search = (over: Partial<Parameters<typeof expeditionField>[0]> & { helium?: number; named?: string }, store: GameStateStore | null = null) => {
  const { helium = 29.5, named, ...rest } = over;
  return expeditionField(
    { from, radiusLy: 3000, jumpRangeLy: 70, limit: 500, target: { kind: "helium", min: helium }, name: parseBoxelNameFilter(named), ...rest },
    deps(store),
  );
};

const facts = (over: Partial<LookupSystemFacts> = {}): LookupSystemFacts => ({
  mainStar: "K", otherStars: [], starClasses: [], bodyCount: 5, notables: [], bodyTypes: [], species: [], counted: true, ...over,
});
const records = new Map<string, BoxelLookupRecord>();
const lookedUp = (prefix: string, systems: LookupSystemFacts[], complete = true) =>
  records.set(prefix, { prefix, fetchedAt: "2026-12-20T00:00:00.000Z", complete, systems: Object.fromEntries(systems.map((s, i) => [String(i), s])) });
const service: BoxelLookupService = { get: (p) => records.get(p) ?? null, status: () => null, start: () => true, stop() {}, highest: async () => null };

afterEach(() => {
  records.clear();
  setGalaxyHuntLookupService(null);
  clearExpeditionCache();
});

describe("helium from a boxel's stars", () => {
  it("rises with the star's temperature, and back", () => {
    for (const code of ["b", "c", "d", "e"]) {
      let last = 0;
      for (let f = 0.965; f <= 1.0145; f += 0.0005) {
        const h = heliumFromFactor(code, f, 1)!;
        expect(h.pct).toBeGreaterThanOrEqual(last);
        last = h.pct;
        expect(factorForHelium(code, h.pct)).toBeCloseTo(f, 4);
      }
      expect(last).toBeGreaterThan(33);
    }
    expect(heliumFromFactor("d", 1, 1)!.pct).toBeCloseTo(25.78, 2);
  });
  it("says nothing where it cannot: other mass codes, a lone star read too high", () => {
    expect(heliumFromFactor("g", 1, 3)).toBeNull();
    expect(heliumFromFactor("d", 1.015, 1)).toBeNull();
    expect(heliumFromFactor("d", 1.015, 2)).not.toBeNull();
    expect(starReadingHolds(1.02, 9)).toBe(false);
    expect(factorForHelium("h", 26)).toBe(Infinity);
    expect(factorForHelium("d", 50)).toBe(Infinity);
  });
  it("is told as expected with its margin, a gas giant's as measured", () => {
    expect(heliumOfReading("d", { value: 1.012, n: 1, from: "star" })).toMatchObject({ from: "star", margin: expect.any(Number), rich: expect.any(Number) });
    expect(heliumOfReading("d", { value: 33, n: 1, from: "edastro" })).not.toHaveProperty("margin");
  });
});

describe("the walk over the metallicity file", () => {
  it("gives the boxels a look-up of each gives, at their places", () => {
    const table = loadMetalTable(root)!;
    const code = MASS_CODE_LETTERS.indexOf("e");
    const grid = id64Boxel(boxelBase("e"))!.grid;
    const box = { min: grid.map((v) => v - 12) as [number, number, number], max: grid.map((v) => v + 12) as [number, number, number] };
    const walked = new Map<number, [number, number]>();
    for (const _ of metalBoxelsIn(table, code, box, 0, (base, x, y, z, factor, n) => {
      expect(id64Boxel(base)!.grid).toEqual([x, y, z]);
      walked.set(base, [factor, n]);
    }));
    expect(walked.size).toBeGreaterThan(20);
    let found = 0;
    for (let x = box.min[0]; x <= box.max[0]; x++)
      for (let y = box.min[1]; y <= box.max[1]; y++)
        for (let z = box.min[2]; z <= box.max[2]; z++) {
          const base = baseOf("e", [x, y, z]);
          const m = fileMetalOf(table, code, base);
          expect(walked.get(base) ?? null).toEqual(m ? [m.factor, m.witnesses] : null);
          if (m) found++;
        }
    expect(found).toBe(walked.size);
  });
});

/** A boxel's system 0 address from its place on the grid (z, y, x from the low end: shared/id64.ts). */
function baseOf(code: string, [x, y, z]: readonly number[]): number {
  const mc = MASS_CODE_LETTERS.indexOf(code as "a");
  return ((x! * 2 ** (13 - mc) + y!) * 2 ** (14 - mc) + z!) * 8 + mc;
}
/** The boxel of a mass code the search starts in. */
function boxelBase(code: string): number {
  const size = 10 * 2 ** MASS_CODE_LETTERS.indexOf(code as "a");
  return baseOf(code, [(from.x + 49985) / size, (from.y + 40985) / size, (from.z + 24105) / size].map(Math.floor));
}

describe("a search for high helium", () => {
  it("lists the nearest first, each with its reading and where it is from", async () => {
    const f = await search({ helium: 29.5 });
    expect(f).toMatchObject({ target: "helium:29.5", helium: { min: 29.5, first: "near" }, radiusLy: 3000 });
    expect(f.boxels.length).toBeGreaterThan(10);
    const far = f.boxels.filter((b) => !b.here).map((b) => b.distanceLy);
    expect(far).toEqual([...far].sort((a, b) => a - b));
    expect(f.boxels.every((b) => b.helium!.pct >= 29.5 && b.distanceLy <= 3000)).toBe(true);
    const sources = new Set(f.boxels.map((b) => b.helium!.from));
    expect([...sources].sort()).toEqual(["edastro", "star"]);
  });

  it("leaves out none of the measured ones", async () => {
    const f = await search({ helium: 29.5 });
    const got = new Set(f.boxels.map((b) => b.name));
    expect(f.scored).toBe(f.boxels.length);
    let near = 0;
    for (const [base, h] of loadHeliumTable(root)!.boxels) {
      const at = id64Boxel(base)!;
      if (h.helium < 29.5 || Math.hypot(at.center.x - from.x, at.center.y - from.y, at.center.z - from.z) > 3000) continue;
      near++;
      const row = f.boxels.find((b) => Math.abs(b.center.x - at.center.x) < 1 && Math.abs(b.center.y - at.center.y) < 1 && Math.abs(b.center.z - at.center.z) < 1 && b.code === at.code);
      expect(row?.helium?.from).toBe("edastro");
      // The a, f, g and h ones come from the other file of the same readings, rounded its own way.
      expect(Math.abs(row!.helium!.pct - h.helium)).toBeLessThan(0.11);
    }
    expect(near).toBeGreaterThan(3);
    expect(got.size).toBe(f.boxels.length);
  });

  it("puts the most helium first when asked", async () => {
    const f = await search({ helium: 0, first: "high" });
    const pct = f.boxels.map((b) => b.helium!.pct);
    expect(pct).toEqual([...pct].sort((a, b) => b - a));
    expect(pct[0]).toBeGreaterThan(29.5);
    expect(f.boxels).toHaveLength(500);
  });

  it("over the whole galaxy finds the same nearest ones, and says how far it looked", async () => {
    const sphere = await search({ helium: 29.5, limit: 10 });
    const f = await search({ helium: 29.5, limit: 10, galaxy: true });
    expect(f.galaxy).toBe(true);
    expect(f.helium!.withinLy).toBeGreaterThan(0);
    expect(f.boxels.map((b) => b.name)).toEqual(sphere.boxels.map((b) => b.name));
  });

  it("over the whole galaxy by letters goes past the near areas, nearest first, the same as sphere by sphere", async () => {
    const f = await search({ helium: 29.5, galaxy: true, named: "GG-" });
    expect(f.boxels.length).toBeGreaterThan(20);
    expect(f.boxels.every((b) => / GG-[A-Z] /.test(b.name!))).toBe(true);
    const far = f.boxels.map((b) => b.distanceLy);
    expect(far).toEqual([...far].sort((a, b) => a - b));
    const high = await search({ helium: 29.5, galaxy: true, named: "GG-", first: "high" });
    expect(high.boxels.map((b) => b.name).sort()).toEqual(f.boxels.map((b) => b.name).sort());
    expect(high.boxels[0]!.helium!.pct).toBe(Math.max(...f.boxels.map((b) => b.helium!.pct)));
  });

  it("follows a sector's name, along a route its corridor, and lists nothing for a sector that is none", async () => {
    const sector = await search({ helium: 0, named: "Eol Prou", radiusLy: 250, limit: 20 });
    expect(sector).toMatchObject({ sector: "Eol Prou", name: "Eol Prou" });
    expect(sector.boxels.length).toBe(20);
    expect(sector.boxels.every((b) => b.name!.startsWith("Eol Prou "))).toBe(true);
    const to = { x: 0, y: 0, z: 17000 };
    const route = await search({ helium: 29.5, to, widthLy: 250 });
    expect(route.boxels.length).toBeGreaterThan(0);
    expect(route.boxels.every((b) => b.detourLy != null && b.offLy! <= 250 + b.cubeLy)).toBe(true);
    const none = await search({ named: "Nosuch GG-", galaxy: true });
    expect(none).toMatchObject({ noSector: "Nosuch", scored: 0, boxels: [] });
  });

  it("reads its target from the query and back", () => {
    expect(parseTarget("helium:27.6")).toEqual({ kind: "helium", min: 27.6 });
    expect(parseTarget("helium:900")).toEqual({ kind: "helium", min: 60 });
    expect(parseTarget("helium:x")).toEqual({ kind: "exobio" });
    expect(HELIUM_FLOORS.map((h) => parseTarget(`helium:${h.min}`))).toEqual(HELIUM_FLOORS.map((h) => ({ kind: "helium", min: h.min })));
  });
});

describe("the recorded systems of boxels far apart", () => {
  it("are counted in each one's own mass code, or in every one where a point has none", async () => {
    const names = loadSectorNames(root);
    const { boxels } = boxelsWithin(from, 120, ["d", "e", "g"], names);
    const d = boxels.find((b) => b.code === "d")!;
    const e = boxels.find((b) => b.code === "e")!;
    const points: [number, number, number, number][] = [
      [d.center.x + 30, d.center.y - 30, d.center.z + 5, 3], [d.center.x, d.center.y, d.center.z, 3], [e.center.x, e.center.y, e.center.z, 4], [e.center.x, e.center.y, e.center.z, 5], [40000, 0, 0, 3],
    ];
    const index = (coded: boolean) =>
      ({
        systemCount: points.length,
        forEachPoint: (cb: (i: number, x: number, y: number, z: number) => void) => points.forEach(([x, y, z], i) => cb(i, x, y, z)),
        ...(coded ? { massCodeAt: (i: number) => points[i]![3] } : {}),
      }) as unknown as BioIndex;
    const coded = await recordedInBoxels(index(true), [d, e]);
    expect([coded.countIn(d), coded.countIn(e), coded.countIn(boxels.find((b) => b.code === "g")!)]).toEqual([2, 1, 0]);
    expect((await recordedInBoxels(index(false), [e])).countIn(e)).toBeGreaterThanOrEqual(2);
    expect((await recordedInBoxels(null, [d])).countIn(d)).toBe(0);
  });
});

describe("not fully explored only", () => {
  it("knows a system's state by the game's count and its numbers", () => {
    expect(systemStateOf(facts())).toBe("whole");
    expect(systemStateOf(facts({ counted: undefined }))).toBe("unsure");
    expect(systemStateOf(facts({ honked: true }))).toBe("open");
    expect(systemStateOf(facts({ gaps: true }))).toBe("open");
    expect(systemStateOf(facts({ bodyCount: 0 }))).toBe("none");
  });

  it("calls a boxel finished only when nothing can be left", () => {
    const rec = (systems: LookupSystemFacts[], complete = true) => {
      lookedUp("X AA-A d", systems, complete);
      return records.get("X AA-A d")!;
    };
    const five = Array.from({ length: 5 }, () => facts());
    expect(boxelFinished(rec(five))).toBe(true);
    expect(boxelFinished(rec(five.slice(1)))).toBe(false);
    expect(boxelFinished(rec([...five, facts({ honked: true })]))).toBe(false);
    expect(boxelFinished(rec([...five, facts({ counted: undefined })]))).toBe(false);
    expect(boxelFinished({ ...rec(five), systems: { "0": facts(), "1": facts(), "2": facts(), "3": facts(), "9": facts() } })).toBe(false);
    expect(boxelFinished(null)).toBe(false);
  });

  it("leaves finished boxels out of a helium search and of any other, and says how many", async () => {
    setGalaxyHuntLookupService(service);
    const all = await search({ limit: 8 });
    const gone = all.boxels[2]!;
    lookedUp(systemPrefixOf(gone.name!), Array.from({ length: 6 }, () => facts()));
    clearExpeditionCache();
    const open = await search({ limit: 8, open: true });
    expect(open).toMatchObject({ open: true, finishedOut: 1 });
    expect(open.boxels).toHaveLength(8);
    expect(open.boxels.map((b) => b.name)).not.toContain(gone.name);
    const kept = (await search({ limit: 8 })).boxels.find((b) => b.name === gone.name);
    expect(kept?.spansh).toMatchObject({ known: 6, whole: 6 });
    const q = { from, radiusLy: 500, jumpRangeLy: 70, limit: 500, target: { kind: "body" as const, body: "elw" as const }, name: parseBoxelNameFilter("GG-") };
    const elw = await expeditionField(q, deps());
    lookedUp(systemPrefixOf(elw.boxels[0]!.name!), Array.from({ length: 6 }, () => facts()));
    clearExpeditionCache();
    const elwOpen = await expeditionField({ ...q, open: true }, deps());
    expect(elwOpen.finishedOut).toBe(1);
    expect(elwOpen.boxels.map((b) => b.name)).toEqual(elw.boxels.slice(1).map((b) => b.name));
  });
});

describe("the commander's own scans", () => {
  /** Two systems of the c boxel the search starts in, one gas giant read in each. */
  const base = boxelBase("c");
  const addr = (n: number) => base + n * 2 ** 38;
  function store(helium: number[]): GameStateStore {
    const s = new GameStateStore();
    helium.forEach((he, i) => {
      const time = `2026-12-20T10:0${i}`;
      s.apply({ timestamp: `${time}:00Z`, event: "FSDJump", StarSystem: `Own Test AA-A c1-${i}`, SystemAddress: addr(i), StarPos: [from.x, from.y, from.z] });
      s.apply({ timestamp: `${time}:05Z`, event: "FSSDiscoveryScan", Progress: 0.2, BodyCount: 4, NonBodyCount: 0, SystemName: `Own Test AA-A c1-${i}`, SystemAddress: addr(i) });
      s.apply({
        timestamp: `${time}:10Z`, event: "Scan", ScanType: "Detailed", BodyName: `Own Test AA-A c1-${i} 1`, BodyID: 1, StarSystem: `Own Test AA-A c1-${i}`,
        SystemAddress: addr(i), DistanceFromArrivalLS: 900, PlanetClass: "Sudarsky class I gas giant",
        AtmosphereComposition: [{ Name: "Hydrogen", Percent: 100 - he }, { Name: "Helium", Percent: he }],
        MassEM: 100, Radius: 5e7, SurfaceGravity: 10, SurfaceTemperature: 120, Landable: false, WasDiscovered: false, WasMapped: false,
      });
    });
    return s;
  }

  it("put an address in its boxel", () => {
    expect(boxelOfAddress(addr(3))).toEqual({ base, code: "c", n: 3 });
    expect(boxelOfAddress(2 ** 60)).toBeNull();
    expect(id64Boxel(addr(3))).toMatchObject({ code: "c", n: 3 });
  });

  it("stand over everything else for their boxel", async () => {
    const f = await search({ helium: 31, limit: 3 }, store([31, 32]));
    expect(f.boxels[0]).toMatchObject({ here: true, code: "c", helium: { pct: 31.5, from: "scan", n: 2 } });
    // Read low by him, it is not listed as high.
    clearExpeditionCache();
    const low = await search({ helium: 29.5 }, store([25]));
    expect(low.boxels.some((b) => b.here && b.code === "c")).toBe(false);
  });

  it("count as soon as they are made, in the boxel he is in", async () => {
    const s = store([31]);
    const read = async () => {
      clearExpeditionCache();
      return (await search({ helium: 0, limit: 5 }, s)).boxels.find((b) => b.here && b.code === "c")?.helium;
    };
    expect(await read()).toMatchObject({ pct: 31, n: 1, from: "scan" });
    for (const e of store([31, 33]).visitedSystems.keys()) if (e !== addr(0)) s.apply({ timestamp: "2026-12-20T11:00:00Z", event: "FSDJump", StarSystem: "Own Test AA-A c1-1", SystemAddress: e, StarPos: [from.x, from.y, from.z] });
    expect(await read()).toMatchObject({ pct: 31, n: 1 });
    s.apply({
      timestamp: "2026-12-20T11:01:00Z", event: "Scan", ScanType: "Detailed", BodyName: "Own Test AA-A c1-1 1", BodyID: 1, StarSystem: "Own Test AA-A c1-1", SystemAddress: addr(1),
      DistanceFromArrivalLS: 900, PlanetClass: "Sudarsky class I gas giant", AtmosphereComposition: [{ Name: "Hydrogen", Percent: 67 }, { Name: "Helium", Percent: 33 }],
      MassEM: 100, Radius: 5e7, SurfaceGravity: 10, SurfaceTemperature: 120, Landable: false, WasDiscovered: false, WasMapped: false,
    });
    expect(await read()).toMatchObject({ pct: 32, n: 2 });
  });

  it("say how far his systems are explored on the boxel's card, with what a look-up knows", async () => {
    setGalaxyHuntLookupService(service);
    const s = store([31, 32]);
    const f = await search({ helium: 31, limit: 1 }, s);
    const name = f.boxels[0]!.name!;
    lookedUp(systemPrefixOf(name), [facts(), facts({ bodyCount: 9, honked: true, listed: 7 }), facts({ bodyCount: 0, counted: undefined }), facts({ counted: undefined })]);
    const c = expeditionCandidates(f.boxels[0]!.key, { from, jumpRangeLy: 70, knownNames: () => new Set() }, deps(s))!;
    expect(c.known).toEqual([
      { name: `${systemPrefixOf(name)}1`, state: "open", bodies: 7, of: 9, yours: true },
      { name: `${systemPrefixOf(name)}3`, state: "unsure", bodies: 5, of: null },
      { name: `${systemPrefixOf(name)}2`, state: "none", bodies: 0, of: null },
      { name: `${systemPrefixOf(name)}0`, state: "whole", bodies: 5, of: 5, yours: true },
    ]);
    expect(c.knownStates).toEqual({ open: 1, unsure: 1, none: 1, whole: 1 });
    expect(knownSystemsOf({ code: "c", cell: [0, 0, 0], position: 0, name: null } as never, s)).toBeNull();
  });
});
