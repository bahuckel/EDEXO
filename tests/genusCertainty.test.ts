import { describe, expect, it } from "vitest";
import type { BodyExoState, SpeciesMatch } from "../src/shared/types.js";
import path from "node:path";
import { genusCertaintyForBodyForTests } from "../src/server/snapshot.js";
import { hiddenBacteriumGenus } from "../src/server/candidatePipeline.js";
import { loadSpeciesDatabaseFromTree } from "../src/server/speciesTreeLoader.js";
import type { PlanetScan } from "../src/shared/types.js";

function match(genusDir: string, genus: string, unsupported = false): SpeciesMatch {
  return {
    entry: {
      id: `${genusDir}_x`,
      displayName: `${genus} x`,
      genus,
      genusDataDir: genusDir,
      criteria: {},
      ...(unsupported ? { predictionUnsupported: { reason: "r", sourceKey: "location_requirement" } } : {}),
    },
    reasons: [],
  } as unknown as SpeciesMatch;
}

/** A candidate demoted behind "show unlikely (N)" — listed, but not part of the default panel. */
function demoted(genusDir: string, genus: string): SpeciesMatch {
  return { ...match(genusDir, genus), unlikely: true } as unknown as SpeciesMatch;
}

function body(signals: number | null): BodyExoState {
  return { biologicalSignals: signals } as unknown as BodyExoState;
}

/**
 * One genus per biological signal, never the same genus twice. Comparing the candidate genus count
 * with the signal count the game already reported is what turns a candidate list into a verdict.
 */
describe("genusCertaintyForBody", () => {
  it("declares certainty when candidate genera equal the signal count", () => {
    const c = genusCertaintyForBodyForTests(body(2), [
      match("bacterium", "Bacterium"),
      match("stratum", "Stratum"),
    ]);
    expect(c).toEqual({
      status: "certain",
      signalCount: 2,
      candidateGenera: 2,
      genera: ["Bacterium", "Stratum"],
    });
  });

  it("counts genera, not species — three Bacterium species are still one genus", () => {
    const c = genusCertaintyForBodyForTests(body(1), [
      match("bacterium", "Bacterium"),
      match("bacterium", "Bacterium"),
      match("bacterium", "Bacterium"),
    ]);
    expect(c?.status).toBe("certain");
    expect(c?.candidateGenera).toBe(1);
  });

  it("reports ambiguity when there are more candidate genera than signals", () => {
    const c = genusCertaintyForBodyForTests(body(1), [
      match("bacterium", "Bacterium"),
      match("stratum", "Stratum"),
      match("tussock", "Tussock"),
    ]);
    expect(c?.status).toBe("ambiguous");
    expect(c?.candidateGenera).toBe(3);
  });

  it("flags a data defect when there are fewer candidate genera than signals", () => {
    // Impossible in game: the signals are there, so a gate is excluding a genus that really grows here.
    const c = genusCertaintyForBodyForTests(body(3), [match("bacterium", "Bacterium")]);
    expect(c?.status).toBe("underCovered");
    expect(c!.signalCount - c!.candidateGenera).toBe(2);
  });

  it("excludes not-predicted species, so they cannot manufacture certainty", () => {
    // Electricae radialem needs a nebula we cannot check. Letting it satisfy the signal count would
    // claim a certainty nobody earned.
    const c = genusCertaintyForBodyForTests(body(2), [
      match("bacterium", "Bacterium"),
      match("electricae", "Electricae", true),
    ]);
    expect(c?.status).toBe("underCovered");
    expect(c?.candidateGenera).toBe(1);
  });

  it("does not let the unlikely tier manufacture certainty", () => {
    // Two signals, one shown candidate and one demoted. The commander is looking at one genus, so
    // the honest verdict is that a genus is missing — not that both are confirmed.
    const c = genusCertaintyForBodyForTests(body(2), [
      match("bacterium", "Bacterium"),
      demoted("stratum", "Stratum"),
    ]);
    expect(c?.status).toBe("underCovered");
    expect(c?.candidateGenera).toBe(1);
    expect(c?.genera).toEqual(["Bacterium"]);
  });

  it("returns null when every candidate is demoted", () => {
    expect(genusCertaintyForBodyForTests(body(1), [demoted("bacterium", "Bacterium")])).toBeNull();
  });

  it("returns null when the body has no signal count or no candidates", () => {
    expect(genusCertaintyForBodyForTests(body(null), [match("bacterium", "Bacterium")])).toBeNull();
    expect(genusCertaintyForBodyForTests(body(0), [match("bacterium", "Bacterium")])).toBeNull();
    expect(genusCertaintyForBodyForTests(body(2), [])).toBeNull();
  });

  /*
    Tegnae HT-Z d13-1 1 a (2026-09-25): one signal, nothing passing the gates, Anemone put back to
    fill the count — and the line read "confirmed from the signal count alone". It was Bark Mounds.
  */
  it("calls a count met only by put-back rows a best guess, not certain", () => {
    const restored = { ...match("anemone", "Anemone"), restoredForSignalCount: true } as SpeciesMatch;
    expect(genusCertaintyForBodyForTests(body(1), [restored])).toEqual({
      status: "bestGuess",
      signalCount: 1,
      candidateGenera: 1,
      genera: ["Anemone"],
      restoredGenera: ["Anemone"],
    });
  });

  it("stays certain when a put-back genus also has a row that passed on its own", () => {
    const restored = { ...match("anemone", "Anemone"), restoredForSignalCount: true } as SpeciesMatch;
    const c = genusCertaintyForBodyForTests(body(1), [restored, match("anemone", "Anemone")]);
    expect(c?.status).toBe("certain");
  });

  /*
    Owner 2026-12-15 ("judge as if on"): with Bacterium switched off, four other genera for four signals read "certain"
    and were wrong 66-73 % of the time; Bacterium had taken a slot (Leamao BA-A f1692 1 a).
  */
  it("counts a hidden Bacterium that could grow here, so 'certain' means the same with the switch off", () => {
    const four = [match("fumerola", "Fumerola"), match("fungoida", "Fungoida"), match("osseus", "Osseus"), match("tussock", "Tussock")];
    const hidden = { dir: "bacterium", name: "Bacterium" };
    expect(genusCertaintyForBodyForTests(body(4), four, hidden)).toMatchObject({ status: "ambiguous", candidateGenera: 5 });
    expect(genusCertaintyForBodyForTests(body(4), four)).toMatchObject({ status: "certain", candidateGenera: 4 });
    const c = genusCertaintyForBodyForTests(body(4), four.slice(0, 3), hidden);
    expect(c).toMatchObject({ status: "certain", candidateGenera: 4 });
    expect(c!.genera).toContain("Bacterium");
    // Shown already (the switch on): counted once.
    expect(genusCertaintyForBodyForTests(body(2), [match("bacterium", "Bacterium"), match("stratum", "Stratum")], hidden)).toMatchObject({
      status: "certain",
      candidateGenera: 2,
    });
  });

  it("finds Bacterium possible on a thin methane rock, not on an airless one, and not after a DSS", () => {
    const db = loadSpeciesDatabaseFromTree(path.resolve(__dirname, ".."));
    const root = path.resolve(__dirname, "..");
    const leamao = {
      PlanetClass: "Rocky body",
      Atmosphere: "thin methane atmosphere",
      AtmosphereType: "Methane",
      AtmosphereComposition: [{ Name: "Methane", Percent: 100 }],
      Volcanism: "metallic magma volcanism",
      SurfaceTemperature: 90,
      SurfaceGravity: 1.2,
      SurfacePressure: 5000,
      Landable: true,
      Parents: [{ Star: 0 }],
    } as unknown as PlanetScan;
    const b = { biologicalSignals: 4, systemAddress: 1, bodyId: 2 } as unknown as BodyExoState;
    const inputs = (scan: PlanetScan) => ({ scan, rec: null, ctx: { parentStarType: "Y" } as never, journalHost: null });
    expect(hiddenBacteriumGenus(b, inputs(leamao), db, root)).toEqual({ dir: "bacterium", name: "Bacterium" });
    const airless = { ...leamao, Atmosphere: "", AtmosphereType: "None", AtmosphereComposition: [], SurfacePressure: 0 } as unknown as PlanetScan;
    expect(hiddenBacteriumGenus(b, inputs(airless), db, root)).toBeNull();
    const dss = { ...b, genusHints: [{ Genus_Localised: "Osseus" }] } as unknown as BodyExoState;
    expect(hiddenBacteriumGenus(dss, inputs(leamao), db, root)).toBeNull();
  });
});
