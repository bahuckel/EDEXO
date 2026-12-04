/**
 * The hunt, third round (owner 2026-12-04): "after a spansh test, no systems were removed from the list", "the 200
 * number seems arbitrary", and the HUD's Hunt line staying after "Stop the HUD hunt". Spansh's name filter is a word
 * search ("Eephaim AA-A h" lists Eephaim AA-A f systems first), so the look-up stopped at once and saved an AA-A h
 * boxel as complete with none of its systems: it now asks `<prefix>*`, skips a stray name, takes EDSM's extra names in
 * and drops records from before. The card's names split at the highest known number. The hunt has a revision the
 * snapshot carries.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBoxelLookups, LOOKUP_QUERY, spanshPrefixQuery, type LookupSystemFacts } from "../src/server/boxelLookup.js";
import { candidateParts, type ExpeditionBoxel } from "../src/server/expedition.js";
import { forgetHunt, huntRevision, lookupSystems, rememberHunt, setHuntChangeListener } from "../src/server/galaxyHuntLookups.js";

const spanshSystem = (name: string) => ({ name, id64: 1, bodies: [] });

afterEach(() => {
  setHuntChangeListener(null);
  forgetHunt();
});

describe("the Spansh look-up asks for the boxel's names, not words", () => {
  it("sends `<prefix>*`, and a stray name on a full page does not end it", async () => {
    const bodies: { filters: { name: { value: string } }; page: number }[] = [];
    const pageOne = [...Array.from({ length: 50 }, (_, i) => spanshSystem(`Eephaim AA-A h${i}`)), spanshSystem("Eephaim AA-A f1227"), ...Array.from({ length: 49 }, (_, i) => spanshSystem(`Eephaim AA-A h${50 + i}`))];
    const pages = [{ count: 103, results: pageOne }, { count: 103, results: [spanshSystem("Eephaim AA-A h99"), spanshSystem("Eephaim AA-A h100")] }];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("edsm.net")) return new Response(JSON.stringify([{ name: "Eephaim AA-A h120" }, { name: "Eephaim AA-A h3" }]), { status: 200 });
      const b = JSON.parse(String(init!.body)) as (typeof bodies)[number];
      bodies.push(b);
      return new Response(JSON.stringify(pages[b.page]), { status: 200 });
    }) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant: () => false, fetchImpl, gapMs: 0 });
    l.start("Eephaim AA-A h");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(bodies.map((b) => [b.filters.name.value, b.page])).toEqual([
      ["Eephaim AA-A h*", 0],
      ["Eephaim AA-A h*", 1],
    ]);
    const rec = l.get("Eephaim AA-A h")!;
    expect(rec.q).toBe(LOOKUP_QUERY);
    expect(rec.complete).toBe(true);
    expect(Object.keys(rec.systems)).toHaveLength(101);
    // EDSM's names Spansh does not have are kept beside its list, and count as known.
    expect(Object.keys(rec.edsmExtra ?? {})).toEqual(["120"]);
    expect(Object.keys(lookupSystems(rec))).toHaveLength(102);
    expect(l.status()!.note).toContain("1 more on EDSM");
  });

  it("makes the prefix query by appending a star", () => {
    expect(spanshPrefixQuery("Dryi Aoc AI-H d11-")).toBe("Dryi Aoc AI-H d11-*");
  });

  it("takes a record from the old word search as not looked up", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-lookup-"));
    const file = path.join(dir, "edexo-boxel-lookups.json");
    const fetchedAt = new Date().toISOString();
    const sys: LookupSystemFacts = { mainStar: "K", otherStars: [], starClasses: [], bodyCount: 1, notables: [], bodyTypes: [], species: [] };
    writeFileSync(
      file,
      JSON.stringify({
        formatVersion: 1,
        boxels: [
          { prefix: "Eephaim AA-A h", fetchedAt, complete: true, systems: {} },
          { prefix: "Dryi Aoc AA-A h", fetchedAt, complete: true, systems: { 0: sys }, q: LOOKUP_QUERY },
        ],
      }),
    );
    const l = createBoxelLookups({ filePath: file, isPlant: () => false });
    expect(l.get("Eephaim AA-A h")).toBeNull();
    expect(Object.keys(l.get("Dryi Aoc AA-A h")!.systems)).toEqual(["0"]);
  });
});

describe("the card's names, split at the highest known number", () => {
  const boxel = { name: "Dryi Aoc AA-A h" } as ExpeditionBoxel;
  const known = (nums: number[]) => new Set(nums.map((n) => `dryi aoc aa-a h${n}`));

  it("lists the numbers nobody logged below the highest as sure, the rest up to the estimate as maybe", () => {
    const p = candidateParts(boxel, 10, known([0, 1, 3, 6]));
    expect(p.highestKnown).toBe(6);
    expect(p.sure).toEqual(["Dryi Aoc AA-A h2", "Dryi Aoc AA-A h4", "Dryi Aoc AA-A h5"]);
    expect(p.maybe).toEqual(["Dryi Aoc AA-A h7", "Dryi Aoc AA-A h8", "Dryi Aoc AA-A h9"]);
    expect([p.sureCount, p.maybeCount]).toEqual([3, 3]);
  });

  it("lists nothing past the highest when the estimate is smaller, and leaves out what is not a system", () => {
    const all = Array.from({ length: 84 }, (_, i) => i).filter((n) => n !== 60);
    const p = candidateParts(boxel, 75, known(all));
    expect([p.sure, p.maybeCount]).toEqual([["Dryi Aoc AA-A h60"], 0]);
    expect(candidateParts(boxel, 75, known(all), new Set([60])).sureCount).toBe(0);
  });

  it("knows nothing sure when no system is known, and caps the names but not the count", () => {
    const p = candidateParts(boxel, 1200, new Set());
    expect([p.highestKnown, p.sureCount, p.maybeCount, p.maybe.length]).toEqual([null, 0, 1200, 500]);
    expect(candidateParts({ name: null } as unknown as ExpeditionBoxel, 10, new Set()).maybeCount).toBe(0);
  });
});

describe("the hunt's revision", () => {
  it("moves on a new hunt and on a stop, not on the same hunt asked again, and tells its listener", () => {
    const told = vi.fn();
    setHuntChangeListener(told);
    const r0 = huntRevision();
    rememberHunt("star:group:wolf-rayet", null);
    rememberHunt("star:group:wolf-rayet", null);
    expect(huntRevision()).toBe(r0 + 1);
    rememberHunt("star:group:giants", null);
    forgetHunt();
    forgetHunt();
    expect(huntRevision()).toBe(r0 + 3);
    expect(told).toHaveBeenCalledTimes(3);
  });
});
