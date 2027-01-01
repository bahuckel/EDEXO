/**
 * Look up a boxel on Spansh (src/server/boxelLookup.ts; owner, 2026-10-05, plan Q1).
 */
import { describe, expect, it } from "vitest";
import { createBoxelLookups, spanshSearchSystemFacts } from "../src/server/boxelLookup.js";
import { boxelTable } from "../src/server/boxel.js";
import type { SavedBoxelDTO } from "../src/shared/boxel.js";

const isPlant = (g: string) => ["Bacterium", "Stratum"].includes(g);
const body = (name: string, type: string, subtype: string, extra: Record<string, unknown> = {}) => ({
  name,
  type,
  subtype,
  distance_to_arrival: type === "Star" && extra.is_main_star ? 0 : 100,
  ...extra,
});
const system = (n: number, bodies: unknown[]) => ({
  name: `Eol Prou AB-C d1-${n}`,
  id64: 8_480_706_851 + n * 2 ** 35,
  body_count: bodies.length,
  bodies,
});

describe("a Spansh search result's facts", () => {
  it("reads stars, notables and species, a Helium-rich gas giant never as Helium", () => {
    const f = spanshSearchSystemFacts(
      system(3, [
        body("A", "Star", "K (Yellow-Orange) Star", { is_main_star: true }),
        body("B", "Star", "M (Red giant) Star"),
        body("1", "Planet", "Helium gas giant"),
        body("2", "Planet", "Helium-rich gas giant"),
        body("3", "Planet", "Earth-like world", { terraforming_state: "Candidate for terraforming" }),
        body("4", "Planet", "Rocky body", {
          terraforming_state: "Not terraformable",
          landmarks: [
            { type: "Bacterium", subtype: "Bacterium Aurasus" },
            { type: "Fumarole", subtype: "Silicate Vapour Fumarole" },
          ],
        }),
      ]),
      isPlant,
    )!;
    expect(f.mainStar).toBe("K");
    expect(f.otherStars).toEqual(["M giant"]);
    expect(f.starClasses).toEqual(["K", "M", "SG"]);
    expect(f.notables).toEqual([
      { kind: "earthlike", n: 1 },
      { kind: "helium", n: 1 },
    ]);
    expect(f.bodyTypes).toEqual(expect.arrayContaining(["helium_gg", "elw", "rocky", "terraformable"]));
    expect(f.species).toEqual(["Bacterium Aurasus"]);
    expect(f.bodyCount).toBe(6);
  });

  it("tells how much of a system is known: a higher count, the game's own count, a number left out", () => {
    const bodies = [body("Eol Prou AB-C d1-3", "Star", "K (Yellow-Orange) Star", { is_main_star: true }), body("Eol Prou AB-C d1-3 1", "Planet", "Icy body"), body("Eol Prou AB-C d1-3 2", "Planet", "Icy body")];
    const of = (over: Record<string, unknown>, list: unknown[] = bodies) => spanshSearchSystemFacts({ ...system(3, list), ...over }, isPlant)!;
    // Spansh's number may only be the bodies found so far, so nothing more is said of it.
    for (const k of ["honked", "listed", "counted", "gaps"]) expect(of({})).not.toHaveProperty(k);
    expect(of({ fss_count: 3 })).toMatchObject({ bodyCount: 3, counted: true });
    expect(of({ body_count: 9 })).toMatchObject({ bodyCount: 9, honked: true, listed: 3 });
    expect(of({}, [bodies[0], bodies[2]])).toMatchObject({ gaps: true });
  });
});

describe("looking a boxel up", () => {
  it("pages until the boxel's systems end, then marks the rest not on Spansh", async () => {
    const pages = [
      {
        count: 10_000,
        results: [...Array.from({ length: 99 }, (_, i) => system(i * 2, [])), system(300, [])],
      },
      { count: 10_000, results: [system(5, []), { name: "Eol Prou AB-C d12-4", bodies: [] }] },
    ];
    const asked: number[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const page = (JSON.parse(String(init.body)) as { page: number }).page;
      asked.push(page);
      return new Response(JSON.stringify(pages[page]), { status: 200 });
    }) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, gapMs: 0 });
    expect(l.start("Eol Prou AB-C d1-")).toBe(true);
    expect(l.start("Eol Prou AB-C d2-")).toBe(false);
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(asked).toEqual([0, 1]);
    const rec = l.get("eol prou ab-c d1-")!;
    expect(rec.complete).toBe(true);
    expect(Object.keys(rec.systems)).toHaveLength(101);

    const saved = {
      id: "a",
      prefix: "Eol Prou AB-C d1-",
      end: 6,
      skipped: [],
      boxel: "AB-C d1",
      sector: "Eol Prou",
    } as unknown as SavedBoxelDTO;
    const t = boxelTable({
      boxels: [saved],
      index: null,
      visited: [],
      speciesName: (i) => i,
      lookup: (p) => l.get(p),
    });
    expect(t.rows.map((r) => [r.n, r.from, !!r.notOnSpansh])).toEqual([
      [0, "lookup", false],
      [1, null, true],
      [2, "lookup", false],
      [3, null, true],
      [4, "lookup", false],
      [5, "lookup", false],
      [6, "lookup", false],
    ]);
    // Spansh's id64 rides along, so its button opens the system without a name search.
    expect(t.rows[2]!.systemAddress).toBe(8_480_706_851 + 2 * 2 ** 35);
    expect(t.rows[1]!.systemAddress).toBeNull();
    expect(t.lookups).toEqual([
      { boxelId: "a", fetchedAt: rec.fetchedAt, complete: true, systems: 101, highest: 300 },
    ]);
    // A look-up that found none of the boxel marks nothing: it cannot tell undiscovered from missed.
    const none = boxelTable({
      boxels: [saved],
      index: null,
      visited: [],
      speciesName: (i) => i,
      lookup: () => ({ prefix: saved.prefix, fetchedAt: rec.fetchedAt, complete: true, systems: {} }),
    });
    expect(none.rows.some((r) => r.notOnSpansh)).toBe(false);
  });

  it("keeps a whole earlier look-up when a new one is stopped part-way", async () => {
    const page = (from: number) => ({ count: 150, results: Array.from({ length: from ? 50 : 100 }, (_, i) => system(from + i, [])) });
    let stopAfterFirst = false;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      if (!url.startsWith("https://spansh.co.uk")) return new Response("[]", { status: 200 });
      const n = (JSON.parse(String(init.body)) as { page: number }).page;
      if (stopAfterFirst) l.stop();
      return new Response(JSON.stringify(page(n * 100)), { status: 200 });
    }) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, gapMs: 0 });
    const look = async () => {
      l.start("Eol Prou AB-C d1-");
      while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
      const rec = l.get("Eol Prou AB-C d1-")!;
      return [rec.complete, Object.keys(rec.systems).length];
    };
    expect(await look()).toEqual([true, 150]);
    stopAfterFirst = true;
    expect(await look()).toEqual([true, 150]);
    expect(l.status()!.note).toContain("last whole look-up");
    expect(l.status()!.systems).toBe(150);
  });

  it("keeps what a stopped first look-up read", async () => {
    const fetchImpl = (async () => {
      l.stop();
      return new Response(JSON.stringify({ count: 150, results: Array.from({ length: 100 }, (_, i) => system(i, [])) }), { status: 200 });
    }) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, gapMs: 0 });
    l.start("Eol Prou AB-C d1-");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    const rec = l.get("Eol Prou AB-C d1-")!;
    expect([rec.complete, Object.keys(rec.systems).length]).toEqual([false, 100]);
  });
});

// Owner 2026-11-24 (the whole-galaxy hunt's "EDSM only when Spansh fails"): one EDSM request for the boxel's names,
// main stars and places, kept as EDSM's and not as a whole Spansh list.
describe("EDSM when Spansh cannot be read", () => {
  it("lists the boxel's systems from EDSM, main stars only", async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      if (url.startsWith("https://spansh.co.uk")) return new Response("down", { status: 503 });
      return new Response(
        JSON.stringify([
          { name: "Skaudao AA-A h21", id64: 178879703, coords: { x: 3112, y: -731, z: 9348 }, primaryStar: { type: "O (Blue-White) Star" } },
          { name: "Skaudao AA-A h22", id64: 187268311, coords: { x: 3564, y: -132, z: 9484 }, primaryStar: { type: "Wolf-Rayet O Star" } },
          { name: "Skaudao AB-A h3", primaryStar: { type: "K (Yellow-Orange) Star" } },
        ]),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant: () => false, fetchImpl, gapMs: 0 });
    expect(l.start("Skaudao AA-A h")).toBe(true);
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(urls[1]).toContain("edsm.net/api-v1/systems?systemName=Skaudao%20AA-A%20h");
    const rec = l.get("Skaudao AA-A h")!;
    expect(rec.source).toBe("edsm");
    expect(rec.complete).toBe(false);
    expect(Object.keys(rec.systems)).toEqual(["21", "22"]);
    expect(rec.systems["22"]!.mainStar).toBe("Wolf-Rayet O");
    expect(rec.systems["21"]!.pos).toEqual([3112, -731, 9348]);
    expect(l.status()!.note).toContain("EDSM lists 2");
  });

  it("keeps a whole earlier Spansh look-up rather than EDSM's main stars (review R1)", async () => {
    let spanshUp = true;
    const fetchImpl = (async (url: string) => {
      if (url.startsWith("https://spansh.co.uk"))
        return spanshUp ? new Response(JSON.stringify({ count: 1, results: [system(4, [])] }), { status: 200 }) : new Response("down", { status: 503 });
      return new Response(JSON.stringify([{ name: "Eol Prou AB-C d1-9", primaryStar: { type: "K (Yellow-Orange) Star" } }]), { status: 200 });
    }) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, gapMs: 0 });
    l.start("Eol Prou AB-C d1-");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(l.get("Eol Prou AB-C d1-")!.complete).toBe(true);
    spanshUp = false;
    l.start("Eol Prou AB-C d1-");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    const rec = l.get("Eol Prou AB-C d1-")!;
    expect([rec.complete, rec.source, Object.keys(rec.systems)]).toEqual([true, undefined, ["4"]]);
    expect(l.status()!.note).toContain("last whole look-up");
  });

  it("asks Spansh for the boxel's highest system in one search sorted by address (owner 2026-12-04: added as one row)", async () => {
    const bodies: unknown[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(
        JSON.stringify({
          count: 10_000,
          results: [
            { name: "Screakao UT-Z d13-7450" },
            { name: "Screakao UT-Z d13-6859" },
            // A near name the filter also lists: not this boxel.
            { name: "Screakao UT-Z d130-99999" },
            { name: "Screakao UT-Z d13-2475" },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, gapMs: 0 });
    expect(await l.highest("Screakao UT-Z d13-0")).toBe(7450);
    expect(bodies[0]).toMatchObject({ filters: { name: { value: "Screakao UT-Z d13-*" } }, sort: [{ id64: { direction: "desc" } }], page: 0 });

    const down = createBoxelLookups({
      filePath: null,
      isPlant,
      fetchImpl: (async () => new Response("", { status: 503 })) as unknown as typeof fetch,
    });
    expect(await down.highest("Screakao UT-Z d13-0")).toBeNull();
    const none = createBoxelLookups({
      filePath: null,
      isPlant,
      fetchImpl: (async () => new Response(JSON.stringify({ results: [{ name: "Elsewhere AB-C d1-4" }] }), { status: 200 })) as unknown as typeof fetch,
    });
    expect(await none.highest("Screakao UT-Z d13-0")).toBeNull();
    expect(await none.highest("Sol")).toBeNull();
  });
});
