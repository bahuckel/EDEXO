import { describe, expect, it } from "vitest";
import type { BodyExoState, SpeciesMatch } from "../src/shared/types.js";
import { genusCertaintyForBody } from "../src/server/bodyDecorations.js";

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
    const c = genusCertaintyForBody(body(2), [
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
    const c = genusCertaintyForBody(body(1), [
      match("bacterium", "Bacterium"),
      match("bacterium", "Bacterium"),
      match("bacterium", "Bacterium"),
    ]);
    expect(c?.status).toBe("certain");
    expect(c?.candidateGenera).toBe(1);
  });

  it("reports ambiguity when there are more candidate genera than signals", () => {
    const c = genusCertaintyForBody(body(1), [
      match("bacterium", "Bacterium"),
      match("stratum", "Stratum"),
      match("tussock", "Tussock"),
    ]);
    expect(c?.status).toBe("ambiguous");
    expect(c?.candidateGenera).toBe(3);
  });

  it("flags a data defect when there are fewer candidate genera than signals", () => {
    // Impossible in game: the signals are there, so a gate is excluding a genus that really grows here.
    const c = genusCertaintyForBody(body(3), [match("bacterium", "Bacterium")]);
    expect(c?.status).toBe("underCovered");
    expect(c!.signalCount - c!.candidateGenera).toBe(2);
  });

  it("excludes not-predicted species, so they cannot manufacture certainty", () => {
    // Electricae radialem needs a nebula we cannot check. Letting it satisfy the signal count would
    // claim a certainty nobody earned.
    const c = genusCertaintyForBody(body(2), [
      match("bacterium", "Bacterium"),
      match("electricae", "Electricae", true),
    ]);
    expect(c?.status).toBe("underCovered");
    expect(c?.candidateGenera).toBe(1);
  });

  it("does not let the unlikely tier manufacture certainty", () => {
    // Two signals, one shown candidate and one demoted. The commander is looking at one genus, so
    // the honest verdict is that a genus is missing — not that both are confirmed.
    const c = genusCertaintyForBody(body(2), [
      match("bacterium", "Bacterium"),
      demoted("stratum", "Stratum"),
    ]);
    expect(c?.status).toBe("underCovered");
    expect(c?.candidateGenera).toBe(1);
    expect(c?.genera).toEqual(["Bacterium"]);
  });

  it("returns null when every candidate is demoted", () => {
    expect(genusCertaintyForBody(body(1), [demoted("bacterium", "Bacterium")])).toBeNull();
  });

  it("returns null when the body has no signal count or no candidates", () => {
    expect(genusCertaintyForBody(body(null), [match("bacterium", "Bacterium")])).toBeNull();
    expect(genusCertaintyForBody(body(0), [match("bacterium", "Bacterium")])).toBeNull();
    expect(genusCertaintyForBody(body(2), [])).toBeNull();
  });

  /*
    Bleetheau HT-Z d13-1 1 a (2026-09-25): one signal, nothing passing the gates, Anemone put back to
    fill the count — and the line read "confirmed from the signal count alone". It was Bark Mounds.
  */
  it("calls a count met only by put-back rows a best guess, not certain", () => {
    const restored = { ...match("anemone", "Anemone"), restoredForSignalCount: true } as SpeciesMatch;
    expect(genusCertaintyForBody(body(1), [restored])).toEqual({
      status: "bestGuess",
      signalCount: 1,
      candidateGenera: 1,
      genera: ["Anemone"],
      restoredGenera: ["Anemone"],
    });
  });

  it("stays certain when a put-back genus also has a row that passed on its own", () => {
    const restored = { ...match("anemone", "Anemone"), restoredForSignalCount: true } as SpeciesMatch;
    const c = genusCertaintyForBody(body(1), [restored, match("anemone", "Anemone")]);
    expect(c?.status).toBe("certain");
  });

  /*
    Bacterium is always among the candidates since 2026-12-23 (the filter works on what is shown, after this): without it
    four genera for four signals read "certain" and were wrong 66-73 % of the time.
  */
  it("counts Bacterium like any other genus", () => {
    const four = [match("fumerola", "Fumerola"), match("fungoida", "Fungoida"), match("osseus", "Osseus"), match("bacterium", "Bacterium")];
    expect(genusCertaintyForBody(body(4), four)).toMatchObject({ status: "certain", candidateGenera: 4 });
    expect(genusCertaintyForBody(body(4), [...four, match("tussock", "Tussock")])).toMatchObject({ status: "ambiguous", candidateGenera: 5 });
  });
});
