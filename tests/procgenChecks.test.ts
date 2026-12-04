/**
 * Star predictions outside the Boxels screen and the procgen checks (owner 2026-12-01, docs/plan-01122026-procgen-
 * checks.md): the setting, one system checked with its own scan left out (the same comparison as the Boxels
 * self-check), the line written for a visited system (prediction, why, real star, bodies seen), the pass over his
 * journals in slices, a departure, and "None" stopping all of it.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import type { JournalLine } from "../src/shared/types.js";
import type { ArrivalStarScan } from "../src/shared/stellarClass.js";
import { boxelStarCheck, checkBoxelArrivalStars } from "../src/server/boxelStars.js";
import { setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";
import {
  bodiesSeen,
  checkVisits,
  createProcgenChecks,
  knownStarsIndex,
  predictNamedStar,
} from "../src/server/procgenChecks.js";
import { parseStarPredictionMode } from "../src/shared/starPredictions.js";
import { applyPersistedUserPrefs, persistUserPreferences, tryReadUserPrefs } from "../src/server/userPrefsFile.js";
import { predictionAgeUnknown, type ProcgenCheckRecord } from "../src/shared/procgenChecks.js";
import { checksLine } from "../src/client/options/StarPredictionsPanel.js";
import { setDeveloperPopulatedSystemsForTests } from "../src/server/developerPopulatedSystems.js";

const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "stellar-class-golden.json"), "utf8")) as {
  replaced: Record<"near" | "far", { systems: { address: string; n: number; real: ArrivalStarScan }[] }>;
  aged: { boxels: { kind: string; systems: { address: string; n: number; real: ArrivalStarScan }[] }[] };
};
const prefix = "Test Sector AA-A d1-";
const frameFrom = (systems: { address: string }[]) => {
  setBoxelSectorSource(null);
  setBoxelLookupSource(() => ({ systems: { 0: { id64: Number(systems[0]!.address) } } }) as unknown as BoxelLookupRecord);
};
afterEach(() => {
  setBoxelLookupSource(null);
});

describe("one system checked, its own scan left out", () => {
  it("agrees with the Boxels self-check, system by system", () => {
    // golden.replaced.near is in the Bubble since 2026-12-04 (nothing predicted there): the far one.
    for (const systems of [golden.replaced.far.systems, golden.aged.boxels.find((b) => b.kind === "disc")!.systems]) {
      frameFrom(systems);
      const scans = new Map(systems.map((s) => [s.n, s.real] as const));
      const self = boxelStarCheck(prefix, Math.max(...systems.map((s) => s.n)), null, scans)!;
      const each = checkBoxelArrivalStars(prefix, systems.map((s) => s.n), scans, new Map(), () => null);
      const wrong = [...each].filter(([, c]) => c.verdict === "wrong").map(([n]) => n);
      expect([...each.values()].filter((c) => c.verdict === "right").length).toBe(self.right);
      expect(wrong).toEqual(self.misses.map((m) => m.n));
      for (const c of each.values()) {
        expect(c.realFrom).toBe("scan");
        expect(c.evidence.scans).toBe(systems.length - 1);
      }
    }
  });

  it("counts a class by the letter he saw, and flags a star the system's dice did not make", () => {
    // Owner 2026-12-01: "count by the letter, keep the flag in the check file".
    const systems = golden.aged.boxels.find((b) => b.kind === "disc")!.systems;
    frameFrom(systems);
    const scans = new Map(systems.map((s) => [s.n, s.real] as const));
    const each = checkBoxelArrivalStars(prefix, systems.map((s) => s.n), scans, new Map(), () => null);
    const [n, c] = [...each].find(([, x]) => x.verdict === "right" && x.predicted && !x.predicted.stage && x.realAs === x.predicted.cls)!;
    expect(c.diceOff).toBeUndefined();
    // The same letter at another mass: not the dice's star ("other"), but the letter shown was right.
    const real = scans.get(n)!;
    const heavier = new Map(scans).set(n, { ...real, stellarMass: real.stellarMass + 0.5 });
    const off = checkBoxelArrivalStars(prefix, [n], heavier, new Map(), () => null).get(n)!;
    expect(off.realAs).toBe("other");
    expect(off.verdict).toBe("right");
    expect(off.diceOff).toBe(true);
    // The Boxels self-check counts it the same way.
    expect(boxelStarCheck(prefix, Math.max(...systems.map((s) => s.n)), null, heavier)!.misses.map((m) => m.n)).not.toContain(n);
    // Another letter is still wrong.
    const other = new Map(scans).set(n, { ...real, starType: real.starType === "K" ? "G" : "K", stellarMass: real.stellarMass + 0.5 });
    const wrong = checkBoxelArrivalStars(prefix, [n], other, new Map(), () => null).get(n)!;
    expect(wrong.verdict).toBe("wrong");
    expect(wrong.diceOff).toBeUndefined();
  });

  it("judges a star he did not scan by the class the jump named, and says when it cannot", () => {
    const systems = golden.replaced.far.systems;
    frameFrom(systems);
    const [first, ...rest] = systems;
    const scans = new Map(rest.map((s) => [s.n, s.real] as const));
    const byJump = checkBoxelArrivalStars(prefix, [first!.n], scans, new Map(), () => first!.real.starType).get(first!.n)!;
    expect(byJump.realFrom).toBe("jump");
    expect(byJump.verdict).toBe("right");
    const blind = checkBoxelArrivalStars(prefix, [first!.n], scans, new Map(), () => null).get(first!.n)!;
    expect(blind.predicted).not.toBeNull();
    expect(blind.verdict).toBe("unknown");
    // A number past the reach, and a boxel that cannot be placed.
    expect(checkBoxelArrivalStars(prefix, [99_999], scans, new Map(), () => null).get(99_999)!.none).toBe("far");
    setBoxelLookupSource(null);
    expect(checkBoxelArrivalStars(prefix, [first!.n], scans, new Map(), () => null).get(first!.n)!.verdict).toBe("none");
  });
});

const j = (o: Record<string, unknown>) => o as unknown as JournalLine;
const TS = "2026-12-01T10:00:00Z";
const visit = (store: GameStateStore, name: string, addr: number, starType: string | null, planets: string[] = []) => {
  store.apply(j({ timestamp: TS, event: "FSDJump", StarSystem: name, SystemAddress: addr, StarPos: [1, 2, 3] }));
  store.apply(j({ timestamp: TS, event: "FSSDiscoveryScan", SystemName: name, SystemAddress: addr, BodyCount: planets.length + 1, Progress: 1 }));
  if (starType)
    store.apply(
      j({
        timestamp: TS,
        event: "Scan",
        ScanType: "AutoScan",
        BodyName: name,
        BodyID: 0,
        StarSystem: name,
        SystemAddress: addr,
        StarType: starType,
        Subclass: 4,
        Luminosity: "Va",
        StellarMass: 0.7,
        Age_MY: 4000,
        SurfaceTemperature: 4500,
        Radius: 500_000_000,
        DistanceFromArrivalLS: 0,
      }),
    );
  planets.forEach((cls, i) =>
    store.apply(
      j({
        timestamp: TS,
        event: "Scan",
        ScanType: "Detailed",
        BodyName: `${name} ${i + 1}`,
        BodyID: i + 1,
        StarSystem: name,
        SystemAddress: addr,
        PlanetClass: cls,
        Landable: cls === "Icy body",
        TerraformState: cls === "High metal content body" ? "Terraformable" : "",
        DistanceFromArrivalLS: 100 * (i + 1),
      }),
    ),
  );
};

describe("the line written for a visited system", () => {
  it("holds the real star, the bodies seen, and why there is no prediction", () => {
    const store = new GameStateStore();
    visit(store, "Sol", 10477373803, "G", ["Earthlike body", "Icy body", "Sudarsky class I gas giant"]);
    visit(store, "Hypuae Aim XY-Z d1-5", 1234567, "K", ["Icy body", "High metal content body"]);
    const lines = checkVisits(
      store,
      [
        { name: "Sol", addr: 10477373803 },
        { name: "Hypuae Aim XY-Z d1-5", addr: 1234567 },
      ],
      { knownOf: () => new Map(), members: () => [], source: "journals", now: () => new Date(TS) },
    );
    const sol = lines.find((l) => l.system === "Sol")!;
    expect(sol).toMatchObject({ none: "name", verdict: "none", boxel: null, source: "journals", id64: "10477373803" });
    expect(sol.bodies).toMatchObject({ honk: 4, scanned: 4, stars: { G: 1 }, landable: 1 });
    expect(sol.bodies.planets).toEqual({ "Earthlike body": 1, "Icy body": 1, "Sudarsky class I gas giant": 1 });
    const d = lines.find((l) => l.system.startsWith("Hypuae"))!;
    expect(d).toMatchObject({ boxel: "Hypuae Aim XY-Z d1", n: 5, massCode: "d" });
    // The boxel cannot be placed here (no frame): no prediction, said so.
    expect(d.verdict).toBe("none");
    expect(d.real.scan).toMatchObject({ starType: "K", subclass: 4, luminosity: "Va", stellarMass: 0.7, ageMy: 4000 });
    expect(d.bodies).toMatchObject({ terraformable: 1, landable: 1 });
    // What its dice said it likely holds (planetOdds.ts), to set against what was seen; none for a non-procedural name.
    expect(d.bodyOdds).toMatchObject({ path: "A", richness: 6 });
    expect(d.bodyOdds!.bodies).toBeGreaterThan(5);
    expect(sol.bodyOdds).toBeUndefined();
    expect(bodiesSeen(store, 999).scanned).toBe(0);
  });

  it("leaves a system Frontier placed unjudged, with its real star and bodies kept", () => {
    const store = new GameStateStore();
    visit(store, "Hypuae Aim XY-Z d1-5", 1234567, "K", ["Icy body"]);
    setDeveloperPopulatedSystemsForTests([1234567]);
    try {
      const [line] = checkVisits(store, [{ name: "Hypuae Aim XY-Z d1-5", addr: 1234567 }], {
        knownOf: () => new Map(),
        members: () => [],
        source: "journals",
      });
      expect(line).toMatchObject({ none: "placed", verdict: "none", predicted: null, boxel: "Hypuae Aim XY-Z d1", n: 5, massCode: "d" });
      expect(line!.real.scan?.starType).toBe("K");
      expect(line!.bodies.planets).toEqual({ "Icy body": 1 });
    } finally {
      setDeveloperPopulatedSystemsForTests(null);
    }
  });

  it("tells a known star instead of predicting it", () => {
    const store = new GameStateStore();
    visit(store, "Hypuae Aim XY-Z d1-5", 1234567, "K");
    expect(predictNamedStar(store, "Hypuae Aim XY-Z d1-5", () => new Map()).known).toBe("K");
    expect(predictNamedStar(store, "Hypuae Aim XY-Z d1-6", () => new Map([[6, "N"]])).known).toBe("N");
    expect(predictNamedStar(store, "Sol", () => new Map()).none).toBe("name");
  });
});

describe("the main stars known from plotted routes", () => {
  it("are indexed by boxel and indexed again only when the lists grow", () => {
    const list = [{ name: "Hypuae Aim XY-Z d1-5", starClass: "K" }, { name: "Sol", starClass: "G" }, { name: "Hypuae Aim XY-Z d1-6", starClass: "" }];
    let reads = 0;
    const known = knownStarsIndex(
      () => {
        reads++;
        return list;
      },
      () => list.length,
    );
    expect([...known("Hypuae Aim XY-Z d1-")]).toEqual([[5, "K"]]);
    known("Other");
    expect(reads).toBe(1);
    list.push({ name: "Hypuae Aim XY-Z d1-7", starClass: "N" });
    expect(known("Hypuae Aim XY-Z d1-").get(7)).toBe("N");
    expect(reads).toBe(2);
  });
});

describe("the check file: the pass over his journals, departures, and None", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });
  const setup = (mode: "all" | "neutron" | "off", flown?: { boxels: string[] }) => {
    dir = mkdtempSync(path.join(tmpdir(), "edexo-procgen-"));
    const file = path.join(dir, "edexo-star-checks.jsonl");
    const store = new GameStateStore();
    for (let i = 0; i < 6; i++) visit(store, `Hypuae Aim XY-Z d1-${i}`, 1000 + i, i % 2 ? "M" : null);
    visit(store, "Sol", 10477373803, "G");
    const queue: (() => void)[] = [];
    const state = { mode: mode as "all" | "neutron" | "off" };
    const checks = createProcgenChecks({
      store: () => store,
      filePath: file,
      mode: () => state.mode,
      booted: () => true,
      knownOf: () => new Map(),
      ...(flown ? { flownBoxels: () => flown.boxels } : {}),
      setTimer: (fn) => {
        queue.push(fn);
        return queue.length;
      },
      clearTimer: () => {
        queue.length = 0;
      },
      now: () => new Date(TS),
    });
    const run = () => {
      while (queue.length) queue.shift()!();
    };
    const lines = () =>
      readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as ProcgenCheckRecord);
    return { file, store, checks, run, lines, state };
  };

  it("writes every visited system once, then a departure again, and counts them", () => {
    const { checks, run, lines } = setup("neutron");
    checks.kick();
    expect(checks.status().pass).toMatchObject({ state: "running", total: 7 });
    run();
    expect(checks.status()).toMatchObject({ systems: 7, pass: { state: "done", done: 7, total: 7 } });
    expect(new Set(lines().map((l) => l.system)).size).toBe(7);
    expect(lines().every((l) => l.source === "journals" && l.v === 3 && "bodyCheck" in l)).toBe(true);
    // Done: a second kick goes through nothing again.
    checks.kick();
    run();
    expect(lines().length).toBe(7);
    // Leaving a system: a newer line for it.
    checks.departed(1003);
    expect(lines().length).toBe(8);
    expect(lines().at(-1)).toMatchObject({ system: "Hypuae Aim XY-Z d1-3", source: "live" });
    expect(checks.status().systems).toBe(7);
  });

  it("checks a system left only in a boxel he flies (owner 2026-12-04: not a neutron route's stops)", () => {
    const flown = { boxels: [] as string[] };
    const { checks, lines, file } = setup("all", flown);
    // No saved boxel: leaving a boxel system writes nothing.
    checks.departed(1003);
    checks.departed(10477373803);
    expect(() => readFileSync(file)).toThrow();
    // Saved (any case): checked.
    flown.boxels = ["hypuae aim xy-z d1-"];
    checks.departed(1003);
    expect(lines().map((l) => l.system)).toEqual(["Hypuae Aim XY-Z d1-3"]);
    // Sol is no boxel system: never.
    checks.departed(10477373803);
    expect(lines().length).toBe(1);
  });

  it("goes through the journals' systems of the boxels he flies only", () => {
    const { checks, run, lines } = setup("all", { boxels: ["hypuae aim xy-z d1-"] });
    checks.kick();
    expect(checks.status().pass?.total).toBe(6);
    run();
    expect(lines().some((l) => l.system === "Sol")).toBe(false);
    expect(lines().length).toBe(6);
  });

  it("goes through only the systems not in the file yet", () => {
    const { file, checks, run, lines } = setup("all");
    const done = (id64: string, verdict: string) => JSON.stringify({ id64, verdict, bodyCheck: null });
    writeFileSync(file, `${done("1000", "none")}\n${done("1001", "right")}\n`);
    checks.kick();
    expect(checks.status().pass?.total).toBe(5);
    run();
    expect(lines().length).toBe(7);
    expect(checks.status()).toMatchObject({ systems: 7 });
  });

  it("checks a line from before the body check again, once (docs/plan-1.4.5.md §1)", () => {
    const { file, checks, run, lines } = setup("all");
    // 1000 written by 1.4.4 (no bodyCheck), 1001 already in format 3.
    writeFileSync(file, `${JSON.stringify({ id64: "1000", verdict: "none" })}\n${JSON.stringify({ id64: "1001", verdict: "right", bodyCheck: null })}\n`);
    checks.kick();
    expect(checks.status().pass?.total).toBe(6);
    run();
    const last = new Map(lines().map((l) => [l.id64, l]));
    expect("bodyCheck" in last.get("1000")!).toBe(true);
    expect(checks.status()).toMatchObject({ systems: 7, pass: { state: "done" } });
    // Done for good: the next start goes through nothing.
    const again = lines().length;
    checks.kick();
    run();
    expect(lines().length).toBe(again);
  });

  it("runs nothing while Star predictions is None, and stops a pass when it goes to None", () => {
    const { checks, run, state, file } = setup("off");
    checks.kick();
    run();
    checks.departed(1003);
    expect(checks.status()).toMatchObject({ systems: 0, pass: null, mode: "off" });
    expect(() => readFileSync(file)).toThrow();
    state.mode = "neutron";
    checks.kick();
    state.mode = "off";
    checks.kick();
    expect(checks.status().pass?.state).toBe("stopped");
    run();
    // Back on: it carries on where it stopped.
    state.mode = "all";
    checks.kick();
    run();
    expect(checks.status().pass?.state).toBe("done");
  });

  it("waits for the journal boot before its pass", () => {
    dir = mkdtempSync(path.join(tmpdir(), "edexo-procgen-"));
    const queue: (() => void)[] = [];
    let booted = false;
    const store = new GameStateStore();
    visit(store, "Sol", 10477373803, "G");
    const checks = createProcgenChecks({
      store: () => store,
      filePath: path.join(dir, "c.jsonl"),
      mode: () => "neutron",
      booted: () => booted,
      knownOf: () => new Map(),
      setTimer: (fn) => {
        queue.push(fn);
        return queue.length;
      },
      clearTimer: () => {},
    });
    checks.kick();
    expect(checks.status().pass).toBeNull();
    booted = true;
    while (queue.length) queue.shift()!();
    expect(checks.status()).toMatchObject({ systems: 1, pass: { state: "done" } });
  });
});

describe("the setting", () => {
  it("takes the three modes only, is kept in the settings file, and reads in Options", () => {
    expect(["all", "neutron", "off", "x", 1].map(parseStarPredictionMode)).toEqual(["all", "neutron", "off", null, null]);
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-prefs-"));
    try {
      const store = new GameStateStore();
      expect(store.starPredictions).toBe("neutron");
      store.setStarPredictions("all");
      const file = path.join(dir, "prefs.json");
      persistUserPreferences(store, file);
      const back = new GameStateStore();
      applyPersistedUserPrefs(back, tryReadUserPrefs(file)!);
      expect(back.starPredictions).toBe("all");
      applyPersistedUserPrefs(back, { starPredictions: "bogus" });
      expect(back.starPredictions).toBe("all");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(checksLine(null, "off")).toBe("Off: no system is checked.");
    expect(
      checksLine({ mode: "neutron", systems: 1200, judged: 800, right: 700, pass: { state: "running", done: 300, total: 1000 } }, "neutron"),
    ).toBe("1,200 systems checked · predicted right 88 % of 800 with a known star · going through your journals: 300 of 1,000");
    // The guesses at a star's age told apart (docs/plan-1.4.5.md §2).
    expect(
      checksLine({ mode: "all", systems: 1200, judged: 800, right: 700, ageUnknown: { judged: 100, right: 60 }, pass: null }, "all"),
    ).toBe("1,200 systems checked · predicted right 91 % of 700 where the age was known, 60 % of 100 where it was not");
  });
});

describe("an answer that did not know the age (docs/plan-1.4.5.md §2)", () => {
  it("is read off the line: no stage, no age from his scans, its dice or the boxel's kind, and often dead by then", () => {
    expect(predictionAgeUnknown(JSON.stringify({ predicted: { cls: "A", right: 0.94, alive: 0.36, aged: "height" } }))).toBe(true);
    expect(predictionAgeUnknown(JSON.stringify({ predicted: { cls: "A", right: 0.94, alive: 0.6 } }))).toBe(true);
    // A main-sequence class that is nearly always still itself is no guess.
    expect(predictionAgeUnknown(JSON.stringify({ predicted: { cls: "F", right: 0.96 } }))).toBe(false);
    expect(predictionAgeUnknown(JSON.stringify({ predicted: { cls: "M", right: 0.99, alive: 0.98 } }))).toBe(false);
    expect(predictionAgeUnknown(JSON.stringify({ predicted: { cls: "F", right: 0.99, aged: "base" } }))).toBe(false);
    expect(predictionAgeUnknown(JSON.stringify({ predicted: { cls: "F", right: 0.99, stage: "whiteDwarf", aged: "height" } }))).toBe(false);
    for (const aged of ["dice", "kind", "near", "place"]) expect(predictionAgeUnknown(JSON.stringify({ predicted: { cls: "K", aged } }))).toBe(false);
  });

  it("is counted apart in the status, from the file's last line of each system", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-procgen-"));
    try {
      const file = path.join(dir, "edexo-star-checks.jsonl");
      const line = (id64: string, verdict: string, predicted: object) => JSON.stringify({ id64, verdict, predicted, bodyCheck: null });
      writeFileSync(
        file,
        [
          line("1", "wrong", { cls: "A", aged: "height", alive: 0.4 }),
          line("2", "right", { cls: "A", aged: "height", alive: 0.5 }),
          line("3", "right", { cls: "F", aged: "base" }),
          line("4", "wrong", { cls: "K", stage: "neutron" }),
          // Seen again, now with its age known: the last line counts.
          line("1", "right", { cls: "A", aged: "base" }),
        ].join("\n") + "\n",
      );
      const checks = createProcgenChecks({ store: () => null, filePath: file, mode: () => "all", booted: () => false, knownOf: () => new Map() });
      expect(checks.status()).toMatchObject({ systems: 4, judged: 4, right: 3, ageUnknown: { judged: 1, right: 1 } });
      checks.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the check file kept small", () => {
  it("is written again with the last line of each system once repeats are half of it", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-procgen-"));
    try {
      const file = path.join(dir, "edexo-star-checks.jsonl");
      const lines: string[] = [];
      for (let i = 0; i < 2400; i++) lines.push(JSON.stringify({ id64: String(i % 500), verdict: i < 2000 ? "unknown" : "right", n: i }));
      writeFileSync(file, `${lines.join("\n")}\n`);
      const checks = createProcgenChecks({ store: () => null, filePath: file, mode: () => "neutron", booted: () => false, knownOf: () => new Map() });
      expect(checks.status()).toMatchObject({ systems: 500, judged: 400, right: 400 });
      const kept = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id64: string; n: number });
      expect(kept.length).toBe(500);
      // The last line of each system stays.
      expect(kept.find((r) => r.id64 === "7")!.n).toBe(2007);
      checks.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
