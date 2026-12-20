/**
 * @vitest-environment jsdom
 *
 * HUD review 2026-12-10, plan-1.4.6 §88a item 5: each section names the snapshot fields it reads (HudSection.keys), the
 * store keeps unchanged fields as the same object, and a section draws again only when one of its fields changed.
 * A read a section does not list would leave it stale, so this file fails on one: by the source (every `d.x`) and by a
 * render through a Proxy that records what is read.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { loadHudModule } from "./helpers/loadHud.js";
import type { HudSection } from "../src/client/hud/parts.js";

type HudApi = {
  mount: (names: string[], opts?: { noTimers?: boolean }) => HTMLElement;
  render: (d: unknown) => void;
  sectionImpls?: Record<string, HudSection>;
};
const loadHud = () => loadHudModule<HudApi>();

const FILE_OF: Record<string, string> = {
  achievement: "achievement",
  candidates: "candidates",
  carrier: "carrier",
  colonize: "colonize",
  datavalue: "datavalue",
  distance: "distance",
  fss: "fss",
  jump: "jump",
  notable: "notable",
  notices: "notices",
  ship: "ship",
  navcard: "cockpitCards",
  statuscard: "cockpitShipCard",
  commscard: "cockpitCards",
  infocard: "cockpitCards",
};

/** One moment for every snapshot here: a notice's time in the JSON must not differ between two "same" snapshots. */
const NOW = new Date().toISOString();

/** A snapshot with something in most fields, so the sections take their fuller branches. */
function rich(): Record<string, unknown> {
  return {
    port: 7111,
    journalBoot: null,
    jumpTarget: { starSystem: "Beta AB-C d1-2", systemAddress: 2, starClass: "M", at: "", arrived: false, source: "route", likelyFirstFootfall: true },
    currentSystemAddress: 1,
    liveShipFuelRange: {
      fuelMainT: 20,
      navRoute: { ahead: [{ starSystem: "Beta AB-C d1-2", starClass: "M", refuel: "none", likelyFirstFootfall: true }], refuelInHops: null, refuelLevel: "none" },
    },
    remainingJumpsInRoute: 3,
    navRouteUnsaved: false,
    neutronLive: false,
    fsdHealth: { health: 0.7, warn: true, estimate: false },
    jumponium: { known: true, tiers: [], afmu: [], afmTiers: [] },
    dScanBodies: { systemName: "Alpha AB-C d1-1", found: 2, total: 3, complete: false, honked: true },
    hyperspaceJump: null,
    notices: { items: [{ id: 1, kind: "record", title: "A record", text: "x", at: NOW, read: false }], unread: 1 },
    notableBodies: [{ bodyId: 3, name: "A 3", why: "x" }],
    statusDestination: { systemAddress: 1, bodyId: 2, name: "Alpha AB-C d1-1 2" },
    exoOverlayFocusBodyKey: "1:2",
    exoOverlayFocusBody: null,
    bodies: [{ state: { key: "1:2", bodyName: "Alpha AB-C d1-1 2", biologicalSignals: 2 }, tabLabel: "2", matches: [] }],
    shipRegion: { name: "Inner Orion Spur" },
    exoOrganicOverlay: { visible: true, phase: "sampling", speciesDisplay: "Stratum tectonicas", sampleCount: 1, minSampleDistanceM: 500, distToFirstM: 120 },
    exoMinimap: { radiusM: 500, headingDeg: 0, minSampleDistanceM: 500, marks: [] },
    carrierJump: null,
    colonizeHud: { sites: [], moreSites: 0, deliver: null, next: null, hold: { used: 0, capacity: null } },
    shipDamage: null,
    trackedAchievement: null,
    organicDataValueCredits: 1_000_000,
    explorationScanDataValueCredits: 2_000,
    includeExplorationScanDataInDataValue: true,
    organicPendingSampleCount: 2,
    boxelCopied: null,
    huntRev: 0,
  };
}

describe("every section names what it reads", () => {
  it("each has keys", async () => {
    const HUD = await loadHud();
    for (const [name, sec] of Object.entries(HUD.sectionImpls!)) expect(sec.keys, name).toBeDefined();
  });

  it("by the source: every d.x in a section's file is in its keys", async () => {
    const HUD = await loadHud();
    for (const [name, file] of Object.entries(FILE_OF)) {
      const src = readFileSync(path.resolve(__dirname, `../src/client/hud/sections/${file}.tsx`), "utf8");
      const read = new Set([...src.matchAll(/\bd\??\.([A-Za-z_]\w*)/g)].map((m) => m[1]!));
      const fields = [...read].filter((k) => !(k in String.prototype) && !(k in Array.prototype));
      const keys = new Set(HUD.sectionImpls![name]!.keys ?? []);
      expect(fields.filter((k) => !keys.has(k as never)), `${name} reads fields it does not list`).toEqual([]);
    }
  });

  it("by a render: what each section reads of an empty and a full snapshot is in its keys", async () => {
    const HUD = await loadHud();
    for (const base of [{}, rich()]) {
      for (const [name, sec] of Object.entries(HUD.sectionImpls!)) {
        const read = new Set<string>();
        const d = new Proxy(base, {
          get(t, k, r) {
            if (typeof k === "string" && k !== "toJSON" && k !== "then") read.add(k);
            return Reflect.get(t, k, r);
          },
        });
        try {
          sec.state?.(d);
          sec.relevant?.(d);
          if (typeof sec.ticks === "function") sec.ticks(d);
        } catch {
          /* a partial snapshot may break a rule: what it read until then still counts */
        }
        const host = document.createElement("div");
        const root = createRoot(host);
        try {
          await act(async () => root.render(<>{sec.render(d)}</>));
        } catch {
          /* as above */
        }
        act(() => root.unmount());
        const keys = new Set<string>((sec.keys ?? []) as string[]);
        expect([...read].filter((k) => !keys.has(k)), `${name} read fields it does not list`).toEqual([]);
      }
    }
  });
});

describe("a snapshot draws only the sections whose fields changed", () => {
  it("the fuel moving draws the Next jump section; a new notice draws Notices and Notable; the same snapshot again draws none", async () => {
    const HUD = await loadHud();
    const names = Object.keys(FILE_OF);
    HUD.mount(names, { noTimers: true });
    const calls: Record<string, number> = {};
    const real: Record<string, HudSection["render"]> = {};
    for (const n of names) {
      const sec = HUD.sectionImpls![n]!;
      real[n] = sec.render;
      sec.render = (d) => {
        calls[n] = (calls[n] ?? 0) + 1;
        return real[n]!(d);
      };
    }
    const drawn = (d: Record<string, unknown>) => {
      for (const n of names) calls[n] = 0;
      HUD.render(d);
      return names.filter((n) => calls[n]);
    };
    try {
      expect(drawn(rich()).length).toBe(names.length);
      expect(drawn(rich())).toEqual([]);
      const moved = rich();
      (moved.liveShipFuelRange as { fuelMainT: number }).fuelMainT = 19.5;
      expect(drawn(moved).sort()).toEqual(["jump", "statuscard"]);
      const news = { ...moved, notices: { items: [], unread: 0 } };
      expect(drawn(news).sort()).toEqual(["notable", "notices"]);
    } finally {
      for (const n of names) HUD.sectionImpls![n]!.render = real[n]!;
    }
  });
});
