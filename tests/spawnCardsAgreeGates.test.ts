/**
 * Plan-1.4.4 §9c, fixed in 1.4.5 (docs/plan-1.4.5.md §3): seen during the refactor and left alone then, because a
 * refactor may not change behaviour. The spawn cards now read a body the way the matcher's gates do, and the bell's
 * held-back count takes the service's clock.
 */
import { describe, expect, it } from "vitest";
import { spectralKeyInTable } from "../src/shared/starSpectralKeys.js";
import { journalReportsAnyVolcanism } from "../src/shared/speciesSpawnCardParts.js";
import { buildEncyclopediaPayload, getCachedSpeciesDatabase } from "../src/server/snapshot.js";
import { buildEncyclopediaSpawnConditionCards } from "../src/shared/speciesSpawnConditionCards.js";
import { createNoticesService } from "../src/server/notices.js";
import type { PlanetScan, SpeciesEntry } from "../src/shared/types.js";

describe("the colour table's classes, as the gate folds them", () => {
  it("puts a white dwarf or Wolf-Rayet subtype under its family", () => {
    expect(spectralKeyInTable("DA", ["D"])).toBe(true);
    expect(spectralKeyInTable("DAB", ["d"])).toBe(true);
    expect(spectralKeyInTable("WC", ["W"])).toBe(true);
    expect(spectralKeyInTable("K", ["K", "M"])).toBe(true);
    expect(spectralKeyInTable("K", ["D", "W"])).toBe(false);
    // A family is not its own subtype's table entry.
    expect(spectralKeyInTable("D", ["DA"])).toBe(false);
  });
});

describe("volcanism on the cards", () => {
  it("reads every spelling of none as quiet, as the gate does", () => {
    const scan = (Volcanism: unknown) => ({ Volcanism }) as unknown as PlanetScan;
    for (const quiet of ["", "None", "no", "No volcanism", null, undefined]) expect(journalReportsAnyVolcanism(scan(quiet))).toBe(false);
    expect(journalReportsAnyVolcanism(scan("minor silicate vapour geysers volcanism"))).toBe(true);
  });
});

describe("the geological signals card", () => {
  it("matches nothing on an empty fragment, as the gate does", () => {
    buildEncyclopediaPayload();
    const real = getCachedSpeciesDatabase().species[0]!;
    const entry = { ...real, criteria: { ...real.criteria, geologicalSignalIncludes: ["", "  "] } } as SpeciesEntry;
    const cards = buildEncyclopediaSpawnConditionCards({
      entry,
      scan: null,
      estimatedSurfaceTempK: null,
      speciesMatchContext: { signalHints: ["biological signals 2"] } as never,
    });
    const geo = cards.find((c) => c.id === "geological-signals")!;
    expect(geo.tier).toBe("red");
    expect(geo.caption).toBe("No matching signal");
  });
});

describe("the bell's held-back count", () => {
  it("is stamped by the service's clock", () => {
    const at = Date.parse("2026-12-04T05:59:00Z");
    const n = createNoticesService({ filePath: null, now: () => at });
    n.announceEddnHeldBack({ ruleKey: "preset:ggg", label: "Green gas giants", count: 3, hour: "2026-12-04T05" }, 10);
    expect(n.list()[0]!.at).toBe("2026-12-04T05:59:00.000Z");
  });
});
