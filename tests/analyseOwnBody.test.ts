/**
 * `ScanOrganic Analyse` naming the wrong body (plan 2.4, Fable S4; owner 2026-09-22: board and fly
 * off before the analysis ends, and `Analyse` fires at wherever the ship is). The run was taken on
 * body 5; the Analyse names body 7. It completes the run on 5 and leaves 7 alone.
 */
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { speciesKeyFromOrganicJournal } from "../src/server/organicTracking.js";
import type { JournalLine } from "../src/shared/types.js";

const SA = 1234567890123;
const organic = (type: string, body: number, t: number, species = "Osseus Spiralis") =>
  ({
    timestamp: `2026-10-02T10:0${t}:00Z`,
    event: "ScanOrganic",
    ScanType: type,
    Genus: "$Codex_Ent_Osseus_Genus_Name;",
    Genus_Localised: "Osseus",
    Species: `$Codex_Ent_${species.replace(" ", "_")}_Name;`,
    Species_Localised: species,
    SystemAddress: SA,
    Body: body,
  }) as unknown as JournalLine;

const run = (s: GameStateStore, body: number) => {
  s.apply(organic("Log", body, 1));
  s.apply(organic("Sample", body, 2));
  s.apply(organic("Sample", body, 3));
};
const species = (s: GameStateStore, body: number) =>
  (s.bodies.get(`${SA}:${body}`)?.organicGenusLocks ?? []).map((l) => `${l.speciesLocalised} ${l.source ?? ""}`.trim());

describe("a death", () => {
  it("ends the runs begun before it: the next one of the species is timed from its own first sample", () => {
    const s = new GameStateStore();
    s.apply(organic("Log", 5, 1));
    s.apply({ timestamp: "2026-10-02T10:02:00Z", event: "Died" } as unknown as JournalLine);
    expect([...s.organicRunStartedAt]).toEqual([]);
    for (const [type, t] of [["Log", 4], ["Sample", 5], ["Sample", 6], ["Analyse", 7]] as const) s.apply(organic(type, 5, t));
    expect(s.samplingMinutesSamples).toEqual([3]);
  });
});

describe("a run's clock", () => {
  type Step = readonly [type: string, t: number, species?: string];
  const minutes = (steps: readonly (Step | "leave")[]) => {
    const s = new GameStateStore();
    for (const step of steps)
      s.apply(step === "leave" ? ({ timestamp: "2026-10-02T10:02:30Z", event: "SupercruiseEntry", StarSystem: "Test", SystemAddress: SA } as unknown as JournalLine) : organic(step[0], 5, step[1], step[2]));
    return s.samplingMinutesSamples;
  };
  const whole = (t: number): Step[] => [["Log", t], ["Sample", t + 1], ["Sample", t + 2], ["Analyse", t + 3]];

  it("starts anew when another plant was sampled in between, or the planet left", () => {
    expect(minutes([["Log", 1], ["Log", 2, "Osseus Fractus"], ...whole(5)])).toEqual([3]);
    expect(minutes([["Log", 1], ["Sample", 2], ["Log", 3, "Osseus Fractus"], ...whole(5)])).toEqual([3]);
    expect(minutes([["Log", 1], ["Sample", 2], "leave", ...whole(5)])).toEqual([3]);
  });

  it("goes on through a second Log of the same run", () => {
    expect(minutes([["Log", 1], ["Log", 2], ["Sample", 3], ["Log", 4], ["Sample", 5], ["Analyse", 6]])).toEqual([5]);
  });

  it("keeps a run with both samples in when the ship flies off before the analysis", () => {
    const s = new GameStateStore();
    run(s, 5);
    s.apply({ timestamp: "2026-10-02T10:03:30Z", event: "SupercruiseEntry", StarSystem: "Test", SystemAddress: SA } as unknown as JournalLine);
    s.apply(organic("Analyse", 7, 4));
    expect(species(s, 7)).toEqual([]);
    expect(s.samplingMinutesSamples).toEqual([3]);
  });

  it("stands still at the end of the run, and starts from the next one's first sample", () => {
    const s = new GameStateStore();
    run(s, 5);
    const key = speciesKeyFromOrganicJournal(organic("Log", 5, 1));
    const times = () => [s.organicRunStartedAtMs(`${SA}:5`, key), s.organicRunEndedAtMs(`${SA}:5`, key)].map((t) => (t == null ? null : new Date(t).toISOString().slice(11, 16)));
    expect(times()).toEqual(["10:01", null]);
    s.apply(organic("Analyse", 5, 4));
    expect(times()).toEqual(["10:01", "10:04"]);
    s.apply(organic("Log", 5, 9));
    expect(times()).toEqual(["10:09", null]);
  });
});

describe("what a sale paid, by system", () => {
  const sell = (bonuses: number[]) =>
    ({
      timestamp: "2026-10-02T12:00:00Z",
      event: "SellOrganicData",
      BioData: bonuses.map((Bonus) => ({
        Genus: "$Codex_Ent_Osseus_Genus_Name;",
        Genus_Localised: "Osseus",
        Species: "$Codex_Ent_Osseus_Spiralis_Name;",
        Species_Localised: "Osseus Spiralis",
        Value: 100,
        Bonus,
      })),
    }) as unknown as JournalLine;
  /** The species finished on a walked body, and then on one nobody had walked on, in another system. */
  const two = () => {
    const s = new GameStateStore();
    for (const sa of [SA, SA + 1])
      for (const [type, t] of [["Log", 1], ["Sample", 2], ["Sample", 3], ["Analyse", 4]] as const)
        s.apply({ ...organic(type, 5, t), SystemAddress: sa } as unknown as JournalLine);
    s.firstFootfallBodies.add(`${SA + 1}:5`);
    return s;
  };
  const paid = (s: GameStateStore) => [SA, SA + 1].map((sa) => s.soldOrganicBySystem.get(sa)?.credits ?? 0);

  it("goes to the body whose first footfall fits the bonus", () => {
    const s = two();
    s.apply(sell([400]));
    expect(paid(s)).toEqual([0, 500]);
    s.apply(sell([0]));
    expect(paid(s)).toEqual([100, 500]);
  });

  it("goes to the oldest when no body fits", () => {
    const s = two();
    s.apply(sell([400, 400]));
    expect(paid(s)).toEqual([500, 500]);
  });
});

describe("an Analyse that names another body", () => {
  it("completes the run where it was taken", () => {
    const s = new GameStateStore();
    run(s, 5);
    const fixed = s.ownBodyForAnalyse(organic("Analyse", 7, 4));
    expect(fixed.Body).toBe(5);
    s.apply(organic("Analyse", 7, 4));
    expect(species(s, 7)).toEqual([]);
    expect(s.bodies.get(`${SA}:5`)?.organicGenusLocks.some((l) => l.speciesLocalised === "Osseus Spiralis")).toBe(true);
    // The run is closed: the same Analyse again has nowhere to go and is left as written.
    expect(s.ownBodyForAnalyse(organic("Analyse", 7, 5)).Body).toBe(7);
  });

  it("is left alone when its own body has the run, or no run has both samples", () => {
    const s = new GameStateStore();
    run(s, 7);
    expect(s.ownBodyForAnalyse(organic("Analyse", 7, 4)).Body).toBe(7);
    const t = new GameStateStore();
    t.apply(organic("Log", 5, 1)); // logged and left
    expect(t.ownBodyForAnalyse(organic("Analyse", 7, 4)).Body).toBe(7);
  });

  it("is left alone when two runs of the species are waiting", () => {
    const s = new GameStateStore();
    run(s, 5);
    run(s, 6);
    expect(s.ownBodyForAnalyse(organic("Analyse", 7, 4)).Body).toBe(7);
  });
});
