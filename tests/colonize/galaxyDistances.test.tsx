/**
 * @vitest-environment jsdom
 *
 * The ways from the sites to the sellers: a second site asks for its own, what is known is not asked for again, and a
 * system nobody can place is not asked for in a loop.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGalaxyDistances } from "../../src/client/colonize/hooks/useGalaxyDistances";
import { galaxyDistancePairKey } from "../../src/shared/colonize/systemDistanceLy";
import type { ShopHistoryEntry } from "../../src/shared/colonize/shopHistory";

type Args = Parameters<typeof useGalaxyDistances>[0];

const shop = (systemName: string): ShopHistoryEntry => ({
  systemName,
  stationName: "Port",
  marketId: systemName,
  visitedAt: "2026-09-01T10:00:00Z",
  commodityIds: [],
  purchases: [],
});

const asked: { fromSystems: string[]; toSystems: string[] }[] = [];
/** Places everything but "Nowhere". */
const api = {
  resolveSystems: async (ask: { fromSystems: string[]; toSystems: string[] }) => {
    asked.push({ fromSystems: [...ask.fromSystems], toSystems: [...ask.toSystems] });
    const distances: Record<string, number> = {};
    for (const from of ask.fromSystems) {
      for (const to of ask.toSystems) if (to !== "Nowhere") distances[galaxyDistancePairKey(from, to)] = from === "Site A" ? 12 : 90;
    }
    return { ok: true as const, coords: {}, distances };
  },
} as unknown as Args["api"];

let root: Root;
let seen: Record<string, number> = {};
function Probe({ sites, shops }: { sites: string[]; shops: ShopHistoryEntry[] }) {
  seen = useGalaxyDistances({ api, constructionSiteRefs: sites, effectiveShopHistory: shops, checkoutBundle: null }).systemDistanceLy;
  return null;
}
const show = async (sites: string[], shops: ShopHistoryEntry[]) => {
  await act(async () => root.render(<Probe sites={sites} shops={shops} />));
  for (let i = 0; i < 4; i++) await act(async () => vi.advanceTimersByTimeAsync(2000));
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  localStorage.clear();
  asked.length = 0;
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe("distances with a second site", () => {
  it("are asked for once from the new site too, and the known ones stay", async () => {
    const shops = [shop("Nervi"), shop("Nowhere")];
    await show(["Site A"], shops);
    expect(asked).toHaveLength(1);
    expect(seen[galaxyDistancePairKey("Site A", "Nervi")]).toBe(12);

    await show(["Site B", "Site A"], shops);
    expect(asked).toHaveLength(2);
    expect(seen[galaxyDistancePairKey("Site A", "Nervi")]).toBe(12);
    expect(seen[galaxyDistancePairKey("Site B", "Nervi")]).toBe(90);

    // A new shop asks for itself alone; the one nobody can place waits.
    await show(["Site A", "Site B"], [...shops, shop("Tarach Tor")]);
    expect(asked).toHaveLength(3);
    expect(asked[2]!.toSystems).toEqual(["Tarach Tor"]);
    await show(["Site A", "Site B"], [...shops, shop("Tarach Tor")]);
    expect(asked).toHaveLength(3);
  });
});
