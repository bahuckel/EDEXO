/**
 * @vitest-environment jsdom
 *
 * What the plan's cards say about cargo that is already there: in the hold, and on a carrier switched on.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildLogisticsPlan } from "../../src/shared/colonize/planner/buildPlan";
import type { DepotSnapshot } from "../../src/shared/colonize/types";
import type { ColonizeModel } from "../../src/client/colonize/useColonize";
import { BuyHerePanel } from "../../src/client/colonize/views/DockPanels";
import { NextTripCard, TripList } from "../../src/client/colonize/views/Trips";

const SITE = "Examplia AB-C d1-2";
const site = (steel: number): DepotSnapshot => ({
  marketId: "a",
  starSystem: SITE,
  systemAddress: null,
  stationName: "Site A",
  constructionSiteLabel: "Site A",
  progress: 0,
  complete: false,
  failed: false,
  lastTimestamp: null,
  resources: [{ name: "Steel", nameLocalised: "Steel", required: steel, provided: 0, payment: null }],
  contributions: [],
});

const plan = (need: number, aboard: number, carrier = 0) =>
  buildLogisticsPlan({
    checkouts: [],
    activeDepots: [site(need)],
    cargoByKey: new Map(aboard ? [["steel", aboard]] : []),
    carrierByKey: new Map(carrier ? [["steel", carrier]] : []),
    cargoCapacity: 784,
    wing: [],
    shopHistory: [],
    homeSystem: SITE,
    dockedStation: { stationName: "Near Port", systemName: "Nervi" },
    buyListings: [
      {
        id: "steel",
        label: "Steel",
        quantityNeeded: need,
        servedFromCache: true,
        stations: [
          {
            systemName: "Nervi",
            stationName: "Near Port",
            marketId: "1",
            distanceLy: 12,
            buyPrice: 900,
            supply: 90_000,
            spanshCommodity: "Steel",
            dataSource: "spansh",
            stationType: "Coriolis Starport",
            isPlanetaryOrGround: false,
            pad: "L",
            foundAtIso: "2026-09-01T10:00:00Z",
          },
        ],
      },
    ],
  });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("Buy here now", () => {
  const show = (need: number, aboard: number) => {
    const m = {
      snap: { liveDocked: { marketId: "1", stationName: "Near Port", starSystem: "Nervi" } },
      freeTons: 784 - aboard,
      shipCargoByKey: new Map([["steel", aboard]]),
    } as unknown as ColonizeModel;
    act(() => root.render(<BuyHerePanel m={m} plan={plan(need, aboard)} />));
    // As it is now: the next call draws over it.
    const tile = host.querySelector("[data-flip-key=steel]");
    return { textContent: tile?.textContent, className: tile?.className };
  };

  it("asks for the rest while there is room and need, and says loaded only after that", () => {
    const half = show(1000, 392);
    expect(half.textContent).toContain("Buy 392 t");
    expect(half.textContent).toContain("392 / 784 t aboard");
    expect(half.className).not.toContain("fact--tone-yours");

    const covered = show(200, 200);
    expect(covered.textContent).toContain("Loaded 200 t");
    expect(covered.className).toContain("fact--tone-yours");

    show(1000, 784);
    expect(host.textContent).toContain("Deliver to a site before buying more.");
  });
});

describe("the trips", () => {
  const none = new Set<string>();

  it("say what of the load is aboard already and what waits on a carrier", () => {
    act(() => root.render(<NextTripCard trips={plan(700, 300, 200).trips} completed={none} onBan={() => undefined} />));
    expect(host.textContent).toContain("loads 700 t of 784 t (300 t aboard already, 200 t from your carrier)");
    expect(host.textContent).toContain("Take from your carrier: Steel 200 t");
    expect(host.textContent).toContain("200 t here");
  });

  it("show a last load that is aboard as a delivery", () => {
    act(() => root.render(<NextTripCard trips={plan(200, 200).trips} completed={none} onBan={() => undefined} />));
    expect(host.textContent).toContain("Next trip · 1 of 1");
    expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(host.querySelector("article")?.getAttribute("aria-label")).toBe("Stop 1: deliver to Site A");
  });

  it("name the carrier on a trip that only fetches from it", () => {
    const trips = plan(2000, 0, 1216).trips;
    act(() => root.render(<TripList trips={trips} completed={none} />));
    expect(trips).toHaveLength(3);
    const cards = [...host.querySelectorAll("article")];
    expect(cards.map((c) => c.querySelector("b")?.textContent)).toEqual(["Your carrier", "Your carrier"]);
    expect(cards[0]!.textContent).toContain("Steel 784 t");
  });
});
