import { describe, expect, it } from "vitest";
import type { AppSnapshot, BodyComputed } from "../src/shared/types.js";
import { EMPTY_EXO_FILTER } from "../src/shared/exoFilter.js";
import { SHELL_OMIT, findMatchDetail, parseWsChannel, slimBodyForHud, slimSnapshotForChannel } from "../src/server/wsChannels.js";

function body(key: string): BodyComputed {
  return {
    state: { key, bodyName: "Body " + key, biologicalSignals: 2, organicGenusLocks: [] },
    tabLabel: key,
    matches: [
      {
        entry: {
          id: "x_1",
          displayName: "Tubus compagibus",
          genus: "Tubus",
          genusDataDir: "tubus",
          criteria: {},
          notes: "long",
        },
        priceCredits: 2_000_000,
        presenceProbabilityPercent: 80,
        unlikely: false,
        organicAnalysisComplete: true,
        exomasterySimilarityPercent: 91,
        photoUrl: "/species-photos/x.jpg",
        photoUrls: ["/species-photos/x.jpg"],
        exomasteryDetail: { huge: "payload" },
        reasons: [{ field: "PlanetClass", detail: "…" }],
      },
    ],
    exoPayoutRange: { big: true },
    genusCertainty: { status: "certain" },
  } as unknown as BodyComputed;
}

function snap(): AppSnapshot {
  return {
    port: 7111,
    journalBoot: null,
    journalDir: "X",
    journalDirConfiguredOk: true,
    journalFileCount: 3,
    lastJournalEventIso: "2026-09-13T00:00:00Z",
    currentRegion: { name: "Inner Orion Spur", index: 18 },
    jumpTarget: {
      starSystem: "A",
      systemAddress: 1,
      starClass: "K",
      at: "",
      arrived: false,
      source: "route",
    },
    bodies: [body("1:2"), body("1:3")],
    exoOverlayFocusBodyKey: "1:2",
    exoOverlayFocusBody: body("1:2"),
    journalSystems: [{ systemAddress: 1, starSystem: "A" }],
    speciesCount: 108,
    canonnUpload: { enabled: false },
    edsmAutoFetch: { enabled: false },
    colonizeHud: { sites: [], moreSites: 0, deliver: null, next: null, hold: { used: 0, capacity: null } },
  } as unknown as AppSnapshot;
}

describe("socket channels: slim snapshots per client kind", () => {
  it("parses only the three channels", () => {
    expect(parseWsChannel("hud")).toBe("hud");
    expect(parseWsChannel("launcher")).toBe("launcher");
    expect(parseWsChannel("app")).toBe("app");
    expect(parseWsChannel("shell")).toBe("shell");
    expect(parseWsChannel("nope")).toBeNull();
    expect(parseWsChannel(undefined)).toBeNull();
  });

  it("gives the app every field, with each candidate's habitat detail left out and a ref to fetch it", () => {
    const s = snap();
    const withDetail = { stats: [{ id: "a" }], atmosphereClimateStats: [], compositionGroups: [] };
    (s.bodies[0]!.matches[0] as unknown as Record<string, unknown>).exomasteryDetail = withDetail;
    (s.bodies[0]!.matches[0] as unknown as Record<string, unknown>).exomasteryVarietyHints = [{ big: 1 }];
    const out = slimSnapshotForChannel(s, "app") as AppSnapshot;
    // Every field but the two lists fetched when shown (APP_LAZY), with a stamp for each in their place.
    expect(Object.keys(out).sort()).toEqual([...Object.keys(s).filter((k) => k !== "journalSystems"), "lazyVersions"].sort());
    expect(out.journalSystems).toBeUndefined();
    expect(out.lazyVersions?.journalSystems).toMatch(/^\d+:/);
    expect(out.lazyVersions?.footScannedEntries).toBe("none");
    const m = out.bodies[0]!.matches[0]! as unknown as Record<string, unknown>;
    expect(m.exomasteryDetail).toBeUndefined();
    expect(m.exomasteryVarietyHints).toBeUndefined();
    expect(m.lazyDetail).toMatchObject({ body: "1:2", habitat: true, otherCards: 0 });
    expect(m.priceCredits).toBe(2_000_000);
    // A detail with nothing to draw is dropped without a marker (the card shows no modal button).
    const m2 = out.bodies[1]!.matches[0]! as unknown as Record<string, unknown>;
    expect(m2.exomasteryDetail).toBeUndefined();
    expect(m2.lazyDetail).toBeUndefined();
    // The marker changes when only the left-out detail does.
    (s.bodies[0]!.matches[0] as unknown as Record<string, unknown>).exomasteryVarietyHints = [{ big: 2 }];
    const again = slimSnapshotForChannel(s, "app") as AppSnapshot;
    const v = (x: AppSnapshot) => (x.bodies[0]!.matches[0]!.lazyDetail as { v: string }).v;
    expect(v(again)).not.toBe(v(out));
    // The snapshot itself is not touched: the endpoint reads the detail from it.
    expect(s.bodies[0]!.matches[0]!.exomasteryDetail).toBe(withDetail);
    expect(findMatchDetail(s, "1:2", "x_1")?.exomasteryDetail).toBe(withDetail);
    expect(findMatchDetail(s, "1:2", "nope")).toBeNull();
    expect(findMatchDetail(s, "9:9", "x_1")).toBeNull();
  });

  it("stamps the left-out detail once per set of objects, the same as hashing it afresh", async () => {
    const { createHash } = await import("node:crypto");
    const s = snap();
    const detail = { stats: [{ id: "a" }], atmosphereClimateStats: [], compositionGroups: [] };
    const hints = [{ big: 1 }];
    const m0 = s.bodies[0]!.matches[0] as unknown as Record<string, unknown>;
    m0.exomasteryDetail = detail;
    m0.exomasteryVarietyHints = hints;
    const v = () => ((slimSnapshotForChannel(s, "app") as AppSnapshot).bodies[0]!.matches[0]!.lazyDetail as { v: string }).v;
    const fresh = createHash("sha1").update(JSON.stringify([detail, hints, undefined])).digest("base64").slice(0, 10);
    expect(v()).toBe(fresh);
    expect(v()).toBe(fresh);
    // New objects with the same content: the same stamp; new content: a new one.
    m0.exomasteryDetail = structuredClone(detail);
    expect(v()).toBe(fresh);
    m0.exomasteryDetail = { ...detail, stats: [{ id: "b" }] };
    expect(v()).not.toBe(fresh);
  });

  it("stamps the lists it leaves out by content, on the app and the shell alike (UI ideas §4.7)", () => {
    const s = snap();
    const stamp = (x: AppSnapshot, ch: "app" | "shell") => (slimSnapshotForChannel(x, ch) as AppSnapshot).lazyVersions!;
    const first = stamp(s, "app");
    expect(stamp(s, "shell")).toEqual(first);
    // A new list with the same content: the same stamp; one more system: a new one.
    expect(stamp({ ...s, journalSystems: structuredClone(s.journalSystems) }, "app")).toEqual(first);
    const more = stamp({ ...s, journalSystems: [...s.journalSystems, { systemAddress: 2, starSystem: "B" }] } as AppSnapshot, "app");
    expect(more.journalSystems).not.toBe(first.journalSystems);
    expect(more.footScannedEntries).toBe(first.footScannedEntries);
  });

  it("gives the Colonize window's shell everything but the big fields only Compare's own screen uses (item 22)", () => {
    const full = { ...snap(), footScannedEntries: [{}], journalSystems: [{}], organicPendingLines: [{}], systemMap: {} } as unknown as AppSnapshot;
    const out = slimSnapshotForChannel(full, "shell") as unknown as Record<string, unknown>;
    const app = slimSnapshotForChannel(full, "app") as unknown as Record<string, unknown>;
    for (const k of SHELL_OMIT) expect(out[k], k).toBeUndefined();
    // Everything else is the app's, so the shared header and the screens in its tabs read what they read in Compare.
    expect(Object.keys(out).sort()).toEqual(Object.keys(app).filter((k) => !(SHELL_OMIT as readonly string[]).includes(k)).sort());
    expect(out.commanderName).toBe(app.commanderName);
  });

  it("gives the launcher its few fields and nothing heavy", () => {
    const out = slimSnapshotForChannel(snap(), "launcher") as unknown as Record<string, unknown>;
    expect(Object.keys(out).sort()).toEqual(
      [
        // The feeder's Spansh import in the launcher's Exomastery menu follows it (1.2.20).
        "feederEnabled",
        "hudVessels",
        "journalBoot",
        "journalDir",
        "journalDirConfiguredOk",
        "journalFileCount",
        "lastJournalEventIso",
        "port",
      ].sort(),
    );
    expect(out.bodies).toBeUndefined();
    expect(out.journalSystems).toBeUndefined();
  });

  it("gives the HUD its fields plus bodies cut to what the candidate rows read", () => {
    const out = slimSnapshotForChannel(snap(), "hud") as unknown as AppSnapshot;
    expect(out.jumpTarget?.starSystem).toBe("A");
    // The HUD reads where the ship is (shipRegion), not the system on show (HUD review 2026-12-10).
    expect(out.currentRegion).toBeUndefined();
    expect(out.colonizeHud).toEqual({ sites: [], moreSites: 0, deliver: null, next: null, hold: { used: 0, capacity: null } });
    expect((out as unknown as Record<string, unknown>).journalSystems).toBeUndefined();
    expect((out as unknown as Record<string, unknown>).speciesCount).toBeUndefined();
    // The focus body only: 1:3 is neither targeted nor in focus (HUD review 2026-12-10).
    expect(out.bodies).toHaveLength(1);
    const b = out.bodies[0]!;
    expect(b.state.key).toBe("1:2");
    expect(b.tabLabel).toBe("1:2");
    expect((b as unknown as Record<string, unknown>).exoPayoutRange).toBeUndefined();
    const m = b.matches[0]! as unknown as Record<string, unknown>;
    expect(m.priceCredits).toBe(2_000_000);
    expect(m.organicAnalysisComplete).toBe(true);
    expect(m.photoUrl).toBeUndefined();
    expect(m.exomasteryDetail).toBeUndefined();
    expect((m.entry as unknown as Record<string, unknown>).notes).toBeUndefined();
    expect(out.exoOverlayFocusBody?.matches[0]?.entry.displayName).toBe("Tubus compagibus");
  });

  it("sends the HUD what it reads: the targeted and focus bodies, five state fields, the hold without the Guardian tab, no radar", () => {
    const s = snap() as unknown as Record<string, unknown>;
    s.statusDestination = { systemAddress: 1, bodyId: 3, name: "A 3" };
    s.jumponium = { known: true, loginAt: "x", stock: [{ key: "C" }], tiers: [{ tier: 1 }], afmTiers: [], afmu: null, guardian: { big: "x".repeat(1000) }, matsKnown: true };
    s.notices = { items: [{ id: 1, read: false }, { id: 2, read: true }], unread: 1, chime: true, chimeVolume: 0.5, recordMarks: [{ bodyId: 3 }] };
    s.exoMinimap = { marks: [] };
    s.exoOrganicOverlay = { visible: false };
    const out = slimSnapshotForChannel(s as unknown as AppSnapshot, "hud") as unknown as Record<string, unknown>;
    const bodies = out.bodies as { state: Record<string, unknown> }[];
    expect(bodies.map((b) => b.state.key).sort()).toEqual(["1:2", "1:3"]);
    for (const k of Object.keys(bodies[0]!.state)) expect(["key", "bodyName", "biologicalSignals", "dssComplete", "organicGenusLocks"]).toContain(k);
    expect(out.jumponium).toEqual({ known: true, tiers: [{ tier: 1 }], afmu: null, afmTiers: [] });
    // The record medals stay: the Notable section draws them (review 2026-12-10).
    expect(out.notices).toEqual({ items: [{ id: 1, read: false }], unread: 1, recordMarks: [{ bodyId: 3 }] });
    // The radar has its own frame (statusTick.ts); the HUD's poll gets it from /api/state (stateRoutes.ts).
    expect(out.exoMinimap).toBeUndefined();
    expect(out.exoOrganicOverlay).toBeUndefined();
  });

  it("carries the rarity tier and the new-codex mark to the HUD rows, and no more of them", () => {
    const b = body("1:2");
    const m = b.matches[0] as unknown as Record<string, unknown>;
    (m.entry as Record<string, unknown>).rarity = { tier: "epic", systems: 3000, share: 0.004 };
    m.regionRarity = { region: "Inner Orion Spur", found: true, tier: "rare", count: 12, share: 0.02 };
    m.codexNew = true;
    m.organicSold = true;
    const slim = slimBodyForHud(b).matches![0]! as unknown as Record<string, unknown>;
    expect((slim.entry as Record<string, unknown>).rarity).toEqual({ tier: "epic" });
    expect(slim.regionRarity).toEqual({ region: "Inner Orion Spur", found: true, tier: "rare" });
    expect(slim.codexNew).toBe(true);
    expect(slim.organicSold).toBe(true);
  });

  it("carries the body's first-footfall answer so the HUD prices rows as the app does", () => {
    const b = body("1:2");
    expect(slimBodyForHud(b).footfall).toBeUndefined();
    (b as unknown as Record<string, unknown>).exoPayoutRange = { journalWasFootfalled: false, commanderFirstFootfall: false };
    expect(slimBodyForHud(b).footfall).toBe("unwalked");
    (b as unknown as Record<string, unknown>).exoPayoutRange = { journalWasFootfalled: true, commanderFirstFootfall: false };
    expect(slimBodyForHud(b).footfall).toBe("walked");
    (b as unknown as Record<string, unknown>).exoPayoutRange = null;
    expect(slimBodyForHud(b).footfall).toBeUndefined();
  });

  it("tells the HUD to print list prices when his ×5 tick is out", () => {
    expect(slimBodyForHud(body("1:2"), EMPTY_EXO_FILTER).listPrices).toBeUndefined();
    expect(slimBodyForHud(body("1:2"), { ...EMPTY_EXO_FILTER, footfallPrices: false }).listPrices).toBe(true);
  });

  describe("the order of the HUD's rows", () => {
    const hudOrder = (rows: [genus: string, pct: number | null, before?: number][], solver: string[] = []) => {
      const b = body("1:2") as unknown as Record<string, unknown>;
      b.matches = rows.map(([g, p, before]) => ({
        entry: { id: g, displayName: g, genus: g, genusDataDir: g },
        presenceProbabilityPercent: p,
        ...(before != null ? { chanceBeforeRecal: before } : {}),
      }));
      b.genusLikelihoods = solver.map((genus) => ({ genus, probability: 0.5, unmeasured: false }));
      return slimBodyForHud(b as unknown as BodyComputed).matches!.map((m) => m.entry.id);
    };

    it("is by chance, as the app lists them, whatever the solver says (Fungoida 12 % stood above Osseus 56 %)", () => {
      const rows: [string, number][] = [["aleoida", 19], ["fungoida", 12], ["osseus", 56], ["stratum", 88]];
      expect(hudOrder(rows, ["stratum", "fungoida", "osseus", "aleoida"])).toEqual(["stratum", "osseus", "aleoida", "fungoida"]);
    });

    it("breaks a tie as the app does, with the chance before the correction", () => {
      expect(hudOrder([["a", 99.5, 80], ["b", 99.5, 95]])).toEqual(["b", "a"]);
    });

    it("puts rows without a chance last, by the solver, then as delivered", () => {
      expect(hudOrder([["x", null], ["y", null], ["z", null], ["m", 3]], ["y"])).toEqual(["m", "y", "x", "z"]);
    });

    it("sends the rows in order, not the solver's list", () => {
      expect("genusLikelihoods" in slimBodyForHud(body("1:3"))).toBe(false);
    });
  });

  it("slims a body far below its full size", () => {
    const full = JSON.stringify(body("1:2")).length;
    const slim = JSON.stringify(slimBodyForHud(body("1:2"))).length;
    expect(slim).toBeLessThan(full * 0.6);
  });
});
