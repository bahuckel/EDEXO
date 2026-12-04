/**
 * The hunt for rare stars (owner 2026-12-04, testing the 1.4.5 exe): "Hunt incorrectly thinks that a system is
 * undiscovered, when I can find it in spansh/edsm" and "we also need like Wolf-Rayet - all option that includes all
 * types of them, also group star types based on type". Star families in both spellings (shared/starGroups.ts), the
 * "all" targets through the hunt's sums, the Stars filter's order, one boxel looked up on its own, and the card's
 * names leaving out every system a look-up lists.
 */
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BoxelLookupRecord, BoxelLookupService, LookupSystemFacts } from "../src/server/boxelLookup.js";
import {
  knownTargetsIn,
  lookupRecordFor,
  lookupStateOf,
  queueHuntLookup,
  queueHuntLookups,
  setGalaxyHuntLookupService,
} from "../src/server/galaxyHuntLookups.js";
import { expectedMatches, loadFeatureTable, starGroups, starTypes } from "../src/server/expeditionTargets.js";
import { inStarGroup, starFamilyOf, starGroupOfTarget, starTargetWords } from "../src/shared/starGroups.js";
import { starKeyOfName } from "../src/shared/starHeightMix.js";
import { starOptions } from "../src/client/ExpeditionDrawer.js";
import { createHttpServer, type HttpServerOptions } from "../src/server/httpServer.js";

const root = path.resolve(__dirname, "..");

const sys = (mainStar: string): LookupSystemFacts => ({ mainStar, otherStars: [], starClasses: [], bodyCount: 1, notables: [], bodyTypes: [], species: [] });
const record = (prefix: string, systems: Record<string, LookupSystemFacts>, complete = true): BoxelLookupRecord => ({
  prefix,
  fetchedAt: "2026-12-04T00:00:00.000Z",
  complete,
  systems,
});

afterEach(() => {
  setGalaxyHuntLookupService(null);
  vi.useRealTimers();
});

describe("star families, in Spansh's words and in a look-up's", () => {
  it.each([
    ["Wolf-Rayet NC Star", "wolf-rayet"],
    ["Wolf-Rayet O", "wolf-rayet"],
    ["White Dwarf (DAV) Star", "white-dwarf"],
    ["A (Blue-White super giant) Star", "supergiant"],
    ["A supergiant", "supergiant"],
    ["M (Red giant) Star", "giant"],
    ["K giant", "giant"],
    ["Neutron Star", "remnant"],
    ["Black Hole", "remnant"],
    ["T Tauri Star", "young"],
    ["T Tauri", "young"],
    ["Herbig Ae/Be Star", "young"],
    ["CN Star", "carbon"],
    ["MS-type", "carbon"],
    ["L (Brown dwarf) Star", "brown-dwarf"],
    ["T", "brown-dwarf"],
    ["K (Yellow-Orange) Star", "main"],
    ["F", "main"],
  ])("%s is %s", (name, family) => {
    expect(starFamilyOf(name)).toBe(family);
  });

  it("puts every type the hunt's table knows in a family", () => {
    const types = starTypes(loadFeatureTable(root));
    expect(types.length).toBeGreaterThan(30);
    expect(types.filter((t) => t.family === "other").map((t) => t.name)).toEqual([]);
  });

  it("lets the giants take the supergiants in, and reads a group target", () => {
    expect(inStarGroup("giants", "B (Blue-White super giant) Star")).toBe(true);
    expect(inStarGroup("supergiants", "M (Red giant) Star")).toBe(false);
    expect(starGroupOfTarget("group:wolf-rayet")).toBe("wolf-rayet");
    expect(starGroupOfTarget("group:nonsense")).toBeNull();
    expect(starGroupOfTarget("Wolf-Rayet O Star")).toBeNull();
    expect(starTargetWords("group:wolf-rayet")).toBe("Wolf-Rayet star (any)");
    expect(starTargetWords("Neutron Star")).toBe("Neutron");
  });
});

describe("a whole family as the hunt's target", () => {
  const table = loadFeatureTable(root);
  const cell = table.byMass.h!;

  it("expects the sum of its types", () => {
    const one = (star: string) => expectedMatches({ kind: "star", star }, cell, table, 100);
    const sum = ["Wolf-Rayet O Star", "Wolf-Rayet C Star", "Wolf-Rayet NC Star", "Wolf-Rayet N Star"].reduce((a, s) => a + one(s), 0);
    expect(one("group:wolf-rayet")).toBeCloseTo(sum, 9);
    expect(one("group:wolf-rayet")).toBeGreaterThan(0);
    expect(one("group:giants")).toBeGreaterThan(one("group:supergiants"));
  });

  it("lists the families with more than one type, with their systems", () => {
    const groups = starGroups(table);
    const wr = groups.find((g) => g.name === "group:wolf-rayet")!;
    const types = starTypes(table).filter((t) => t.family === "wolf-rayet");
    expect(types).toHaveLength(4);
    expect(wr.systems).toBe(types.reduce((a, t) => a + t.systems, 0));
    expect(groups.map((g) => g.name)).toContain("group:white-dwarf");
  });

  it("counts a look-up's found by the family", () => {
    const r = record("X AA-A h", { 0: sys("Wolf-Rayet O"), 1: sys("Wolf-Rayet NC"), 2: sys("A supergiant"), 3: sys("M giant"), 4: sys("K") });
    expect(knownTargetsIn(r, { kind: "star", star: "group:wolf-rayet" })).toBe(2);
    expect(knownTargetsIn(r, { kind: "star", star: "group:giants" })).toBe(2);
    expect(knownTargetsIn(r, { kind: "star", star: "group:supergiants" })).toBe(1);
  });

  it("takes the height factor of its commonest type", () => {
    expect(starKeyOfName("group:wolf-rayet")).toBe("W");
    expect(starKeyOfName("group:white-dwarf")).toBe("D");
    expect(starKeyOfName("group:remnant")).toBeNull();
  });
});

describe("the Stars filter", () => {
  it("lists the families first, then each type under its family", () => {
    const opts = starOptions({
      stars: [
        { name: "K (Yellow-Orange) Star", systems: 1000, family: "main" },
        { name: "Wolf-Rayet C Star", systems: 5, family: "wolf-rayet" },
        { name: "Wolf-Rayet O Star", systems: 9, family: "wolf-rayet" },
        { name: "Neutron Star", systems: 50, family: "remnant" },
      ],
      starGroups: [{ name: "group:wolf-rayet", label: "Wolf-Rayet — all", systems: 14 }],
    });
    expect(opts.map((o) => o.value)).toEqual(["group:wolf-rayet", "Wolf-Rayet O Star", "Wolf-Rayet C Star", "Neutron Star", "K (Yellow-Orange) Star"]);
    expect(opts[1]!.note).toMatch(/^Wolf-Rayet · /);
  });
});

describe("one boxel looked up on its own", () => {
  function service(records: Map<string, BoxelLookupRecord>): BoxelLookupService & { started: string[] } {
    const started: string[] = [];
    return {
      started,
      get: (p) => records.get(p) ?? null,
      status: () => null,
      start(p) {
        started.push(p);
        records.set(p, record(p, { 0: sys("K") }));
        return true;
      },
      stop() {},
      highest: async () => null,
    };
  }

  it("goes first, is not repeated, and says where it stands", async () => {
    vi.useFakeTimers();
    const records = new Map<string, BoxelLookupRecord>([["Done h", record("Done h", { 0: sys("K") })]]);
    const svc = service(records);
    setGalaxyHuntLookupService(svc);
    expect(lookupStateOf("Mine h")).toEqual({ state: "none" });
    queueHuntLookups(["A h", "B h"]);
    queueHuntLookup("Mine h");
    queueHuntLookup("Mine h");
    expect(queueHuntLookup("Done h")).toBe(true);
    await vi.runAllTimersAsync();
    expect(svc.started[0]).toBe("A h"); // already running when the boxel was asked for
    expect(svc.started.filter((p) => p === "Mine h")).toHaveLength(1);
    expect(svc.started.indexOf("Mine h")).toBeLessThan(svc.started.indexOf("B h"));
    expect(svc.started).not.toContain("Done h");
    expect(lookupStateOf("Mine h")).toEqual({ state: "done", fetchedAt: "2026-12-04T00:00:00.000Z" });
  });

  it("keeps an unfinished look-up's systems as known", () => {
    const records = new Map([["Half h", record("Half h", { 3: sys("K") }, false)]]);
    setGalaxyHuntLookupService(service(records));
    expect(Object.keys(lookupRecordFor("Half h")!.systems)).toEqual(["3"]);
    expect(lookupStateOf("Half h").state).toBe("none");
  });

  it("is refused without a Spansh service", () => {
    expect(queueHuntLookup("Any h")).toBe(false);
  });
});

describe("the galaxy map card's names", () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const c of closers.splice(0)) await c();
  });

  it("leave out every system a look-up of the boxel lists, and split the rest at the highest known number", async () => {
    const { server, listening } = createHttpServer({
      port: 0,
      bindHost: "127.0.0.1",
      getSnapshot: () => ({}) as never,
      getStatus: () => ({}) as never,
      getCommanderPosition: () => null,
      getCommanderSystem: () => null,
      scheduleBroadcast: () => undefined,
    } as HttpServerOptions);
    await listening;
    closers.push(() => new Promise((r) => server.close(() => r())));
    const port = (server.address() as AddressInfo).port;
    type Card = {
      boxel: { name: string | null };
      candidates: string[];
      candidatesCount: number;
      maybe: string[];
      maybeCount: number;
      highestKnown: number | null;
      estimate: number;
      lookup?: { state: string };
    };
    const get = async (p: string) => (await fetch(`http://127.0.0.1:${port}${p}`)).json() as Promise<Card>;
    const url = "/api/expedition/boxel?key=d:39,31,19:0&x=0&y=0&z=0";

    const records = new Map<string, BoxelLookupRecord>();
    setGalaxyHuntLookupService({ get: (p) => records.get(p) ?? null, status: () => null, start: () => false, stop() {}, highest: async () => null });
    const before = await get(url);
    expect(before.boxel.name).toBeTruthy();
    expect(before.lookup).toEqual({ state: "none" });
    // Whatever the galaxy index knows already sets the start; nothing past its highest number is "sure".
    const base = (before.highestKnown ?? -1) + 1;
    expect(before.candidatesCount).toBe(before.candidates.length);

    const prefix = /[a-h]\d+$/i.test(before.boxel.name!) ? `${before.boxel.name}-` : before.boxel.name!;
    // Spansh knows base, base+2 and base+5, EDSM base+7 too: base+1, +3, +4 and +6 exist and nobody logged them; past
    // base+7 they may not exist.
    const at = (k: number) => String(base + k);
    records.set(prefix, { ...record(prefix, { [at(0)]: sys("K"), [at(2)]: sys("K"), [at(5)]: sys("K") }), edsmExtra: { [at(7)]: sys("M") }, q: 2 });
    const after = await get(url);
    expect(after.lookup?.state).toBe("done");
    expect(after.highestKnown).toBe(base + 7);
    for (const k of [1, 3, 4, 6]) expect(after.candidates).toContain(`${prefix}${base + k}`);
    for (const k of [0, 2, 5, 7]) expect(after.candidates).not.toContain(`${prefix}${base + k}`);
    expect(after.candidatesCount).toBe(before.candidatesCount + 4);
    expect(after.maybe[0]).toBe(`${prefix}${base + 8}`);
    expect(after.maybeCount).toBe(Math.max(0, after.estimate - (base + 8)));
  });
});
