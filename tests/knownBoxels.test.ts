/**
 * Which boxels have a known system (server/knownBoxels.ts): asked of EDEXO-API by sector, one by one or all the big ones,
 * kept in files, asked again after a week; and the planner's "Known to exist only" with a number of systems.
 */
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EdexoApiClient } from "../src/server/edexoApiClient.js";
import { boxelsInGalaxy, boxelsWithin, loadSectorNames, type ExpeditionBoxel } from "../src/server/expedition.js";
import { clearExpeditionCache, expeditionCandidates, expeditionField, type ExpeditionDeps } from "../src/server/expeditionService.js";
import { lastGalaxyHunt, forgetHunt, rememberHunt } from "../src/server/galaxyHuntLookups.js";
import { boxelAddress, KnownBoxels, knownNeed, NEAREST_ASKED, WHOLE_GALAXY } from "../src/server/knownBoxels.js";
import { setLookupMode } from "../src/server/lookupPolicy.js";
import { loadPriceList } from "../src/server/priceList.js";
import { loadRegionMap } from "../src/server/regionMapData.js";
import { buildEncyclopediaPayload, getCachedSpeciesDatabase } from "../src/server/snapshot.js";
import { MASS_CODE_LETTERS, type MassCode } from "../src/shared/boxelAdvice.js";
import { parseBoxelNameFilter } from "../src/shared/boxelNameFilter.js";
import { id64Boxel } from "../src/shared/id64.js";

const root = path.resolve(__dirname, "..");
type Cell = [number, number, number];
interface Known {
  code: MassCode;
  cell: Cell;
  position: number;
  numbers: number[];
}
const mcOf = (c: string) => MASS_CODE_LETTERS.indexOf(c as MassCode);
const boxel = (code: MassCode, cell: Cell, position: number, distanceLy = 0) => ({ code, cell, position, distanceLy });

/** A list as the service packs it. */
function packed(rows: [key: number, k: Known][]) {
  const out: number[] = [];
  const add = (v: number): void => {
    for (; v > 127; v = Math.floor(v / 128)) out.push((v & 127) | 128);
    out.push(v);
  };
  let last = 0;
  for (const [key, k] of rows.sort((a, b) => a[0] - b[0])) {
    const top = Math.max(...k.numbers);
    add(key - last);
    add(top);
    add(top + 1 - k.numbers.length);
    last = key;
  }
  return { n: rows.length, boxels: Buffer.from(out).toString("base64") };
}
const bigKey = ({ code, cell: [x, y, z], position: p }: Known) => (x * 65_536 + y * 256 + z) * 16 + (code === "h" ? 8 : (p & 1) + 2 * ((p >> 7) & 1) + 4 * (p >> 14));

type Ask = { big?: boolean; sectors?: Cell[]; least?: string; boxels?: number[] };
/** A service that knows these boxels; what it was asked is in `asks`. */
function service(known: Known[], more: { fits?: number; status?: number; hold?: Promise<void> } = {}) {
  const asks: Ask[] = [];
  const api = new EdexoApiClient({
    base: "http://service",
    isEnabled: () => true,
    post: async (url, text) => {
      expect(url).toBe("http://service/v1/boxels");
      const ask = JSON.parse(text) as Ask;
      asks.push(ask);
      await more.hold;
      if (more.status) return { status: more.status, body: "{}" } as never;
      const answer = ask.big
        ? { big: packed(known.filter((k) => k.code >= "g").map((k) => [bigKey(k), k])) }
        : ask.sectors
          ? {
              sectors: Object.fromEntries(
                ask.sectors.slice(0, more.fits ?? 64).map((s) => [
                  s.join(),
                  packed(known.filter((k) => k.cell.join() === s.join() && k.code >= ask.least!).map((k) => [mcOf(k.code) * 2 ** 21 + k.position, k])),
                ]),
              ),
            }
          : { known: ask.boxels!.map((a) => known.find((k) => boxelAddress(k) === a)).map((k) => (k ? [k.numbers.length, Math.max(...k.numbers)] : 0)) };
      return { status: 200, body: JSON.stringify(answer) } as never;
    },
  });
  return { api, asks };
}

let dir: string;
let now: number;
const keeper = () => new KnownBoxels(() => dir, () => now);
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-known-"));
  now = 1_800_000_000_000;
  vi.stubEnv("EDEXO_API_URL", "http://service");
  setLookupMode("api-then-others");
});
afterEach(() => {
  vi.unstubAllEnvs();
  setLookupMode("api-then-others");
  clearExpeditionCache();
  forgetHunt();
  rmSync(dir, { recursive: true, force: true });
});

const HERE: Cell = [39, 32, 18];
/** 40 d boxels of a sector, which is asked for as a whole. */
const row = (cell: Cell = HERE, code: MassCode = "d") => Array.from({ length: 40 }, (_, i) => boxel(code, cell, (i % 8) + 128 * Math.floor(i / 8)));

describe("what a search has to ask", () => {
  it("gives a boxel the address of its system 0", () => {
    for (const code of MASS_CODE_LETTERS) {
      const per = 2 ** (7 - mcOf(code));
      const b = boxel(code, [127, 63, 127], per - 1 + 128 * (per - 1) + 16_384 * (per - 1));
      expect(id64Boxel(boxelAddress(b))).toMatchObject({ code, sector: b.cell, position: b.position, n: 0 });
      expect(id64Boxel(boxelAddress(boxel(code, HERE, 0)))).toMatchObject({ code, sector: HERE, position: 0, n: 0 });
    }
  });

  it("asks for whole sectors where many boxels are wanted, for the smallest size wanted, and for the rest one by one, nearest first", () => {
    const need = knownNeed([...row(), ...row([39, 32, 19], "e"), boxel("c", [40, 32, 18], 5, 900), boxel("b", HERE, 7, 20), boxel("c", [200, 0, 0], 0)]);
    expect([...need.sectors.values()]).toEqual([HERE, [39, 32, 19]]);
    expect(MASS_CODE_LETTERS[need.least]).toBe("d");
    expect(need.singles).toEqual([boxelAddress(boxel("b", HERE, 7)), boxelAddress(boxel("c", [40, 32, 18], 5))]);
    expect([need.big, need.left]).toEqual([false, 0]);
  });

  it("asks for every big boxel at once when they lie in many sectors, and for only so many others", () => {
    const names = loadSectorNames(root);
    expect(knownNeed(boxelsInGalaxy(["h"], names, { x: 0, y: 0, z: 0 }))).toMatchObject({ big: true, singles: [], left: 0 });
    const far = Array.from({ length: NEAREST_ASKED + 10 }, (_, i) => boxel("d", [Math.floor(i / 8192), Math.floor(i / 128) % 64, i % 128], 0, i));
    const need = knownNeed(far);
    expect([need.big, need.sectors.size, need.singles.length, need.left]).toEqual([false, 0, NEAREST_ASKED, 10]);
  });
});

describe("asking and keeping", () => {
  const KNOWN: Known[] = [
    { code: "d", cell: HERE, position: 3, numbers: [0, 7, 47] },
    { code: "h", cell: HERE, position: 0, numbers: [9] },
  ];

  it("knows a boxel's systems, tells an empty one from one not asked about, and keeps the answer in a file", async () => {
    const s = service(KNOWN);
    const k = keeper();
    expect(k.of(boxel("d", HERE, 3))).toBeUndefined();
    expect(await k.ask(knownNeed(row()), 1000, s.api)).toBe("");
    expect(k.of(boxel("d", HERE, 3))).toEqual({ count: 3, top: 47 });
    expect(k.of(boxel("h", HERE, 0))).toEqual({ count: 1, top: 9 });
    expect(k.of(boxel("d", HERE, 4))).toBeNull();
    // Smaller than what was asked for, and a cell the grid does not have.
    expect(k.of(boxel("c", HERE, 4))).toBeUndefined();
    expect(k.of(boxel("c", [-1, 0, 0], 4))).toBeNull();
    await k.settled();
    expect(readdirSync(dir)).toEqual(["39-32-18.json"]);

    const later = keeper();
    expect(await later.ask(knownNeed(row()), 1000, s.api)).toBe("");
    expect(later.of(boxel("d", HERE, 3))).toEqual({ count: 3, top: 47 });
    expect(s.asks).toEqual([{ sectors: [HERE], least: "d" }]);
    // The smaller ones too now: asked for again.
    await later.ask(knownNeed(row(HERE, "c")), 1000, s.api);
    expect(s.asks[1]).toEqual({ sectors: [HERE], least: "c" });
    await later.settled();
  });

  it("asks again after a week, and answers from the old list meanwhile", async () => {
    const known = [...KNOWN];
    const s = service(known);
    const k = keeper();
    await k.ask(knownNeed(row()), 1000, s.api);
    known.push({ code: "d", cell: HERE, position: 4, numbers: [1] });
    now += 6 * 86_400_000;
    await k.ask(knownNeed(row()), 1000, s.api);
    expect(s.asks).toHaveLength(1);
    now += 2 * 86_400_000;
    const before = k.revision;
    expect(await k.ask(knownNeed(row()), 1000, s.api)).toBe("");
    expect(k.of(boxel("d", HERE, 4))).toBeNull();
    await k.settled();
    expect(k.of(boxel("d", HERE, 4))).toEqual({ count: 1, top: 1 });
    expect(k.revision).toBeGreaterThan(before);
  });

  it("goes on for the sectors an answer had no room for", async () => {
    const s = service(KNOWN, { fits: 1 });
    const k = keeper();
    expect(await k.ask(knownNeed([...row(), ...row([39, 32, 19])]), 1000, s.api)).toBe("");
    expect(s.asks.map((a) => a.sectors!.length)).toEqual([2, 1]);
    await k.settled();
  });

  it("takes the big ones from their one list, and single boxels in parts", async () => {
    const s = service([...KNOWN, { code: "g", cell: [0, 0, 5], position: 1 + 16_384, numbers: [0, 1] }]);
    const k = keeper();
    expect(await k.ask(WHOLE_GALAXY, 1000, s.api)).toBe("");
    expect(k.of(boxel("g", [0, 0, 5], 1 + 16_384))).toEqual({ count: 2, top: 1 });
    expect(k.of(boxel("g", [0, 0, 5], 1))).toBeNull();
    expect(k.of(boxel("h", HERE, 0))).toEqual({ count: 1, top: 9 });
    const many = Array.from({ length: 5000 }, (_, i) => boxel("d", [Math.floor(i / 128), 30, i % 128], 3));
    expect(await k.ask(knownNeed(many), 1000, s.api)).toBe("");
    expect(s.asks.map((a) => a.boxels?.length)).toEqual([undefined, 4000, 1000]);
    expect(k.of(boxel("d", [5, 30, 5], 3))).toBeNull();
    // Let go of with the map's memory, the single ones stay: there is no file of them.
    k.clear();
    expect(k.of(boxel("d", [5, 30, 5], 3))).toBeNull();
    await k.settled();
  });

  it("does not hold a search longer than it may, and says more is coming", async () => {
    let go = (): void => undefined;
    const s = service(KNOWN, { hold: new Promise((r) => (go = r)) });
    const k = keeper();
    expect(await k.ask(knownNeed(row()), 30, s.api)).toBe("asking");
    go();
    expect(await k.ask(knownNeed(row()), 1000, s.api)).toBe("");
    expect(s.asks).toHaveLength(1);
    await k.settled();
  });

  it("asks nothing for the HUD, nor of a service that has not got it, for an hour", async () => {
    const s = service(KNOWN, { status: 404 });
    const k = keeper();
    expect(await k.ask(knownNeed(row()), 0, s.api)).toBe("off");
    expect(s.asks).toHaveLength(0);
    expect(await k.ask(knownNeed(row()), 1000, s.api)).toBe("off");
    now += 50 * 60_000;
    await k.ask(knownNeed(row()), 1000, s.api);
    expect(s.asks).toHaveLength(1);
    now += 20 * 60_000;
    await k.ask(knownNeed(row()), 1000, s.api);
    expect(s.asks).toHaveLength(2);
    // Not while EDEXO-API is switched off in Options.
    now += 2 * 3_600_000;
    setLookupMode("others-only");
    expect(await k.ask(knownNeed(row()), 1000, s.api)).toBe("off");
    expect(s.asks).toHaveLength(2);
  });

  it("reads a broken file as none", async () => {
    writeFileSync(path.join(dir, "39-32-18.json"), '{"version":1,"at":1800000000000,"least":3,"n":2,"boxels":"AQ=="}');
    const s = service(KNOWN);
    const k = keeper();
    expect(await k.ask(knownNeed(row()), 1000, s.api)).toBe("");
    expect(s.asks).toHaveLength(1);
    expect(k.of(boxel("d", HERE, 3))).toEqual({ count: 3, top: 47 });
    await k.settled();
  });
});

describe("the planner", () => {
  // Far out above the plane: the shipped files know next to nothing of it.
  const FROM = { x: -14_000, y: 1500, z: -9000 };
  const near = boxelsWithin(FROM, 150, ["c", "d", "e"], loadSectorNames(root)).boxels.filter((b) => b.name);
  const numbers = (n: number, top: number) => [...Array.from({ length: n - 1 }, (_, i) => i), top];
  const of = (b: ExpeditionBoxel, n: number, top: number): Known => ({ code: b.code, cell: b.cell, position: b.position, numbers: numbers(n, top) });
  const [SMALL, MIDDLE, LARGE] = [near[3]!, near[10]!, near[20]!];
  const KNOWN = [of(SMALL, 1, 0), of(MIDDLE, 3, 30), of(LARGE, 6, 299)];

  function deps(s: ReturnType<typeof service>): ExpeditionDeps {
    buildEncyclopediaPayload();
    const knownBoxels = keeper();
    const ask = knownBoxels.ask.bind(knownBoxels);
    knownBoxels.ask = (need, ms) => ask(need, ms, s.api);
    return { root, index: null, prices: loadPriceList(root), species: getCachedSpeciesDatabase().species, regionMap: loadRegionMap(root), catalogue: null, knownBoxels };
  }
  const q = { from: FROM, radiusLy: 150, jumpRangeLy: 50, codes: ["c", "d", "e"] as MassCode[], askMs: 1000 };
  const names = (f: { boxels: { name: string | null }[] }) => f.boxels.map((b) => b.name).sort();

  it("lists only the boxels somebody knows a system of, and says how many it left out", async () => {
    const d = deps(service(KNOWN));
    const all = await expeditionField(q, d);
    const some = await expeditionField({ ...q, known: true }, d);
    expect(names(some)).toEqual(names({ boxels: [SMALL, MIDDLE, LARGE] }));
    expect(some).toMatchObject({ known: true, unknownOut: all.scored - 3, scored: 3 });
    expect(some.boxels.find((b) => b.name === MIDDLE.name)!.proven).toEqual({ systems: 31, known: 3 });
    expect([some.knownAsk, all.known, all.unknownOut]).toEqual([undefined, undefined, undefined]);
  });

  it("and only the ones with so many systems, by the numbers known in them", async () => {
    const d = deps(service(KNOWN));
    const between = await expeditionField({ ...q, systemsFrom: 20, systemsTo: 100 }, d);
    expect(names(between)).toEqual([MIDDLE.name]);
    expect(between).toMatchObject({ known: true, systemsFrom: 20, systemsTo: 100, sizeOut: 2 });
    expect(names(await expeditionField({ ...q, systemsFrom: 31 }, d))).toEqual(names({ boxels: [MIDDLE, LARGE] }));
    expect(names(await expeditionField({ ...q, systemsTo: 30 }, d))).toEqual([SMALL.name]);
  });

  it("never takes a boxel for smaller than it is, also when all of them are listed", async () => {
    const d = deps(service(KNOWN));
    const f = await expeditionField(q, d);
    const row = (b: ExpeditionBoxel) => f.boxels.find((x) => x.name === b.name)!;
    // Three known numbers: no estimate of its own, but 31 at the least. Six: its own.
    expect(row(MIDDLE).systems).toBe(31);
    expect(row(LARGE).systems).toBe(Math.round(300 + 300 / 6 - 1));
    const card = expeditionCandidates(row(MIDDLE).key, { from: FROM, jumpRangeLy: 50, knownNames: () => new Set() }, d)!;
    expect(card).toMatchObject({ highestKnown: 30, candidatesCount: 30, knownSystems: 3, knownUnnamed: 3, estimate: 31, maybeCount: 0 });
  });

  it("lists what has come so far, and the rest when it is asked again", async () => {
    let go = (): void => undefined;
    const d = deps(service(KNOWN, { hold: new Promise((r) => (go = r)) }));
    const first = await expeditionField({ ...q, known: true, askMs: 20 }, d);
    expect([first.knownAsk, first.scored]).toEqual(["asking", 0]);
    go();
    const then = await expeditionField({ ...q, known: true }, d);
    expect([then.knownAsk, then.scored]).toEqual([undefined, 3]);
  });

  it("goes by what is on this PC while EDEXO-API cannot be asked", async () => {
    const d = deps(service(KNOWN, { status: 404 }));
    const at = { x: SMALL.center.x, y: SMALL.center.y, z: SMALL.center.z, code: SMALL.code };
    const f = await expeditionField({ ...q, known: true, visitedPoints: [at] }, d);
    expect(f.knownAsk).toBe("off");
    expect(f.boxels.find((b) => b.name === SMALL.name)?.proven).toEqual({ systems: 1, known: 1 });
    expect(f.boxels.find((b) => b.name === LARGE.name)).toBeUndefined();
  });

  it("asks for a name's boxels over the galaxy by themselves, and for every big one for a whole-galaxy search", async () => {
    const s = service(KNOWN);
    const d = deps(s);
    const name = parseBoxelNameFilter(LARGE.name!.split(" ").slice(-2).join(" "));
    const f = await expeditionField({ from: FROM, radiusLy: 0, jumpRangeLy: 50, galaxy: true, name, known: true, askMs: 5000 }, d);
    // The systems flown without biology, a file EDEXO comes with, prove a few of that name in other sectors.
    expect(f.boxels[0]).toMatchObject({ name: LARGE.name, proven: { systems: 300, known: 6 } });
    expect(f.boxels.every((b) => b.proven)).toBe(true);
    expect(f.unknownOut).toBeGreaterThan(f.scored);
    expect(s.asks.every((a) => a.boxels)).toBe(true);
    const wr = { from: FROM, radiusLy: 0, jumpRangeLy: 50, galaxy: true, target: { kind: "star" as const, star: "Wolf-Rayet" }, known: true, askMs: 1000 };
    await expeditionField(wr, d);
    expect(s.asks.at(-1)).toEqual({ big: true });
    const asks = s.asks.length;
    // The HUD's line, one jump on: from what is kept.
    await expeditionField({ ...wr, from: { ...FROM, x: FROM.x + 60 }, limit: 1, askMs: 0 }, d);
    expect(s.asks).toHaveLength(asks);
  });

  it("finds the helium boxels of a size", async () => {
    const d = { ...deps(service([])), species: [] };
    const he = { from: { x: 0, y: 0, z: 20_000 }, radiusLy: 2000, jumpRangeLy: 70, limit: 500, target: { kind: "helium" as const, min: 29.5 }, askMs: 1000 };
    const all = await expeditionField(he, d);
    expect(all.boxels.every((b) => b.proven && b.proven.known >= 1)).toBe(true);
    const pick = all.boxels.slice(0, 2);
    const k = pick.map((b, i): Known => {
      const [code, cell, position] = b.key.split(":") as [MassCode, string, string];
      return { code, cell: cell.split(",").map(Number) as Cell, position: Number(position), numbers: numbers(2, i ? 500 : 800_000 / 2) };
    });
    clearExpeditionCache();
    const sized = await expeditionField({ ...he, systemsFrom: 400_000 }, { ...deps(service(k)), species: [] });
    expect(names(sized)).toEqual([pick[0]!.name]);
    expect(sized.scored).toBe(1);
  });

  it("is remembered with the HUD's hunt: another size is another hunt", () => {
    rememberHunt("star:Wolf-Rayet", null, 0, { known: true, systemsFrom: 20 });
    expect(lastGalaxyHunt()!.more).toEqual({ known: true, systemsFrom: 20 });
    const first = lastGalaxyHunt();
    rememberHunt("star:Wolf-Rayet", null, 0, { known: true, systemsFrom: 20 });
    expect(lastGalaxyHunt()).toBe(first);
    rememberHunt("star:Wolf-Rayet", null, 0, { known: true });
    expect(lastGalaxyHunt()!.more).toEqual({ known: true });
  });
});
