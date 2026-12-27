/**
 * Boxels (src/shared/boxel.ts, src/server/boxel.ts; guild tester report, 2026-09-30).
 */
import { describe, expect, it } from "vitest";
import { boxelDone, boxelIndexOf, parseBoxel } from "../src/shared/boxel.js";
import { boxelSystems } from "../src/server/boxel.js";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { holdsWith } from "./helpers/holds.js";

describe("boxel names", () => {
  it("a system name gives its boxel and number", () => {
    expect(parseBoxel("Eol Prou AB-C d1-23")).toEqual({
      sector: "Eol Prou",
      boxel: "AB-C d1",
      massCode: "d",
      prefix: "Eol Prou AB-C d1-",
      index: 23,
    });
    // Boxel 0 leaves its number out.
    expect(parseBoxel("Bleethea QV-L b16")).toMatchObject({
      boxel: "QV-L b",
      prefix: "Bleethea QV-L b",
      index: 16,
    });
    // The boxel itself, with a trailing dash.
    expect(parseBoxel("Eol Prou AB-C d1-")).toMatchObject({ prefix: "Eol Prou AB-C d1-", index: 0 });
    expect(parseBoxel("HIP 87621")).toBeNull();
    expect(parseBoxel("Sol")).toBeNull();
  });

  it("a name is in the boxel only with just a number after the prefix", () => {
    expect(boxelIndexOf("Eol Prou AB-C d1-7", "Eol Prou AB-C d1-")).toBe(7);
    expect(boxelIndexOf("Eol Prou AB-C d12-7", "Eol Prou AB-C d1-")).toBeNull();
    expect(boxelIndexOf("Bleethea QV-L b16", "Bleethea QV-L b")).toBe(16);
    expect(boxelIndexOf("Bleethea QV-L b1-6", "Bleethea QV-L b")).toBeNull();
  });
});

describe("the listing", () => {
  it("lists -0 to the end, marks what you flew, and names the next one", () => {
    const d = boxelSystems({
      query: "Eol Prou AB-C d1-2",
      end: null,
      index: null,
      visited: [
        "Eol Prou AB-C d1-0",
        "Eol Prou AB-C d1-2",
        "Eol Prou AB-C d1-5",
        "Eol Prou AB-C d12-9",
        "Sol",
      ],
      speciesName: (id) => id,
    })!;
    expect(d.rows.map((r) => [r.n, r.visited])).toEqual([
      [0, true],
      [1, false],
      [2, true],
      [3, false],
      [4, false],
      [5, true],
    ]);
    expect(d).toMatchObject({ visitedCount: 3, knownCount: 0, cubeLy: 80, noIndex: true });
    // A known end number stretches the list.
    expect(
      boxelSystems({ query: "Eol Prou AB-C d1-2", end: 9, index: null, visited: [], speciesName: (i) => i })!
        .rows,
    ).toHaveLength(10);
  });
});

describe("saved boxels (owner, 2026-09-30)", () => {
  it("keeps a boxel by its last system, lists -0 up to it and ticks off what was flown", async () => {
    const { mkdtempSync, readFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { createSavedBoxels } = await import("../src/server/savedBoxels.js");
    const file = join(mkdtempSync(join(tmpdir(), "edexo-boxels-")), "edexo-boxels.json");
    const s = createSavedBoxels({ filePath: file });
    expect(s.add("Eol Prou")).toBeNull();
    const { id } = s.add("  Eol Prou AB-C d1-5 ")!;
    const visited = [
      "Eol Prou AB-C d1-0",
      "eol prou ab-c d1-2",
      "Eol Prou AB-C d1-9",
      "Eol Prou AB-C d2-1",
      "Sol",
    ];
    expect(s.list(visited)).toEqual([
      // Typed to -5, flown to -9: listed to -9.
      expect.objectContaining({
        id,
        boxel: "AB-C d1",
        sector: "Eol Prou",
        end: 9,
        total: 10,
        flown: 3,
        // Last in -9, the end: the one after it first while the end is not checked (as the boxel run copies).
        next: "Eol Prou AB-C d1-10",
      }),
    ]);
    // The same boxel again moves its end instead of adding a second one.
    expect(s.add("Eol Prou AB-C d1-9")!.id).toBe(id);
    expect(s.list(visited)[0]).toMatchObject({ end: 9, flown: 3 });
    // All flown: done, and next is the system after the end until the end is checked (as the boxel run copies it).
    const all = Array.from({ length: 10 }, (_, n) => `Eol Prou AB-C d1-${n}`);
    expect(s.list(all)[0]).toMatchObject({ flown: 10, next: "Eol Prou AB-C d1-10" });
    expect(boxelDone(s.list(all)[0]!)).toBe(true);
    expect(boxelDone(s.list(visited)[0]!)).toBe(false);
    // Skip: counts as done without being flown; next moves past it.
    expect(s.setSkipped(id, 1, true)).toBe(true);
    expect(s.list(visited, undefined, "Eol Prou AB-C d1-0")[0]).toMatchObject({ skipped: [1], next: "Eol Prou AB-C d1-3" });
    expect(s.setSkipped(id, 42, true)).toBe(false);
    // Cut from -7: ends at -6 — but the flown -9 keeps the boxel listed to -9 (owner, 2026-10-05).
    expect(s.cutFrom(id, 7)).toBe(true);
    expect(s.list(visited)[0]).toMatchObject({ end: 9, lastSystem: "Eol Prou AB-C d1-6" });
    const unflownPast = visited.filter((v) => !v.endsWith("d1-9"));
    expect(s.list(unflownPast)[0]).toMatchObject({ end: 6 });
    expect(s.cutFrom(id, 0)).toBe(false);
    expect(s.cutFrom(id, 7)).toBe(false);
    // A skip beyond a cut goes with it.
    s.setSkipped(id, 5, true);
    s.cutFrom(id, 5);
    expect(s.list(unflownPast)[0]).toMatchObject({ end: 4, skipped: [1] });
    // Back to -9 for the rest.
    s.add("Eol Prou AB-C d1-9");
    s.setSkipped(id, 1, false);
    // Bodies and notable ones across its flown systems (addresses known), and which boxel he is in.
    const stats = (addr: number) => ({
      bodies: { scanned: addr, total: addr === 2 ? null : addr + 1 },
      notable: 1,
    });
    const withAddr: [number, string][] = [
      [1, "Eol Prou AB-C d1-0"],
      [3, "Eol Prou AB-C d1-4"],
    ];
    expect(s.list(withAddr, stats, "Eol Prou AB-C d1-4")[0]).toMatchObject({
      bodiesScanned: 4,
      bodiesTotal: 6,
      notable: 2,
      current: true,
    });
    expect(s.list([...withAddr, [2, "Eol Prou AB-C d1-5"]], stats, "Sol")[0]).toMatchObject({
      bodiesTotal: null,
      current: false,
    });
    // Survives a restart; deletes.
    const again = createSavedBoxels({ filePath: file });
    expect(again.list([])).toHaveLength(1);
    expect(JSON.parse(readFileSync(file, "utf8")).items[0].lastSystem).toBe("Eol Prou AB-C d1-9");
    expect(again.remove(id)).toBe(true);
    expect(again.remove(id)).toBe(false);
    expect(createSavedBoxels({ filePath: file }).list([])).toEqual([]);
  });
});

describe("a large core boxel (ticket T-MVS9JTOP-A782)", () => {
  it("lists and extends past -1999: the end was cut back there and Extend did nothing", async () => {
    const { createSavedBoxels } = await import("../src/server/savedBoxels.js");
    const s = createSavedBoxels({ filePath: null });
    s.add("Synuefe XO-P c22-1800");
    expect(s.list(["Synuefe XO-P c22-17719"])[0]).toMatchObject({ end: 17719, total: 17720 });
    // What the Extend button sends: the boxel ends there now.
    s.add("Synuefe XO-P c22-12000");
    expect(s.list([])[0]).toMatchObject({ end: 12000, lastSystem: "Synuefe XO-P c22-12000", probe: "Synuefe XO-P c22-12001" });
    const rows = boxelSystems({ query: "Synuefe XO-P c22-12000", end: 12000, index: null, visited: [], speciesName: (id) => id });
    expect(rows?.rows).toHaveLength(12001);
  });
});

describe("a saved boxel follows the jumps (owner, 2026-10-05)", () => {
  it("lists to the highest system flown, past the end it was saved with", async () => {
    const { createSavedBoxels } = await import("../src/server/savedBoxels.js");
    const s = createSavedBoxels({ filePath: null });
    s.add("Assaify EL-P e5-9");
    const visited = ["Assaify EL-P e5-9", "Assaify EL-P e5-16"];
    // Next after -16, the end: the system after it (the end is not checked), then from -0 — as the boxel run copies.
    expect(s.list(visited)[0]).toMatchObject({ end: 16, total: 17, flown: 2, next: "Assaify EL-P e5-17" });
    const { createBoxelRun } = await import("../src/server/boxelRun.js");
    const run = createBoxelRun({ saved: s, visited: () => visited, sightings: () => [], currentSystem: () => "Assaify EL-P e5-16", deliver: () => {} });
    expect(run.next()).toBe(s.list(visited, undefined, "Assaify EL-P e5-16")[0]!.next);
    s.confirmEnd(s.list([])[0]!.id, 16);
    expect(s.list(visited, undefined, "Assaify EL-P e5-16")[0]).toMatchObject({ next: "Assaify EL-P e5-0" });
    expect(run.next()).toBe("Assaify EL-P e5-0");
    s.add("Assaify EL-P e5-9");
    expect(s.list(["Assaify EL-P e5-9"])[0]).toMatchObject({ end: 9 });
  });

  it("lists to the highest system on a route he plotted, and counts the routed ones not flown (2026-10-06)", async () => {
    const { createSavedBoxels } = await import("../src/server/savedBoxels.js");
    const s = createSavedBoxels({ filePath: null });
    s.add("Assaify EL-P e5-9");
    const routed = [{ name: "Assaify EL-P e5-21" }, { name: "Assaify EL-P e5-9" }, { name: "Sol" }];
    expect(s.list(["Assaify EL-P e5-9"], undefined, null, routed)[0]).toMatchObject({
      end: 21,
      total: 22,
      flown: 1,
      routed: 1,
    });
  });
});

describe("the galaxy-map probe (auto-boxel detector, 2026-10-06)", () => {
  it("offers the number after the end, and Not there makes the end known until something passes it", async () => {
    const { createSavedBoxels } = await import("../src/server/savedBoxels.js");
    const dir = mkdtempSync(path.join(os.tmpdir(), "edexo-probe-"));
    const file = path.join(dir, "edexo-boxels.json");
    try {
      const s = createSavedBoxels({ filePath: file });
      const { id } = s.add("Eol Prou AB-C d1-6")!;
      expect(s.list([])[0]).toMatchObject({ end: 6, endKnown: false, probe: "Eol Prou AB-C d1-7" });
      expect(s.confirmEnd(id, 6)).toBe(true);
      expect(s.list([])[0]).toMatchObject({ end: 6, endKnown: true, probe: null });
      // Kept across a restart, with the copy setting.
      s.setAutoCopyNext(false);
      const again = createSavedBoxels({ filePath: file });
      expect(again.list([])[0]).toMatchObject({ endKnown: true });
      expect(again.autoCopyNext()).toBe(false);
      // A route through -9 shows the check was wrong: the end moves and is no longer known.
      expect(again.list([], undefined, null, [{ name: "Eol Prou AB-C d1-9" }])[0]).toMatchObject({
        end: 9,
        endKnown: false,
        probe: "Eol Prou AB-C d1-10",
      });
      expect(createSavedBoxels({ filePath: null }).autoCopyNext()).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("gaps below the highest known system (auto-boxel detector, 2026-10-06)", () => {
  it("marks unrecorded numbers under a known one as existing, except in h boxels", async () => {
    const { boxelTable } = await import("../src/server/boxel.js");
    const saved = (prefix: string, end: number) =>
      ({
        id: prefix,
        prefix,
        end,
        skipped: [],
        boxel: parseBoxel(`${prefix}0`)!.boxel,
        sector: "Eol Prou",
      }) as never;
    const t = boxelTable({
      boxels: [saved("Eol Prou AB-C d1-", 3), saved("Eol Prou AB-C h1-", 3)],
      index: null,
      visited: ["Eol Prou AB-C d1-2", "Eol Prou AB-C h1-2"],
      speciesName: (id) => id,
    });
    expect(t.rows.map((r) => [r.name, r.gap ?? false])).toEqual([
      ["Eol Prou AB-C d1-0", true],
      ["Eol Prou AB-C d1-1", true],
      ["Eol Prou AB-C d1-2", false],
      ["Eol Prou AB-C d1-3", false],
      ["Eol Prou AB-C h1-0", false],
      ["Eol Prou AB-C h1-1", false],
      ["Eol Prou AB-C h1-2", false],
      ["Eol Prou AB-C h1-3", false],
    ]);
  });
});

describe("systems targeted in the galaxy map (auto-boxel detector, 2026-10-06)", () => {
  it("keeps every FSDTarget and a boxel-named Status.json destination, not a body", async () => {
    const { GameStateStore } = await import("../src/server/gameState.js");
    const s = new GameStateStore();
    s.apply({
      timestamp: "2026-10-06T10:00:00Z",
      event: "FSDTarget",
      Name: "Eol Prou AB-C d1-40",
      SystemAddress: 7,
      StarClass: "F",
    } as never);
    s.apply({
      timestamp: "2026-10-06T10:01:00Z",
      event: "FSDTarget",
      Name: "Eol Prou AB-C d1-41",
      SystemAddress: 8,
      StarClass: "K",
    } as never);
    s.applyStatusDestination({ systemAddress: 9, bodyId: 0, name: "Eol Prou AB-C d1-44" });
    s.applyStatusDestination({ systemAddress: 10, bodyId: 3, name: "Eol Prou AB-C d1-45 A 1" });
    expect([...s.targetedSystems.values()]).toEqual([
      { name: "Eol Prou AB-C d1-40", starClass: "F" },
      { name: "Eol Prou AB-C d1-41", starClass: "K" },
      { name: "Eol Prou AB-C d1-44", starClass: "" },
    ]);
  });
});

describe("routed systems in the Boxels table (auto-boxel detector, 2026-10-06)", () => {
  it("marks a system on a plotted route, with NavRoute's star class when nothing better is known", async () => {
    const { boxelTable } = await import("../src/server/boxel.js");
    const t = boxelTable({
      boxels: [
        {
          id: "a",
          prefix: "Eol Prou AB-C d1-",
          end: 2,
          skipped: [],
          boxel: "AB-C d1",
          sector: "Eol Prou",
        } as never,
      ],
      index: null,
      visited: [[11, "Eol Prou AB-C d1-0"]],
      speciesName: (id) => id,
      routed: [
        { name: "Eol Prou AB-C d1-0", starClass: "K" },
        { name: "Eol Prou AB-C d1-2", starClass: "N" },
      ],
    });
    expect(t.rows.map((r) => [r.n, r.flown, r.onRoute ?? false, r.from])).toEqual([
      [0, true, false, null],
      [1, false, false, null],
      [2, false, true, "route"],
    ]);
    expect(t.rows[2]).toMatchObject({ mainStar: "N", starClasses: ["N"] });
  });
});

describe("the Boxels screen's table (owner, 2026-10-05)", () => {
  it("lists every system of every ticked boxel, grouped, with skips and visit times", async () => {
    const { boxelTable } = await import("../src/server/boxel.js");
    const boxel = (id: string, prefix: string, end: number, skipped: number[] = []) =>
      ({
        id,
        prefix,
        end,
        skipped,
        boxel: parseBoxel(`${prefix}0`)!.boxel,
        sector: parseBoxel(`${prefix}0`)!.sector,
      }) as never;
    const t = boxelTable({
      boxels: [boxel("a", "Eol Prou AB-C d1-", 2, [1]), boxel("b", "Bleethea QV-L b", 1)],
      index: null,
      visited: [
        [11, "Eol Prou AB-C d1-0"],
        [12, "Bleethea QV-L b1"],
        [13, "Sol"],
      ],
      speciesName: (id) => id,
      journal: () => ({
        mainStar: "K5 V",
        otherStars: ["M3 Va"],
        starClasses: ["K", "M"],
        bodies: { scanned: 3, total: 5 },
        notables: [{ kind: "helium", n: 1 }],
        bodyTypes: ["icy"],
        bio: { signals: 2, species: ["Bacterium Vesicula"] },
      }),
      visitedAt: (addr) => (addr === 11 ? "2026-10-05T10:00:00Z" : null),
    });
    expect(t.rows.map((r) => [r.boxelId, r.n, r.flown, r.skipped])).toEqual([
      ["a", 0, true, false],
      ["a", 1, false, true],
      ["a", 2, false, false],
      ["b", 0, false, false],
      ["b", 1, true, false],
    ]);
    expect(t.rows[0]).toMatchObject({
      boxel: "AB-C d1",
      from: "journal",
      visitedAt: "2026-10-05T10:00:00Z",
      mainStar: "K5 V",
      starClasses: ["K", "M"],
      bodies: { scanned: 3, total: 5 },
      notables: [{ kind: "helium", n: 1 }],
      bio: { signals: 2, seen: true, species: ["Bacterium Vesicula"] },
    });
    // Not flown and not in the index: nothing known yet (a look-up fills it).
    expect(t.rows[2]).toMatchObject({ from: null, mainStar: null, bodies: null, notables: [], bio: null });
    expect(t.noIndex).toBe(true);
  });
});

describe("History a page at a time, newest first (owner, 2026-10-06)", () => {
  it("pages the boxels flown through by their last visit, totals the range and searches all of them", async () => {
    const { previousBoxelsPage } = await import("../src/server/boxel.js");
    const at: Record<number, string> = {
      1: "2026-10-01T00:00:00Z",
      2: "2026-10-03T00:00:00Z",
      3: "2026-10-02T00:00:00Z",
      4: "2026-09-01T00:00:00Z",
    };
    const visited: [number, string][] = [
      [1, "Eol Prou AB-C d1-0"],
      [2, "Eol Prou AB-C d2-0"],
      [3, "Weqeou FG-Y e3"],
      [4, "Eol Prou AB-C d1-5"],
    ];
    const base = {
      visited,
      visitedAt: (a: number) => at[a] ?? null,
      journal: () => ({
        mainStar: null,
        otherStars: [],
        starClasses: [],
        bodies: { scanned: 0, total: null },
        notables: [],
        bodyTypes: [],
        bio: { signals: 0, species: [] },
      }),
      sinceIso: null as string | null,
      savedPrefixes: new Set<string>(),
    };
    const p1 = previousBoxelsPage({ ...base, offset: 0, limit: 2 });
    expect(p1.total).toBe(3);
    expect(p1.items.map((b) => b.boxel)).toEqual(["AB-C d2", "FG-Y e"]);
    const p2 = previousBoxelsPage({ ...base, offset: 2, limit: 2 });
    expect(p2.items.map((b) => [b.boxel, b.flown])).toEqual([["AB-C d1", 2]]);
    expect(
      previousBoxelsPage({ ...base, offset: 0, limit: 10, query: "weqe" }).items.map((b) => b.sector),
    ).toEqual(["Weqeou"]);
    expect(
      previousBoxelsPage({ ...base, offset: 0, limit: 10, sinceIso: "2026-10-02T00:00:00Z" }).total,
    ).toBe(2);
  });
});

describe("predicted stars in the Boxels table (star predictor step E, 2026-11-24)", () => {
  it("shows the address's star only where no main star is recorded, and hands over his arrival scans", async () => {
    const { boxelTable } = await import("../src/server/boxel.js");
    const likely = { cls: "F", right: 0.94, alive: 0.8, likely: true };
    const scan = { starType: "F", stellarMass: 1.2, temperature: 6500 };
    const asked: [string, [number, unknown][]][] = [];
    const knownAsked: [number, string][][] = [];
    const t = boxelTable({
      boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 3, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
      index: null,
      visited: [[11, "Eol Prou AB-C d1-0"], [12, "Eol Prou AB-C d1-1"], "Eol Prou AB-C d1-9"],
      speciesName: (id) => id,
      journal: () => ({
        mainStar: "F5 V",
        otherStars: [],
        starClasses: ["F"],
        bodies: { scanned: 1, total: 1 },
        notables: [],
        bodyTypes: [],
        bio: { signals: 0, species: [] },
      }),
      routed: [{ name: "Eol Prou AB-C d1-2", starClass: "N" }],
      arrival: (addr) => (addr === 11 ? scan : null),
      stars: (b, scans, known) => {
        asked.push([b.prefix, [...scans]]);
        knownAsked.push([...known]);
        return new Map([0, 1, 2, 3].map((n) => [n, likely]));
      },
    });
    expect(asked).toEqual([["Eol Prou AB-C d1-", [[0, scan]]]]);
    // What a plotted route recorded of its main stars (owner 2026-11-30: star types).
    expect(knownAsked).toEqual([[[2, "N"]]]);
    // And a Spansh look-up: its main stars show the boxel's age window to mass codes f to h.
    const lookedUp: [number, string][][] = [];
    boxelTable({
      boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 5, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
      index: null,
      visited: [],
      speciesName: (id) => id,
      routed: [{ name: "Eol Prou AB-C d1-2", starClass: "N" }],
      lookup: () =>
        ({
          fetchedAt: "2026-11-30T00:00:00Z",
          complete: true,
          systems: {
            "2": { id64: 98, mainStar: "Neutron Star", otherStars: [], starClasses: ["N"], bodyCount: 1, notables: [], bodyTypes: [], species: [] },
            "4": { id64: 99, mainStar: "Black Hole", otherStars: [], starClasses: ["H"], bodyCount: 1, notables: [], bodyTypes: [], species: [] },
          },
        }) as never,
      stars: (_b, _scans, known) => {
        lookedUp.push([...known]);
        return null;
      },
    });
    // The look-up's words win over the route's for the same system.
    expect(lookedUp).toEqual([[[2, "Neutron Star"], [4, "Black Hole"]]]);
    expect(t.rows.map((r) => [r.n, r.mainStar, r.predictedStar ?? null, r.starClasses])).toEqual([
      [0, "F5 V", null, ["F"]],
      [1, "F5 V", null, ["F"]],
      [2, "N", null, ["N"]],
      // Nothing recorded: the prediction, and never a class for the star filter to hide a system by.
      [3, null, likely, []],
    ]);
    const none = boxelTable({
      boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 1, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
      index: null,
      visited: [],
      speciesName: (id) => id,
      stars: () => null,
    });
    expect(none.rows.every((r) => r.predictedStar === undefined)).toBe(true);
    expect(none.starChecks).toBeUndefined();
  });

  it("gives a system not flown and with no biology recorded the chance such systems hold some", async () => {
    const { boxelTable } = await import("../src/server/boxel.js");
    const odds = { chance: 0.3, path: "young" as const, average: 0.3 };
    const asked: (readonly [number, string | null | undefined])[] = [];
    const t = boxelTable({
      boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 2, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
      index: null,
      visited: [[11, "Eol Prou AB-C d1-0"]],
      speciesName: (id) => id,
      journal: () => ({
        mainStar: "F5 V",
        otherStars: [],
        starClasses: ["F"],
        bodies: { scanned: 1, total: 1 },
        notables: [],
        bodyTypes: [],
        bio: { signals: 0, species: [] },
      }),
      holds: () => (n, at) => {
        asked.push([n, at.star]);
        return holdsWith(0.3, { path: "young" });
      },
    });
    // Flown systems speak for themselves; the rest get the chance, sharpened by his one system scanned whole (no
    // biology there): weight 1 / (1 + 64) in mass code d (shared/bioByAgePath.ts sharpenBioByBoxel).
    const sharpened = { ...odds, chance: 0.2954, boxel: { systems: 1, change: -0.0046 } };
    expect(t.rows.map((r) => [r.n, r.bioOdds ?? null])).toEqual([
      [0, null],
      [1, sharpened],
      [2, sharpened],
    ]);
    // His own by the star he saw there.
    expect(asked).toEqual([[1, null], [2, null], [0, "F5 V"]]);
    // No address known for the boxel: nothing to read the path from.
    const none = boxelTable({
      boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 1, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
      index: null,
      visited: [],
      speciesName: (id) => id,
      holds: () => null,
    });
    expect(none.rows.every((r) => r.bioOdds === undefined)).toBe(true);
  });

  it("a look-up that has a system but none of its bodies says nothing of its bodies, and moves no odds", async () => {
    const { boxelTable } = await import("../src/server/boxel.js");
    const stats = { n: 100, bodies: 12, gasGiants: 0.6, gasGiantShare: 0.3, landable: 3, ringed: 1, valuableShare: 0.05 };
    const odds = { ...stats, path: "A" as const, richness: 5, average: stats };
    const sys = (bodyCount: number) => ({ id64: 1, mainStar: "F", otherStars: [], starClasses: ["F"], bodyCount, notables: [], bodyTypes: [], species: [] });
    const t = (one: number) =>
      boxelTable({
        boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 2, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
        index: null,
        visited: [],
        speciesName: (id) => id,
        lookup: () => ({ fetchedAt: "2026-12-01T00:00:00Z", complete: true, systems: { "0": sys(0), "1": sys(one) } }) as never,
        planetOdds: () => () => odds,
        holds: () => () => holdsWith(0.3),
      }).rows;
    const none = t(0);
    expect(none[0]!.bodies).toBeNull();
    // It gets the odds of a system nobody has scanned, and the one beside it keeps its own.
    expect(none[0]!.planetOdds!.bodies).toBe(12);
    expect(none[0]!.holds!.valuable).toBe(0.1);
    expect(none[2]!.planetOdds!.bodies).toBe(12);
    expect(none[2]!.planetOdds!.boxel).toBeUndefined();
    // Bodies that are known move them: 30 against the 13 an F star's system holds here, a ninth of it for one system.
    const some = t(30);
    expect(some[1]!.bodies).toEqual({ scanned: null, total: 30 });
    expect(some[2]!.planetOdds!.bodies).toBe(13.9);
  });

  it("carries the check of those predictions against his scans, per boxel", async () => {
    const { boxelTable } = await import("../src/server/boxel.js");
    const scan = { starType: "F", stellarMass: 1.2, temperature: 6500 };
    const miss = { n: 0, predicted: { cls: "G", right: 0.94, alive: 0.85 }, real: "F" };
    const saved = (id: string, prefix: string) => ({ id, prefix, end: 1, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" }) as never;
    const t = boxelTable({
      boxels: [saved("a", "Eol Prou AB-C d1-"), saved("b", "Eol Prou AB-C d2-"), saved("c", "Eol Prou AB-C d3-")],
      index: null,
      visited: [[11, "Eol Prou AB-C d1-0"], [12, "Eol Prou AB-C d2-0"]],
      speciesName: (id) => id,
      arrival: () => scan,
      stars: () => new Map(),
      // Nothing to check in the second boxel; the third has no scan and is not asked.
      starCheck: (b, scans) => (b.id === "a" ? { checked: scans.size, right: 0, misses: [miss] } : b.id === "c" ? { checked: 9, right: 9, misses: [] } : null),
    });
    expect(t.starChecks).toEqual([{ boxelId: "a", checked: 1, right: 0, misses: [miss] }]);
  });

  it("gives each system with a position its distance from him, marking a predicted one (owner 2026-11-30)", async () => {
    const { boxelTable } = await import("../src/server/boxel.js");
    const saved = (id: string, prefix: string, end: number) =>
      ({ id, prefix, end, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" }) as never;
    const asked: string[] = [];
    const sets: Record<string, { positions: Map<number, readonly [number, number, number]>; predicted: Set<number> }> = {
      a: {
        positions: new Map([
          [0, [10, 20, 30]],
          [1, [13, 24, 30]],
          [3, [10, 20, 130.04]],
        ]),
        predicted: new Set([3]),
      },
    };
    const input = {
      boxels: [saved("a", "Eol Prou AB-C d1-", 3), saved("b", "Eol Prou AB-C d2-", 1)],
      index: null,
      visited: [[11, "Eol Prou AB-C d1-0"]] as [number, string][],
      speciesName: (id: string) => id,
      positions: (b: { id: string }) => {
        asked.push(b.id);
        return sets[b.id] ?? null;
      },
    };
    const t = boxelTable({ ...input, here: [10, 20, 30] });
    // Where he is: 0; a seen position: 5 ly; no position: none; a predicted one: to a tenth, marked.
    expect(t.rows.map((r) => [r.boxelId, r.n, r.ly ?? null, r.lyPredicted ?? false])).toEqual([
      ["a", 0, 0, false],
      ["a", 1, 5, false],
      ["a", 2, null, false],
      ["a", 3, 100, true],
      ["b", 0, null, false],
      ["b", 1, null, false],
    ]);
    expect(asked).toEqual(["a", "b"]);
    // Where he is not known: no distances, and the positions are not worked out at all.
    asked.length = 0;
    const away = boxelTable({ ...input, here: null });
    expect(away.rows.every((r) => r.ly === undefined && r.lyPredicted === undefined)).toBe(true);
    expect(asked).toEqual([]);
  });
});
