// @vitest-environment jsdom
/**
 * The HUD overlay logic (src/client/hud/, React since 1.2.17; public/hud/ before) against fake snapshots.
 *
 * src/client/hud/ holds the rendering of the overlay sections: React components with the markup the plain modules
 * built, so these tests carried over unchanged.
 * They are loaded into jsdom here (tests/helpers/loadHud.ts) and driven through `HUD.mount` / `HUD.render` with `noTimers`, so nothing
 * polls or opens sockets. These are the rules the owner asked for and the bugs he reported: the
 * unlikely tier hidden unless confirmed, scan progress after the species, the targeted body winning
 * over the current one, the tracker folding away from a surface, the star-class verdicts.
 */
import { describe, expect, it, beforeEach, vi } from "vitest";
import { loadHudModule } from "./helpers/loadHud.js";

type HudApi = {
  mount: (names: string[], opts?: { noTimers?: boolean }) => HTMLElement;
  render: (d: unknown) => void;
  starKind: (cls: string) => { kind: string; label: string };
  /*
    The rest of the HUD's surface, as the newer tests drive it. This type is hand-written —
    public/hud/ is plain browser JavaScript, so nothing generates it — and
    it had fallen behind what the file exports, which typechecks as an error while the tests
    themselves pass. Kept loose on purpose: it describes what the tests need, not the whole API.
  */
  readScale: () => number;
  readOpacity: () => number;
  readAlpha?: () => number;
  audioOn: () => boolean;
  /** A hook the page assigns, not a registrar: the HUD calls `HUD.onCue(kind)` if it is set. */
  onCue?: (kind: string) => unknown;
  /** Fed the overlay payload each frame; it decides whether a cue has just become due. */
  cueFromOverlay: (eo: unknown) => void;
  /** Free move's placing frame (electron/hudWindows.cjs sends `edexo:hud-move-mode`). */
  setMoveMode: (on: boolean) => void;
};

const loadHud = () => loadHudModule<HudApi>();

const body = (key: string, name: string, matches: unknown[], extra: Record<string, unknown> = {}) => ({
  state: { key, bodyName: name, biologicalSignals: 4, dssComplete: true, organicGenusLocks: [], ...extra },
  tabLabel: name,
  matches,
});
const match = (genus: string, species: string, cr: number, extra: Record<string, unknown> = {}) => ({
  entry: { genus, displayName: `${genus} ${species}` },
  priceCredits: cr,
  ...extra,
});

describe("HUD candidates", () => {
  let HUD: HudApi;
  beforeEach(async () => {
    window.localStorage.clear();
    HUD = await loadHud();
    HUD.mount(["candidates"], { noTimers: true });
  });

  it("hides the unlikely tier unless something confirmed the species on this body", () => {
    HUD.render({
      exoOverlayFocusBodyKey: "1:2",
      bodies: [
        body("1:2", "A 2", [
          match("Tussock", "propagito", 1_000_000),
          match("Osseus", "discus", 1_000_000, { unlikely: true }),
          match("Stratum", "tectonicas", 19_010_800, { unlikely: true, organicAnalysisComplete: true }),
        ]),
      ],
    });
    const rows = [...document.querySelectorAll(".hud-list li")].map((li) => li.textContent);
    expect(rows.some((t) => t?.includes("Osseus"))).toBe(false);
    expect(rows.some((t) => t?.includes("Stratum Tectonicas"))).toBe(true);
    expect(rows.some((t) => t?.includes("3/3"))).toBe(true);
  });

  it("shows the first nine rows and says how many more the app has (the window cannot scroll)", () => {
    const many = ["Aleoida", "Bacterium", "Cactoida", "Clypeus", "Concha", "Electricae", "Fonticulua", "Frutexa", "Fungoida", "Osseus", "Stratum", "Tubus"];
    HUD.render({
      exoOverlayFocusBodyKey: "1:2",
      bodies: [body("1:2", "A 2", many.map((g) => match(g, "x", 1_000_000)))],
    });
    const rows = [...document.querySelectorAll(".hud-list li")];
    expect(rows).toHaveLength(10);
    expect(rows.at(-1)?.textContent).toBe("+3 more — all of them in the app");
  });

  it("candidate settings: the active scan first, scanned ones first or hidden, at most N rows (owner, 2026-11-05)", () => {
    const snap = {
      exoOverlayFocusBodyKey: "1:2",
      bodies: [
        body("1:2", "A 2", [
          match("Aleoida", "arcus", 1),
          match("Stratum", "tectonicas", 1, { organicAnalysisComplete: true }),
          match("Tussock", "propagito", 1),
          match("Osseus", "discus", 1),
        ]),
      ],
      exoOrganicOverlay: { visible: true, trackingBodyKey: "1:2", speciesDisplay: "Tussock propagito", sampleCount: 1 },
    };
    const names = () => [...document.querySelectorAll(".hud-list li")].map((li) => (li.textContent ?? "").split(" ")[0]);
    // As the launcher changes them: a storage event re-renders the HUD (main.tsx).
    const set = (key: string, v: string) => {
      window.localStorage.setItem(key, v);
      window.dispatchEvent(new StorageEvent("storage", { key }));
    };
    HUD.render(snap);
    expect(names()).toEqual(["Tussock", "Aleoida", "Stratum", "Osseus"]); // on by default
    set("edexoHudCandScanned", "top");
    expect(names()).toEqual(["Tussock", "Stratum", "Aleoida", "Osseus"]);
    set("edexoHudCandActiveTop", "0");
    expect(names()).toEqual(["Stratum", "Aleoida", "Tussock", "Osseus"]);
    set("edexoHudCandScanned", "hidden");
    set("edexoHudCandMax", "2");
    const rows = [...document.querySelectorAll(".hud-list li")].map((li) => li.textContent);
    expect(rows).toEqual([expect.stringContaining("Aleoida"), expect.stringContaining("Tussock"), "+1 more — all of them in the app", "1 scanned, not listed"]);
  });

  it("capitalises the species and shows the live run's progress only for the active species", () => {
    HUD.render({
      exoOverlayFocusBodyKey: "1:2",
      bodies: [
        body("1:2", "A 2", [
          match("Tussock", "propagito", 1_000_000),
          match("Bacterium", "cerbrus", 1_689_800),
        ]),
      ],
      exoOrganicOverlay: {
        visible: true,
        trackingBodyKey: "1:2",
        speciesDisplay: "Tussock propagito",
        sampleCount: 2,
      },
    });
    const rows = [...document.querySelectorAll(".hud-list li")].map((li) => li.textContent ?? "");
    expect(rows.find((t) => t.includes("Tussock"))).toContain("Tussock Propagito2/3");
    expect(rows.find((t) => t.includes("Bacterium"))).not.toContain("/3");
  });

  it("marks a new codex entry CX and a first one for the region FCX, as the app's body tabs do", () => {
    HUD.render({
      exoOverlayFocusBodyKey: "1:2",
      bodies: [
        body("1:2", "A 2", [
          match("Tussock", "propagito", 1_000_000, { codexNew: true }),
          match("Bacterium", "cerbrus", 1_689_800, { codexNew: true, codexFirst: true }),
          match("Stratum", "tectonicas", 19_010_800),
        ]),
      ],
    });
    const mark = (genus: string) =>
      [...document.querySelectorAll(".hud-list li")].find((li) => li.textContent?.includes(genus))?.querySelector(".cxnew");
    expect(mark("Tussock")?.textContent).toBe("CX");
    expect(mark("Tussock")?.className).toBe("cxnew");
    expect(mark("Bacterium")?.textContent).toBe("FCX");
    expect(mark("Bacterium")?.className).toBe("cxnew cxnew--first");
    expect(mark("Stratum")).toBeNull();
  });

  /** The server sends them in the app's order (wsChannels.ts slimBodyForHud). */
  it("lists rows as they are delivered", () => {
    HUD.render({
      exoOverlayFocusBodyKey: "1:2",
      bodies: [
        {
          ...body("1:2", "A 2", [
            match("Osseus", "discus", 1),
            match("Aleoida", "arcus", 1),
          ]),
        },
      ],
    });
    const rows = [...document.querySelectorAll(".hud-list li")].map((li) => li.textContent ?? "");
    expect(rows[0]).toContain("Osseus");
    expect(rows[1]).toContain("Aleoida");
  });

  /** Seen live 2026-10-01: the HUD printed 12,934,900 CR beside the app's 64.7 M ×5 for the same row. */
  it("prices a row as the app does: ×5 unwalked, ×1 walked, the list price tagged while unknown", () => {
    const priceOf = (footfall: string | undefined, more = {}) => {
      HUD.render({
        exoOverlayFocusBodyKey: "1:2",
        bodies: [{ ...body("1:2", "A 2", [match("Stratum", "tectonicas", 1_000_000)]), footfall, ...more }],
      });
      return document.querySelector(".hud-list li .cr")?.textContent;
    };
    expect(priceOf("unwalked")).toBe("5,000,000 CR ×5");
    expect(priceOf("walked")).toBe("1,000,000 CR ×1");
    expect(priceOf("unknown")).toBe("1,000,000 CR ×1 ?");
    expect(priceOf(undefined)).toBe("1,000,000 CR ×1 ?");
    // His ×5 tick in the filter window is out (server/wsChannels.ts slimBodyForHud).
    expect(priceOf("unwalked", { listPrices: true })).toBe("1,000,000 CR ×1");
  });

  it("prefers the targeted body from Status.json and tags it", () => {
    HUD.render({
      exoOverlayFocusBodyKey: "1:2",
      statusDestination: { systemAddress: 1, bodyId: 3, name: "Sys C 3" },
      bodies: [
        body("1:2", "A 2", [match("Tussock", "propagito", 1)]),
        body("1:3", "C 3", [match("Fonticulua", "campestris", 5)]),
      ],
    });
    expect(document.querySelector('[data-f="body"]')?.textContent).toBe("C 3");
    expect(document.querySelector('[data-f="body"]')?.className).toContain("tgt");
    expect(document.querySelector('[data-f="bodyK"]')?.textContent).toBe("Target body");
    expect(document.querySelector(".hud-list")?.textContent).toContain("Fonticulua");
  });

  it("goes back to the picked body once a key or a tab was used after the target", () => {
    HUD.render({
      exoOverlayFocusBodyKey: "1:2",
      targetLeads: false,
      statusDestination: { systemAddress: 1, bodyId: 3, name: "Sys C 3" },
      bodies: [body("1:2", "A 2", [match("Tussock", "propagito", 1)]), body("1:3", "C 3", [match("Fonticulua", "campestris", 5)])],
    });
    expect(document.querySelector('[data-f="body"]')?.textContent).toBe("A 2");
    expect(document.querySelector(".hud-list")?.textContent).toContain("Tussock");
  });

  it("shows each chance in its colour, and what the filter leaves out", () => {
    const row = (g: string, s: string, p: number) => ({ ...match(g, s, 1_000_000), presenceProbabilityPercent: p });
    HUD.render({
      exoOverlayFocusBodyKey: "1:2",
      bodies: [
        {
          ...body("1:2", "A 2", [row("Stratum", "tectonicas", 80), row("Tussock", "propagito", 30), row("Osseus", "spiralis", 12), row("Bacterium", "vesicula", 5)]),
          filtered: { count: 1, leader: "Bacterium Aurasus 95 %" },
        },
      ],
    });
    expect([...document.querySelectorAll(".hud-list .ch")].map((e) => [e.textContent, e.className])).toEqual([
      ["80%", "ch ch--good"],
      ["30%", "ch ch--fair"],
      ["12%", "ch ch--low"],
      ["5%", "ch ch--poor"],
    ]);
    expect(document.querySelector(".hud-list")?.textContent).toContain("1 outside your filter, most likely Bacterium Aurasus 95 %");
  });

  it("says when nothing here matches the filter", () => {
    HUD.render({
      exoOverlayFocusBodyKey: "1:2",
      bodies: [{ ...body("1:2", "A 2", []), filtered: { count: 1, noMatch: true, leader: "Bacterium Aurasus 95 %" } }],
    });
    expect(document.body.textContent).toContain("Nothing here matches your filter");
    expect(document.body.textContent).toContain("most likely Bacterium Aurasus 95 %");
  });

  it("orders by value when asked", () => {
    window.localStorage.setItem("edexoHudCandOrder", "value");
    HUD.render({
      exoOverlayFocusBodyKey: "1:2",
      bodies: [
        body("1:2", "A 2", [match("Stratum", "tectonicas", 100), match("Tussock", "propagito", 5_000_000)]),
      ],
    });
    const first = document.querySelector(".hud-list li")?.textContent ?? "";
    expect(first).toContain("Tussock");
  });
});

describe("HUD tracker", () => {
  let HUD: HudApi;
  beforeEach(async () => {
    window.localStorage.clear();
    HUD = await loadHud();
    HUD.mount(["distance"], { noTimers: true });
  });

  it("folds away from a surface and unfolds on one", () => {
    HUD.render({ exoOrganicOverlay: null, exoMinimap: null });
    expect(document.querySelector(".trk")?.className).toContain("trk--away");
    expect(document.querySelector(".trk__away")?.className).toContain("trk__away--on");
    HUD.render({
      exoOrganicOverlay: null,
      exoMinimap: { headingDeg: 10, radiusM: 500, minSampleDistanceM: 0, marks: [] },
    });
    expect(document.querySelector(".trk")?.className).not.toContain("trk--away");
    expect(document.querySelector('[data-f="status"]')?.textContent).toBe("On foot");
  });

  it("folds in supercruise with a run in progress (no radar there), the head still naming the run", () => {
    const run = { visible: true, phase: "tracking", sampleCount: 1, nearestSampleMeetsMin: true, minSampleDistanceM: 500, speciesDisplay: "Bacterium Alcyoneum" };
    HUD.render({ exoOrganicOverlay: run, exoMinimap: null });
    expect(document.querySelector(".trk")?.className).toContain("trk--away");
    expect(document.querySelector('[data-f="status"]')?.textContent).toMatch(/1\s*\/\s*3/);
    HUD.render({ exoOrganicOverlay: run, exoMinimap: { headingDeg: 0, radiusM: 500, minSampleDistanceM: 500, marks: [] } });
    expect(document.querySelector(".trk")?.className).not.toContain("trk--away");
  });

  /** Owner, 2026-10-02: the Log names the species, so the payout shows from the first scan. */
  it("shows the payout estimate from the first scan, with the walk guidance still under it", () => {
    const run = (sampleCount: number, footfallMult: 1 | 5 = 1) => {
      HUD.render({
        exoMinimap: { headingDeg: 0, radiusM: 500, minSampleDistanceM: 200, marks: [] },
        exoOrganicOverlay: {
          visible: true,
          phase: "tracking",
          sampleCount,
          nearestSampleMeetsMin: true,
          minSampleDistanceM: 200,
          speciesDisplay: "Tussock propagito",
          payEstimate: footfallMult === 5 ? 5_000_000 : 1_000_000,
          footfallMult,
        },
      });
      return document.querySelector('[data-f="pay"]')?.textContent ?? "";
    };
    expect(run(0)).toBe("—");
    expect(run(1)).toMatch(/1,000,000/);
    expect(document.querySelector(".trk")?.textContent).toContain("from first sample before second");
    // The 5× is the first footfall's only, never a new codex entry's (owner 2026-11-06, a commander's 5,000,000 "new
    // codex 5×" where the app said 1.00 M, the footfall another commander's).
    expect(run(2)).toMatch(/1,000,000/);
    expect(run(2)).not.toContain("5×");
    expect(run(2, 5)).toMatch(/5,000,000/);
    expect(run(2, 5)).toContain("first footfall 5×");
  });

  it("completes at the list price where the footfall was another commander's", () => {
    HUD.render({
      exoMinimap: { headingDeg: 0, radiusM: 500, minSampleDistanceM: 500, marks: [] },
      exoOrganicOverlay: {
        visible: true,
        phase: "celebrate",
        sampleCount: 3,
        minSampleDistanceM: 500,
        speciesDisplay: "Bacterium Acies",
        payEstimate: 1_000_000,
        finalCredits: 1_000_000,
        footfallMult: 1,
      },
    });
    const pay = document.querySelector('[data-f="pay"]')?.textContent ?? "";
    expect(pay).toMatch(/1,000,000/);
    expect(pay).not.toContain("codex");
  });

  it("stops the radar's sweep while the tracker is folded (nothing of it shows)", async () => {
    // Off a surface: a run's overlay, no radar marks -> folded.
    HUD.render({ exoOrganicOverlay: { visible: true, phase: "tracking", sampleCount: 1, minSampleDistanceM: 500, speciesDisplay: "Bacterium Acies" } });
    const trk = document.querySelector('[data-f="trk"]');
    expect(trk?.classList.contains("trk--away")).toBe(true);
    expect(trk?.querySelector("svg.trk__radar")).not.toBeNull();
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("public/hud.css", "utf8")).toMatch(/\.trk--away \.minimap-sweep \{\s*animation-play-state: paused;/);
  });

  it("lets nothing but the radar's sweep move without end in the cockpit's copy, where each step is a new picture for the game", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("public/hud.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).toMatch(/html\.cockpit \.panel__body::after \{\s*content: none;/);
    // Whatever runs without end elsewhere stands still there or goes in steps. The jump's own spinner is over in seconds.
    const endless = [...css.matchAll(/([^{}]+)\{[^{}]*animation:[^;]*infinite[^;]*;/g)].flatMap((m) => m[1]!.trim().split(/,\s*/));
    expect(endless.length).toBeGreaterThan(6);
    const told = [...css.matchAll(/html\.cockpit ([^{}]+)\{\s*(?:content: none|animation-timing-function: steps\(\d+\));/g)].map((m) => m[1]!).join(" ");
    const last = (s: string) => s.split(" ").pop()!.replace(/^\.shell\.shell--ok/, ".shell--ok");
    // The sweep is the game's to turn (cockpitSweep.ts); with an older DLL the page's own goes on, once for each picture.
    expect(endless.map(last).filter((s) => s !== ".fss-jump__tri" && !told.includes(s))).toEqual([".minimap-sweep"]);
  });

  it("turns the radar's sweep thirty times a second in a window, and as often as it is painted in the cockpit's page", async () => {
    const { readFileSync } = await import("node:fs");
    const { SWEEP_TURN_S } = await import("../src/client/hud/radar");
    const css = readFileSync("public/hud.css", "utf8");
    const [, turn, steps] = /\n\.minimap-sweep \{[^}]*animation: hudRadarSweep (\d+)s steps\((\d+)\) infinite;/.exec(css)!;
    expect([Number(turn), Number(steps) / Number(turn)]).toEqual([SWEEP_TURN_S, 30]);
    expect(css).toMatch(/html\.cockpit \.minimap-sweep \{\s*animation-timing-function: linear;/);
    expect(css).toMatch(/html\.cockpit--sweep \.minimap-sweep \{\s*display: none;/);
  });

  it("finds the way from the cockpit's page back to the radar, on a panel turned in depth too", async () => {
    const { pageToRadar } = await import("../src/client/hud/cockpitSweep");
    /** Where a point of the radar is seen: `depth` is how much farther away its right side is, `slant` how much it runs down. */
    const seen = (x: number, y: number, depth: number, slant: number): [number, number] => {
      const w = 1 + depth * x;
      return [(0.3 + 0.2 * x) / w, (0.4 + 0.2 * y + slant * x) / w];
    };
    for (const [depth, slant] of [[0, 0], [0.3, 0], [-0.2, 0.1]] as const) {
      const at = (x: number, y: number) => seen(x, y, depth, slant);
      const to = pageToRadar(at(0, 0), at(1, 0), at(-1, 0), at(0, 1), at(0, -1))!;
      for (const [x, y] of [[0, 0], [0.6, -0.8], [-0.5, 0.25]] as const) {
        const [px, py] = at(x, y);
        const [u, v, w] = [0, 3, 6].map((r) => to[r]! * px + to[r + 1]! * py + to[r + 2]!) as [number, number, number];
        expect(u / w).toBeCloseTo(x, 4);
        expect(v / w).toBeCloseTo(y, 4);
      }
    }
    expect(pageToRadar([0, 0], [0, 0], [0, 0], [0, 0], [0, 0])).toBeNull();
  });

  it("counts the completion banner down from its end time (the frame no longer changes every second)", () => {
    const show = (celebrationUntilMs: number | null) => {
      HUD.render({
        exoMinimap: { headingDeg: 0, radiusM: 500, minSampleDistanceM: 500, marks: [] },
        exoOrganicOverlay: {
          visible: true,
          phase: "celebrate",
          sampleCount: 3,
          minSampleDistanceM: 500,
          speciesDisplay: "Bacterium Acies",
          payEstimate: 1_000_000,
          finalCredits: 1_000_000,
          footfallMult: 1,
          celebrationUntilMs,
        },
      });
      return document.body.textContent ?? "";
    };
    expect(show(Date.now() + 41_500)).toContain("hiding in 42s");
    // A clock a little off never shows more than the banner's minute, or less than nothing.
    expect(show(Date.now() + 600_000)).toContain("hiding in 60s");
    expect(show(Date.now() - 5_000)).toContain("hiding in 0s");
    expect(show(null)).toContain("hiding in 0s");
  });

  it("keeps the run's time on the finished card, standing still", () => {
    const runTime = (phase: string, runEndedIso: string | null) => {
      HUD.render({
        exoMinimap: { headingDeg: 0, radiusM: 500, minSampleDistanceM: 500, marks: [] },
        exoOrganicOverlay: {
          visible: true,
          phase,
          sampleCount: 3,
          minSampleDistanceM: 500,
          speciesDisplay: "Bacterium Acies",
          footfallMult: 1,
          celebrationUntilMs: Date.now() + 30_000,
          runStartedIso: new Date(Date.now() - 600_000).toISOString(),
          runEndedIso,
        },
      });
      return [...document.querySelectorAll(".row")].find((r) => r.textContent?.includes("Run time"))?.textContent;
    };
    expect(runTime("tracking", null)).toContain("10:0");
    expect(runTime("celebrate", new Date(Date.now() - 300_000).toISOString())).toContain("5:00");
  });

  it("draws the walk-this-way arc only when the second sample would be too close", () => {
    const mm = {
      headingDeg: 0,
      radiusM: 500,
      minSampleDistanceM: 200,
      marks: [{ kind: "sample", active: true, eastM: 30, northM: 0, distanceM: 30, label: "Tussock" }],
    };
    HUD.render({
      exoMinimap: mm,
      exoOrganicOverlay: {
        visible: true,
        phase: "tracking",
        sampleCount: 1,
        nearestSampleMeetsMin: false,
        minSampleDistanceM: 200,
        distToFirstM: 30,
        speciesDisplay: "Tussock propagito",
      },
    });
    expect(document.querySelector(".minimap-hint")).not.toBeNull();
    expect(document.querySelector('[data-f="status"]')?.textContent).toBe("Too close");
    HUD.render({
      exoMinimap: mm,
      exoOrganicOverlay: {
        visible: true,
        phase: "tracking",
        sampleCount: 1,
        nearestSampleMeetsMin: true,
        minSampleDistanceM: 200,
        distToFirstM: 250,
        speciesDisplay: "Tussock propagito",
      },
    });
    expect(document.querySelector(".minimap-hint")).toBeNull();
  });

  /**
   * The OK / LOW pill, on the row for the scan you are about to take.
   *
   * It used to sit against the second scan and against a "Spacing" row that reported the gap between
   * the first two after both were taken — by which point there was nothing left to decide. Hunting
   * for the third plant is the same problem as hunting for the second and had no pill at all, which
   * is what the commander reported.
   */
  describe("the distance pill", () => {
    const pill = (n: string) => (document.querySelector('[data-f="' + n + '"]')?.textContent ?? "").trim();
    const eo = (sampleCount: number, ok: boolean | null) => ({
      exoMinimap: {
        headingDeg: 0,
        radiusM: 500,
        minSampleDistanceM: 200,
        marks: [{ kind: "sample", active: true, eastM: 30, northM: 0, distanceM: 30, label: "Tussock" }],
      },
      exoOrganicOverlay: {
        visible: true,
        phase: "tracking",
        sampleCount,
        nearestSampleMeetsMin: ok,
        minSampleDistanceM: 200,
        distToFirstM: 250,
        distToSecondM: 250,
        speciesDisplay: "Tussock propagito",
      },
    });

    it("sits on scan 2 while there is one plant down", () => {
      HUD.render(eo(1, false));
      expect(pill("pill2")).toBe("LOW");
      expect(pill("pill3")).toBe("");
    });

    it("moves to scan 3 once there are two", () => {
      HUD.render(eo(2, true));
      expect(pill("pill2")).toBe("");
      expect(pill("pill3")).toBe("OK");
    });

    it("goes quiet when the run is done", () => {
      HUD.render(eo(3, true));
      expect(pill("pill2")).toBe("");
      expect(pill("pill3")).toBe("");
    });

    it("has no Spacing row left to put one on", () => {
      HUD.render(eo(2, true));
      expect(document.querySelector('[data-f="span12"]')).toBeNull();
      expect(document.querySelector('[data-f="pillSpan"]')).toBeNull();
    });

    it("warns on the radar while hunting for the third, not only the second", () => {
      HUD.render(eo(2, false));
      expect(document.querySelector(".minimap-hint")).not.toBeNull();
      expect(document.querySelector('[data-f="status"]')?.textContent).toBe("Too close");
    });
  });

  it("keeps the radar's static layer across renders (the sweep must not restart)", () => {
    const mm = { headingDeg: 0, radiusM: 500, minSampleDistanceM: 0, marks: [] };
    HUD.render({ exoMinimap: mm, exoOrganicOverlay: null });
    const sweep = document.querySelector(".minimap-sweep");
    HUD.render({ exoMinimap: { ...mm, headingDeg: 90 }, exoOrganicOverlay: null });
    expect(document.querySelector(".minimap-sweep")).toBe(sweep);
  });
});

describe("HUD size and opacity", () => {
  it("scales the root font and the panel alpha from the launcher's keys", async () => {
    localStorage.setItem("edexoHudScale", "1.5");
    localStorage.setItem("edexoHudOpacity", "0.6");
    const HUD = await loadHud();
    HUD.mount(["jump"], { noTimers: true });
    expect(document.documentElement.style.fontSize).toBe("150%");
    // the slider fades the box's own layers (frame + fill) through one variable; the text above stays solid
    expect(document.documentElement.style.getPropertyValue("--hud-bg-opacity")).toBe("0.6");
    expect(document.documentElement.style.getPropertyValue("--hud-bg")).toContain("0.55)"); // 92 % of 0.6
    expect(document.documentElement.style.getPropertyValue("--hud-bg-2")).toContain("0.21)");
    localStorage.setItem("edexoHudScale", "9");
    expect(HUD.readScale()).toBe(2);
    localStorage.removeItem("edexoHudScale");
    localStorage.removeItem("edexoHudOpacity");
    expect(HUD.readScale()).toBe(1);
    expect(HUD.readOpacity()).toBe(0.45);
    localStorage.setItem("edexoHudOpacity", "0");
    expect(HUD.readOpacity()).toBe(0); // no background at all
  });

  it("puts the launcher's shadow behind the Elite Style, none until it is set", async () => {
    const shadow = () => document.documentElement.style.getPropertyValue("--hud-shadow");
    (await loadHud()).mount(["jump"], { noTimers: true });
    expect(shadow()).toBe("0");
    localStorage.setItem("edexoHudShadow", "0.35");
    (await loadHud()).mount(["jump"], { noTimers: true });
    expect(shadow()).toBe("0.35");
    // the cockpit's copy and a phone have none of their own (the DLL draws the cockpit's)
    for (const page of ["?cockpit=1", "?phone=1"]) {
      window.history.replaceState(null, "", page);
      (await loadHud()).mount(["jump"], { noTimers: true });
      expect(shadow()).toBe("0");
    }
    window.history.replaceState(null, "", "?");
    localStorage.removeItem("edexoHudShadow");
  });
});

describe("HUD audio cues", () => {
  it("fires once on the ring clearing and once on the third sample, and stays silent when off", async () => {
    const HUD = await loadHud();
    const cues: string[] = [];
    HUD.onCue = (k: string) => cues.push(k);
    const eo = (sampleCount: number, meets: boolean | null) => ({
      visible: true,
      speciesDisplay: "Tubus compagibus",
      sampleCount,
      nearestSampleMeetsMin: meets,
    });
    HUD.cueFromOverlay(eo(1, false));
    HUD.cueFromOverlay(eo(1, false));
    expect(cues).toEqual([]);
    HUD.cueFromOverlay(eo(1, true));
    HUD.cueFromOverlay(eo(1, true));
    expect(cues).toEqual(["clear"]);
    HUD.cueFromOverlay(eo(2, false)); // second sample taken: back inside the ring
    HUD.cueFromOverlay(eo(2, true));
    expect(cues).toEqual(["clear", "clear"]);
    HUD.cueFromOverlay(eo(3, null));
    HUD.cueFromOverlay(eo(3, null));
    expect(cues).toEqual(["clear", "clear", "third"]);
    // a new species starts a new run: no cue for its first frame
    HUD.cueFromOverlay({ ...eo(1, true), speciesDisplay: "Stratum tectonicas" });
    expect(cues).toHaveLength(3);
    expect(HUD.audioOn()).toBe(false);
    localStorage.setItem("edexoHudAudio", "1");
    expect(HUD.audioOn()).toBe(true);
    localStorage.removeItem("edexoHudAudio");
  });
});

describe("HUD next jump", () => {
  it("classifies star classes the way the owner asked", async () => {
    const HUD = await loadHud();
    expect(HUD.starKind("G").kind).toBe("scoop");
    expect(HUD.starKind("M").kind).toBe("scoop");
    expect(HUD.starKind("DA").kind).toBe("noscoop");
    expect(HUD.starKind("TTS").kind).toBe("noscoop");
    expect(HUD.starKind("N").kind).toBe("neutron");
    expect(HUD.starKind("H").kind).toBe("hole");
    expect(HUD.starKind("").kind).toBe("unknown");
  });

  it("renders the target and flips to arrived", async () => {
    const HUD = await loadHud();
    HUD.mount(["jump"], { noTimers: true });
    HUD.render({ jumpTarget: { starSystem: "Traikaae GL-S c6-0", starClass: "G", arrived: false } });
    expect(document.querySelector('[data-f="sys"]')?.textContent).toBe("Traikaae GL-S c6-0");
    expect(document.querySelector(".jump")?.className).toContain("jump--scoop");
    expect(document.querySelector('[data-f="status"]')?.textContent).toBe("Jumping");
    HUD.render({ jumpTarget: { starSystem: "Traikaae GL-S c6-0", starClass: "H", arrived: true } });
    expect(document.querySelector(".jump")?.className).toContain("jump--hole");
    expect(document.querySelector('[data-f="status"]')?.textContent).toBe("Arrived");
  });

  it("says when the plotted route's destination is reached, not between the stops of a neutron route", async () => {
    const HUD = await loadHud();
    HUD.mount(["jump"], { noTimers: true });
    const there = () => !document.querySelector<HTMLElement>('[data-f="there"]')!.hidden;
    const at = { starSystem: "Eol Prou AB-C d1-7", systemAddress: 7, starClass: "G", at: "", arrived: true, source: "jump", likelyFirstFootfall: null };
    HUD.render({ jumpTarget: null });
    expect(there()).toBe(false);
    HUD.render({ jumpTarget: at });
    expect(there()).toBe(false);
    HUD.render({ jumpTarget: { ...at, destination: true } });
    expect(there()).toBe(true);
    expect(document.querySelector('[data-f="there"]')?.textContent).toBe("Arrived at destination");
    expect(document.querySelector('[data-f="sys"]')?.textContent).toBe("Eol Prou AB-C d1-7");
    // A stop on the way: each is plotted on its own.
    const neutron = { carrier: false, destination: "Far", next: "Eol Prou AB-C d1-9", nextJumps: 1 };
    HUD.render({ jumpTarget: { ...at, destination: true }, neutronLive: { ...neutron, done: false } });
    expect(there()).toBe(false);
    HUD.render({ jumpTarget: { ...at, destination: true }, neutronLive: { ...neutron, done: true } });
    expect(there()).toBe(true);
    // In a boxel run too, where the next system is on the clipboard the moment the ship arrives.
    HUD.render({ jumpTarget: { ...at, destination: true }, neutronLive: null, boxelCopied: { name: "Eol Prou AB-C d1-8", at: "", run: true } });
    expect(there()).toBe(true);
    expect(document.querySelector('[data-f="copied"]')?.textContent).toBe("Copied Eol Prou AB-C d1-8 · boxel run");
    // The next system targeted: gone.
    HUD.render({ jumpTarget: { ...at, starSystem: "Next", arrived: false, source: "target" } });
    expect(there()).toBe(false);
  });

  it("says which boxel system is on the clipboard, and when a boxel run is on (2026-10-06)", async () => {
    const HUD = await loadHud();
    HUD.mount(["jump"], { noTimers: true });
    const line = () => document.querySelector<HTMLElement>('[data-f="copied"]')!;
    HUD.render({ jumpTarget: null });
    expect(line().hidden).toBe(true);
    HUD.render({ jumpTarget: null, boxelCopied: { name: "Eol Prou AB-C d1-7", at: "", run: true } });
    expect(line().hidden).toBe(false);
    expect(line().textContent).toBe("Copied Eol Prou AB-C d1-7 · boxel run");
    HUD.render({ jumpTarget: null, boxelCopied: { name: "Eol Prou AB-C d1-8", at: "", run: false } });
    expect(line().textContent).toBe("Copied Eol Prou AB-C d1-8");
  });

  it("draws the route strip with the refuel pump on the nearest scoop", async () => {
    const HUD = await loadHud();
    HUD.mount(["jump"], { noTimers: true });
    const ahead = [
      { starSystem: "A", starClass: "K", scoopable: true, refuel: "none" },
      { starSystem: "B", starClass: "M", scoopable: true, refuel: "yellow" },
      { starSystem: "C", starClass: "F", scoopable: true, refuel: "none" },
      { starSystem: "D", starClass: "T", scoopable: false, refuel: "none" },
      { starSystem: "E", starClass: "N", scoopable: false, refuel: "none" },
    ];
    HUD.render({
      jumpTarget: { starSystem: "A", starClass: "K", arrived: false, source: "route" },
      liveShipFuelRange: { navRoute: { ahead, refuelInHops: 2, refuelLevel: "yellow" } },
    });
    const hops = [...document.querySelectorAll(".hop")];
    expect(hops.map((h) => h.textContent)).toEqual(["K", "M", "F", "T", "N"]);
    expect(hops[3]?.className).toContain("hop--noscoop");
    expect(hops[4]?.className).toContain("hop--neutron");
    expect(document.querySelectorAll(".hop__fuel--yellow")).toHaveLength(1);
    expect(hops[1]?.querySelector(".hop__fuel")).not.toBeNull();

    HUD.render({
      jumpTarget: null,
      liveShipFuelRange: { navRoute: { ahead: [], refuelInHops: null, refuelLevel: "none" } },
    });
    expect((document.querySelector('[data-f="route"]') as HTMLElement).hidden).toBe(true);
  });

  it("puts a red pump that is not on a hop ahead first: here, or none in reach", async () => {
    // Owner, 2026-10-12: at the end of the line it did not show where to refuel.
    const HUD = await loadHud();
    HUD.mount(["jump"], { noTimers: true });
    const ahead = [
      { starSystem: "B", starClass: "T", scoopable: false, refuel: "none" },
      { starSystem: "C", starClass: "T", scoopable: false, refuel: "none" },
    ];
    const strip = () => document.querySelector('[data-f="route"]') as HTMLElement;
    HUD.render({
      jumpTarget: { starSystem: "B", starClass: "T", arrived: false, source: "route" },
      liveShipFuelRange: { navRoute: { ahead, refuelInHops: 0, refuelLevel: "red" } },
    });
    let first = strip().firstElementChild as HTMLElement;
    expect(first.className).toContain("hop--here");
    expect(first.textContent).toBe("here");
    expect(first.querySelector(".hop__fuel--red")).not.toBeNull();
    expect(strip().querySelectorAll(".hop__fuel")).toHaveLength(1);
    HUD.render({
      jumpTarget: { starSystem: "B", starClass: "T", arrived: false, source: "route" },
      liveShipFuelRange: { navRoute: { ahead, refuelInHops: null, refuelLevel: "red" } },
    });
    first = strip().firstElementChild as HTMLElement;
    expect(first.className).toContain("hop--dry");
    expect(first.textContent).toBe("!");
    expect(strip().lastElementChild?.textContent).toBe("T");
  });

  it("colours each arrow by what EDSM knows: orange visited, blue unvisited, grey no answer", async () => {
    // Owner, 2026-09-24: grey while EDSM has not answered, and when it could not be reached.
    const HUD = await loadHud();
    HUD.mount(["jump"], { noTimers: true });
    const hop = (s: string, ff: boolean | null, note: string | null = null) => ({
      starSystem: s,
      starClass: "K",
      scoopable: true,
      refuel: "none",
      likelyFirstFootfall: ff,
      firstFootfallNote: note,
    });
    HUD.render({
      jumpTarget: { starSystem: "A", starClass: "K", arrived: false, source: "route" },
      liveShipFuelRange: {
        navRoute: {
          ahead: [
            hop("A", false),
            hop("B", false),
            hop("C", true),
            hop("D", null, "EDSM rate limit — will retry"),
            hop("E", null, "Waiting for EDSM"),
          ],
          refuelInHops: null,
          refuelLevel: "none",
        },
      },
    });
    // The arrow before a hop describes that hop: B visited, C unvisited, D and E unknown.
    const seps = [...document.querySelectorAll(".hop__sep")];
    expect(seps.map((e) => e.className)).toEqual([
      "hop__sep",
      "hop__sep hop__sep--first",
      "hop__sep hop__sep--unknown",
      "hop__sep hop__sep--unknown",
    ]);
    expect(seps[2]?.getAttribute("title")).toBe("EDSM rate limit — will retry");
    expect(seps[0]?.getAttribute("title")).toBeNull();
  });
});

describe("HUD merged panel", () => {
  it("mounts sections in the order given (the owner's stack order) and retints only the finished one", async () => {
    const HUD = await loadHud();
    HUD.mount(["distance", "jump", "fss", "jump", "bogus"], { noTimers: true });
    const secs = [...document.querySelectorAll(".hud-section")].map((s) => s.getAttribute("data-section"));
    expect(secs).toEqual(["distance", "jump", "fss"]);
    HUD.render({ dScanBodies: { systemName: "X", found: 5, total: 5, complete: true }, exoMinimap: null });
    expect(document.querySelector('[data-section="fss"]')?.className).toContain("hud-section--ok");
    expect(document.querySelector('[data-section="distance"]')?.className).not.toContain("hud-section--ok");
    expect(document.getElementById("card")?.className).toBe("panel");
  });
  it("says whether the system was honked, and does not call a hand-scanned star complete", async () => {
    const HUD = await loadHud();
    HUD.mount(["fss"], { noTimers: true });
    // Scanned the star by hand, no honk: 1 / 1 is not a finished system.
    HUD.render({
      dScanBodies: { systemName: "X", found: 1, total: 1, complete: false, honked: false },
      exoMinimap: null,
    });
    expect(document.querySelector('[data-section="fss"]')?.className).not.toContain("hud-section--ok");
    expect(document.querySelector(".fss-line .honk")?.textContent).toBe("Honk: No");
    HUD.render({
      dScanBodies: { systemName: "X", found: 10, total: 10, complete: true, honked: true },
      exoMinimap: null,
    });
    expect(document.querySelector('[data-section="fss"]')?.className).toContain("hud-section--ok");
    expect(document.querySelector(".fss-line .honk")?.textContent).toBe("Honk: Yes");
  });
  it("keeps an apostrophe or a quote in a system name inside the markup", async () => {
    const HUD = await loadHud();
    HUD.mount(["fss"], { noTimers: true });
    for (const name of ["Barnard's Star", 'Carrier "Nine" Q7X-12T']) {
      HUD.render({ dScanBodies: { systemName: name, found: 3, total: 9, complete: false, honked: true }, exoMinimap: null });
      const sys = document.querySelector(".fss-line .sys");
      expect(sys?.textContent).toBe(name);
      expect(sys?.getAttribute("title")).toBe(name);
      expect(document.querySelector(".fss-line .honk")?.textContent).toBe("Honk: Yes");
    }
  });
});

describe("only when relevant", () => {
  const idle = (n: string) => document.querySelector(`[data-section="${n}"]`)!.classList.contains("hud-section--idle");
  const snap = (extra: Record<string, unknown> = {}) => ({
    dScanBodies: { systemName: "X", found: 10, total: 10, complete: true, honked: true },
    exoMinimap: null,
    bodies: [],
    notableBodies: [],
    notices: { items: [{ id: "old", kind: "notable", title: "Old", text: "a", system: "X", at: "" }], chime: false, recordMarks: [] },
    ...extra,
  });

  it("off by default: every section stays", async () => {
    window.localStorage.clear();
    const HUD = await loadHud();
    HUD.mount(["jump", "fss", "candidates", "notable", "notices"], { noTimers: true });
    HUD.render(snap());
    expect(["jump", "fss", "candidates", "notable", "notices"].some(idle)).toBe(false);
  });

  it("on: sections with nothing to say step aside, the rest stay, and a new notice comes in", async () => {
    window.localStorage.clear();
    window.localStorage.setItem("edexoHudRelevant", "1");
    const HUD = await loadHud();
    HUD.mount(["jump", "fss", "candidates", "notable", "notices"], { noTimers: true });
    HUD.render(snap());
    expect(idle("jump")).toBe(false); // no rule: always shown
    expect(idle("fss")).toBe(false); // the same, in a system already scanned as well
    expect(idle("candidates")).toBe(true); // no body in focus
    expect(idle("notable")).toBe(true);
    expect(idle("notices")).toBe(true); // "old" was there when the page opened
    HUD.render(
      snap({
        dScanBodies: { systemName: "X", found: 3, total: 10, complete: false, honked: true },
        notableBodies: [{ bodyLabelShort: "3", tag: "Water world", bodyId: 3, dssMapped: false }],
        notices: {
          items: [{ id: "new", kind: "record", title: "Record: largest Icy body", text: "b", system: "X", at: "" }],
          unread: 4,
          chime: false,
          recordMarks: [],
        },
      }),
    );
    expect(idle("notable")).toBe(false);
    expect(idle("notices")).toBe(false);
    expect(document.querySelector('[data-section="notable"] .hud-mail')?.textContent).toContain("4");
  });

  it("the discovery scan stays: nothing known yet, before the honk, all found, and after the hold", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      window.localStorage.clear();
      window.localStorage.setItem("edexoHudRelevant", "1");
      const HUD = (await loadHud()) as HudApi & { applyRelevance: () => void };
      HUD.mount(["fss"], { noTimers: true });
      const scans = [
        null,
        { systemName: "X", found: 1, total: 1, complete: false, honked: false },
        { systemName: "X", found: 10, total: 10, complete: true, honked: true },
      ];
      for (const dScanBodies of scans) {
        HUD.render(snap({ dScanBodies }));
        vi.advanceTimersByTime(60_000);
        HUD.applyRelevance();
        expect(idle("fss")).toBe(false);
        expect(document.querySelector(".shell")?.classList.contains("shell--idle")).toBe(false);
      }
      expect(document.querySelector(".fss-line .nums")?.textContent).toContain("10 / 10");
    } finally {
      vi.useRealTimers();
    }
  });

  it("the radar stays wherever it is open, without a run too, and steps aside where it would be folded", async () => {
    const shown = async (exoMinimap: unknown, always = false, exoOrganicOverlay: unknown = null) => {
      window.localStorage.clear();
      window.localStorage.setItem("edexoHudRelevant", "1");
      if (always) window.localStorage.setItem("edexoHudRadarAlways", "1");
      const HUD = await loadHud();
      HUD.mount(["distance"], { noTimers: true });
      HUD.render(snap({ exoMinimap, exoOrganicOverlay }));
      const open = !document.querySelector(".trk")!.classList.contains("trk--away");
      expect(document.querySelector(".shell")?.classList.contains("shell--idle")).toBe(idle("distance"));
      return { open, there: !idle("distance") };
    };
    const map = (near: boolean, marks: unknown[] = []) => ({ near, marks, headingDeg: 0, rangeM: 1000, biome: null });
    expect(await shown(map(false))).toEqual({ open: true, there: true }); // on the ground, nothing sampled
    expect(await shown(map(true))).toEqual({ open: false, there: false }); // over the planet
    expect(await shown(map(true), true)).toEqual({ open: true, there: true }); // the same with "Radar always on"
    expect(await shown(null, true)).toEqual({ open: false, there: false }); // in space
    expect((await shown(null, false, { visible: true, phase: "tracking", speciesDisplay: "Tussock", sampleCount: 1 })).there).toBe(true); // the head says how far the run is
  });

  it("waits five seconds before stepping aside", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      window.localStorage.clear();
      window.localStorage.setItem("edexoHudRelevant", "1");
      const HUD = (await loadHud()) as HudApi & { applyRelevance: () => void };
      HUD.mount(["notable"], { noTimers: true });
      HUD.render(snap({ notableBodies: [{ bodyLabelShort: "3", tag: "Water world", bodyId: 3, dssMapped: false }] }));
      expect(idle("notable")).toBe(false);
      HUD.render(snap());
      expect(idle("notable")).toBe(false);
      vi.advanceTimersByTime(4000);
      HUD.applyRelevance();
      expect(idle("notable")).toBe(false);
      vi.advanceTimersByTime(1500);
      HUD.applyRelevance();
      expect(idle("notable")).toBe(true);
      expect(document.querySelector(".shell")?.classList.contains("shell--idle")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

/** Free move (owner, 2026-10-02): the frame a HUD is dragged by while placing. */
describe("HUD placing frame", () => {
  it("draws the frame, reports the drag, and Done ends placing", async () => {
    const calls: string[] = [];
    (window as unknown as { edexoElectron?: unknown }).edexoElectron = {
      hudDrag: (phase: string) => {
        calls.push(phase);
        return Promise.resolve({ ok: true });
      },
    };
    try {
      const HUD = await loadHud();
      HUD.mount(["distance"], { noTimers: true });
      HUD.setMoveMode(true);
      HUD.setMoveMode(true);
      expect(document.querySelectorAll(".hud-move")).toHaveLength(1);
      const frame = document.querySelector(".hud-move") as HTMLElement;
      frame.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      frame.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      (document.querySelector(".hud-move-done") as HTMLButtonElement).click();
      expect(calls).toEqual(["frame", "start", "end", "done"]);
      HUD.setMoveMode(false);
      expect(document.querySelector(".hud-move")).toBeNull();
    } finally {
      delete (window as unknown as { edexoElectron?: unknown }).edexoElectron;
    }
  });
});

describe("HUD Colonize (1.3.0)", () => {
  const hud = {
    sites: [
      { marketId: "1", label: "Alpha Port", system: "Smoke Colony", pct: 52, leftTons: 8280, docked: true },
      { marketId: "2", label: "Bravo Dock", system: "Smoke Colony", pct: 8, leftTons: 3700, docked: false },
    ],
    moreSites: 1,
    deliver: { site: "Alpha Port", lines: [{ label: "Steel", tons: 300 }] },
    next: {
      trip: 2,
      trips: 5,
      station: "Seller One",
      system: "Seller System",
      distanceLy: 12.4,
      here: false,
      buys: [
        { commodityId: "steel", label: "Steel", tons: 200, have: 200, done: true },
        { commodityId: "titanium", label: "Titanium", tons: 80, have: 20, done: false },
      ],
      deliverTo: ["Alpha Port"],
    },
    target: {
      marketId: "1",
      label: "Alpha Port",
      system: "Smoke Colony",
      pct: 52,
      leftTons: 8280,
      needs: [
        { commodityId: "steel", label: "Steel", required: 9000, provided: 1000, aboard: 300, done: false },
        { commodityId: "cmm", label: "CMM Composite", required: 500, provided: 220, aboard: 0, done: false },
        { commodityId: "aluminium", label: "Aluminium", required: 400, provided: 400, aboard: 0, done: true },
      ],
    },
    plan: "active",
    hold: { used: 300, capacity: 784 },
  };
  const f = (k: string) => document.querySelector(`[data-section="colonize"] [data-f="${k}"]`);

  it("shows the sites, what to unload here, the next stop and the hold", async () => {
    window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    const HUD = await loadHud();
    HUD.mount(["colonize"], { noTimers: true });
    HUD.render({ colonizeHud: hud });
    expect(f("status")?.textContent).toBe("Docked at site");
    // The followed site is in its own block; the list holds the others.
    expect(f("site")?.textContent).toContain("Alpha Port");
    expect(f("site")?.textContent).toContain("52% · 8,280 t left");
    expect(f("sites")?.textContent).not.toContain("Alpha Port");
    expect(f("sites")?.textContent).toContain("Bravo Dock");
    expect(f("sites")?.textContent).toContain("+1 more");
    expect(f("deliver")?.textContent).toContain("Steel");
    expect(f("deliver")?.textContent).toContain("300 t");
    expect(f("next")?.textContent).toContain("Next · trip 2 of 5");
    expect(f("next")?.textContent).toContain("Seller One");
    // Bought lines leave the HUD; the open one has its bar.
    expect(f("next")?.textContent).not.toContain("Steel");
    expect(f("next")?.textContent).toContain("20 / 80 t");
    expect((f("next")?.querySelector(".hud-bar__fill") as HTMLElement).style.width).toBe("25%");
    expect(f("next")?.textContent).toContain("Then to Alpha Port");
    expect(f("next")?.textContent).not.toContain("carrier");
    HUD.render({ colonizeHud: { ...hud, next: { ...hud.next, fromCarrier: [{ label: "Titanium", tons: 1200 }] } } });
    expect(f("next")?.textContent).toContain("Take from your carrier: Titanium 1,200 t");
    // The site's materials: open ones with bars, the delivered one gone, counted.
    expect(f("site")?.textContent).toContain("8,000 t · 300 aboard");
    expect(f("site")?.textContent).not.toContain("Aluminium");
    expect(f("site")?.textContent).toContain("1 of 3 delivered");
    expect(f("hold")?.textContent).toContain("300 / 784 t");
    // It asks the server to start Colonize, once, however often it is drawn.
    HUD.render({ colonizeHud: { ...hud, hold: { used: 310, capacity: 784 } } });
    HUD.render({ colonizeHud: null });
    expect((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) => String(c[0]).includes("/api/colonize/rpc/getSnapshot"))).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("keeps finished lines, last and green, when asked; drops parts switched off", async () => {
    window.localStorage.clear();
    window.localStorage.setItem("edexoHudCzFinished", "1");
    window.localStorage.setItem("edexoHudCzSites", "0");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    const HUD = await loadHud();
    HUD.mount(["colonize"], { noTimers: true });
    HUD.render({ colonizeHud: hud });
    const nextRows = [...f("next")!.querySelectorAll(".row .k")].map((e) => e.textContent);
    expect(nextRows.at(-1)).toBe("✓ Steel");
    const siteBlocks = [...f("site")!.children].filter((e) => e.querySelector(".hud-bar"));
    expect(siteBlocks.at(-1)!.classList.contains("row--done")).toBe(true);
    expect(siteBlocks.at(-1)!.textContent).toContain("Aluminium");
    expect(f("sites")).toBeNull();
    window.localStorage.setItem("edexoHudCzNeeds", "0");
    HUD.render({ colonizeHud: { ...hud, hold: { used: 301, capacity: 784 } } });
    expect(f("site")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("follows the options the launcher mirrored to the server (Electron overlays, phone)", async () => {
    window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    const HUD = await loadHud();
    HUD.mount(["colonize"], { noTimers: true });
    HUD.render({ hudPrefs: { czSites: false, czFinished: true }, colonizeHud: hud });
    expect(f("sites")).toBeNull();
    expect(f("site")?.textContent).toContain("Aluminium");
    vi.unstubAllGlobals();
  });

  it("says when every planned trip is done", async () => {
    window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    const HUD = await loadHud();
    HUD.mount(["colonize"], { noTimers: true });
    HUD.render({ colonizeHud: { ...hud, next: null, plan: "done" } });
    expect(f("next")?.textContent).toContain("All planned trips done");
    vi.unstubAllGlobals();
  });

  it("says when nothing is built, and steps aside under 'only when relevant'", async () => {
    window.localStorage.clear();
    window.localStorage.setItem("edexoHudRelevant", "1");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    const HUD = await loadHud();
    HUD.mount(["colonize"], { noTimers: true });
    HUD.render({ colonizeHud: null });
    expect(f("none")?.textContent).toContain("No site being built");
    expect(document.querySelector('[data-section="colonize"]')!.classList.contains("hud-section--idle")).toBe(true);
    HUD.render({ colonizeHud: { ...hud, deliver: null, next: { ...hud.next, here: true } } });
    expect(document.querySelector('[data-section="colonize"]')!.classList.contains("hud-section--idle")).toBe(false);
    expect(f("status")?.textContent).toBe("Buy here");
    vi.unstubAllGlobals();
  });
});

describe("HUD carrier (owner, 2026-11-02: carrier jump timer)", () => {
  it("counts down to lockdown and departure, tones once at each edge, and says idle with nothing scheduled", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const dep = Date.parse("2026-11-02T12:15:10Z");
      vi.setSystemTime(dep - 10 * 60_000);
      const HUD = await loadHud();
      const cues: string[] = [];
      HUD.onCue = (k: string) => cues.push(k);
      HUD.mount(["carrier"], { noTimers: true });
      const cj = {
        name: "A CARRIER WITH A NAME",
        callsign: "Q0Q-00Q",
        fuel: 512,
        system: "Col 285 Sector DR-C c13-20",
        pending: { system: "G 224-46", body: null, departureMs: dep, lockdownMs: dep - 200_000, arriveMs: dep + 60_000 },
        cooldownUntilMs: dep + 360_000,
      };
      HUD.render({ carrierJump: cj });
      const f = (k: string) => document.querySelector(`[data-section="carrier"] [data-f="${k}"]`)?.textContent;
      expect(f("status")).toBe("10:00");
      expect(f("to")).toBe("G 224-46");
      expect(f("lockdown")).toBe("06:40");
      expect(f("who")).toBe("A CARRIER WITH A NAME (Q0Q-00Q) · 512 t tritium");
      // The same snapshot later: the page's one-second clock draws the countdown again (sections draw on their own
      // fields since 2026-12-10, plan-1.4.6 §88a item 5).
      const clock = () => (HUD as unknown as { applyRelevance: () => void }).applyRelevance();
      vi.setSystemTime(dep - 60_000);
      HUD.render({ carrierJump: cj });
      clock();
      expect(f("status")).toBe("Locked down");
      expect(f("depart")).toBe("01:00");
      vi.setSystemTime(dep + 30_000);
      HUD.render({ carrierJump: cj });
      clock();
      clock();
      expect(f("status")).toBe("Jumping");
      expect(cues).toEqual(["carrierLockdown", "carrierJump"]);
      vi.setSystemTime(dep + 120_000);
      HUD.render({ carrierJump: cj });
      clock();
      expect(f("cooldown")).toBe("04:00");
      HUD.render({ carrierJump: null });
      expect(f("idle")).toBe("No carrier jump scheduled.");
      expect(f("status")).toBe("Idle");
    } finally {
      vi.useRealTimers();
    }
  });
});
