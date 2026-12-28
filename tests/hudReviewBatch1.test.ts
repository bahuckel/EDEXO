// @vitest-environment jsdom
/**
 * HUD review 2026-12-10, first batch (plan-1.4.6 §88a: 1-4, 6-8, the grey-arrow bug, the small ones). What each fix
 * must keep doing after it stopped doing the work twice.
 */
import { describe, expect, it, vi } from "vitest";
import { loadHudModule } from "./helpers/loadHud.js";
import { GameStateStore } from "../src/server/gameState.js";
import { buildLiveShipFuelRangeDTO, firstFootfallLookupFor } from "../src/server/snapshotSystemInfo.js";
import { routeIndexOf } from "../src/server/navRouteFuel.js";
import { sectionTicks } from "../src/client/hud/Panel.js";
import { fmtCr } from "../src/client/hud/core.js";
import { applyTheme, onThemeApplied } from "../src/client/hud/theme.js";
import type { HudSection } from "../src/client/hud/parts.js";
import type { HudSnapshot } from "../src/client/hud/types.js";
import type { StarRolesConfig } from "../src/server/systemMapParts.js";

type HudApi = {
  mount: (names: string[], opts?: { noTimers?: boolean }) => HTMLElement;
  render: (d: unknown) => void;
  renderExoLive: (live: unknown) => void;
  lastSnapshot?: Record<string, unknown>;
};
const loadHud = () => loadHudModule<HudApi>();

describe("the radar apart from the HUD's state frames (items 1 and 8)", () => {
  it("a state frame without the radar keeps the last radar frame; the fallback poll's snapshot brings its own", async () => {
    const HUD = await loadHud();
    HUD.mount(["distance"], { noTimers: true });
    const m1 = { radiusM: 500, headingDeg: 0, minSampleDistanceM: 500, marks: [] };
    const m2 = { ...m1, headingDeg: 90 };
    HUD.render({ port: 7111, exoOrganicOverlay: null, exoMinimap: m1 });
    HUD.renderExoLive({ exoOrganicOverlay: null, exoMinimap: m2 });
    // A socket state frame: no radar keys at all (server wsChannels.ts HUD_KEYS).
    HUD.render({ port: 7111, jumpTarget: null });
    expect(HUD.lastSnapshot?.exoMinimap).toEqual(m2);
    // The HTTP poll's snapshot carries the radar (stateRoutes.ts): it is the newer word.
    HUD.render({ port: 7111, exoOrganicOverlay: null, exoMinimap: null });
    expect(HUD.lastSnapshot?.exoMinimap).toBeNull();
    HUD.render({ port: 7111 });
    expect(HUD.lastSnapshot?.exoMinimap).toBeNull();
  });
});

describe("the route strip (item 3)", () => {
  const nav = (classes: string[]) => ({
    liveShipFuelRange: {
      navRoute: {
        ahead: classes.map((c, i) => ({ starSystem: "S" + i, starClass: c, refuel: "none", likelyFirstFootfall: true })),
        refuelInHops: null,
        refuelLevel: "none",
      },
    },
  });
  it("is built again only when its hops change, not on every snapshot", async () => {
    const HUD = await loadHud();
    const root = HUD.mount(["jump"], { noTimers: true });
    const jt = { starSystem: "S0", systemAddress: 1, starClass: "K", at: "", arrived: false, source: "route" };
    HUD.render({ port: 7111, jumpTarget: jt, ...nav(["K", "G", "M"]) });
    const strip = root.querySelector<HTMLElement>('[data-f="route"]')!;
    expect(strip.hidden).toBe(false);
    expect(strip.querySelectorAll(".hop")).toHaveLength(3);
    const mark = document.createElement("i");
    mark.className = "test-mark";
    strip.appendChild(mark);
    // Same hops, another snapshot where the fuel moved inside the same object the strip reads (review 2026-12-11: the
    // test changed a field nothing reads, so it passed whatever the key was): the strip is left as it is.
    const moved = nav(["K", "G", "M"]);
    HUD.render({ port: 7111, jumpTarget: jt, liveShipFuelRange: { ...moved.liveShipFuelRange, fuelMainT: 12.5, jumpsLeft: 7 } });
    expect(strip.querySelector(".test-mark")).not.toBeNull();
    // A hop flown: built again.
    HUD.render({ port: 7111, jumpTarget: jt, ...nav(["G", "M"]) });
    expect(strip.querySelector(".test-mark")).toBeNull();
    expect(strip.querySelectorAll(".hop")).toHaveLength(2);
  });
});

describe("first-footfall arrows on a long route (the bug)", () => {
  it("asks about the hops ahead of the ship, not the route's first forty", () => {
    const store = new GameStateStore();
    store.liveNavRoute = Array.from({ length: 90 }, (_, i) => ({
      systemAddress: 1000 + i,
      starSystem: "Hop " + i,
      starPos: [i * 10, 0, 0] as [number, number, number],
      starClass: "M",
    }));
    store.currentSystemAddress = 1000 + 50;
    store.currentSystem = "Hop 50";
    const lookup = firstFootfallLookupFor(store);
    const ask = vi.spyOn(lookup, "request").mockImplementation(() => {});
    const roles: StarRolesConfig = { fuelPrefixes: ["K", "G", "B", "F", "O", "A", "M"], neutronExact: ["N"], blackHoleExact: ["H"], whiteDwarfPrefix: "D" };
    buildLiveShipFuelRangeDTO(store, roles);
    const names = ask.mock.calls[0]![0];
    expect(names[0]).toBe("Hop 51");
    expect(names).not.toContain("Hop 0");
    ask.mockRestore();
  });

  it("finds the ship on the route by address, else by name", () => {
    const route = [
      { systemAddress: 1, starSystem: "Alpha" },
      { systemAddress: 2, starSystem: "Beta" },
    ];
    expect(routeIndexOf(route, 2, null)).toBe(1);
    expect(routeIndexOf(route, 99, "beta")).toBe(1);
    expect(routeIndexOf(route, 99, "Gamma")).toBe(-1);
  });
});

describe("the page's clock (item 7) and the quiet re-theme (item 4)", () => {
  it("a section ticks only while it has something to count", () => {
    const counting: HudSection = { title: "x", render: () => null, ticks: (d) => !!d.notices };
    expect(sectionTicks(counting, null)).toBe(false);
    expect(sectionTicks(counting, {} as HudSnapshot)).toBe(false);
    expect(sectionTicks(counting, { notices: { items: [] } } as unknown as HudSnapshot)).toBe(true);
    expect(sectionTicks({ title: "y", render: () => null, ticks: true }, null)).toBe(true);
    expect(sectionTicks({ title: "z", render: () => null }, {} as HudSnapshot)).toBe(false);
  });

  it("a resize re-themes without telling the sections the settings changed", () => {
    const heard = vi.fn();
    const off = onThemeApplied(heard);
    applyTheme({ quiet: true });
    expect(heard).not.toHaveBeenCalled();
    applyTheme();
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("all capitals", () => {
  it("on until it is switched off", async () => {
    const HUD = await loadHud();
    HUD.mount(["jump"], { noTimers: true });
    const caps = (hudPrefs: object) => {
      HUD.render({ port: 7111, hudPrefs });
      return document.documentElement.classList.contains("hud-caps");
    };
    expect(caps({ scale: 1 })).toBe(true);
    expect(caps({ scale: 1, caps: false })).toBe(false);
    expect(caps({ scale: 1, caps: true })).toBe(true);
  });
});

describe("small ones (item 12)", () => {
  it("credits are whole", () => {
    expect(fmtCr(1234.5)).toBe("1,235 CR");
    expect(fmtCr(19_000_000)).toBe("19,000,000 CR");
    expect(fmtCr(null)).toBe("—");
  });
});
