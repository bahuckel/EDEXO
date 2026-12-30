// @vitest-environment jsdom
/**
 * Where to go after a jump (Fable review 2026-12-15 G4): the nearest traders and brokers and the farm sites were asked
 * once, for the place the list was opened at, so "Raw trader: X, 11,057 ly" stood beside engineer distances that had
 * moved. They are asked again when the position the tab has moves by a light year or more, not on a drift.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NearestStations } from "../src/client/engineering/NearestStations";
import { useMaterialSites } from "../src/client/engineering/MaterialSites";
import { ShoppingListView } from "../src/client/engineering/ShoppingListView";
import type { ListItem } from "../src/client/engineering/useEngineering";
import { StationsList } from "../src/client/galaxy3d/StationsAt";
import { engData, engReply, mount, settle, stubFetch } from "./helpers/engFixture";

let view: ReturnType<typeof mount>;
let calls: { url: string }[];
let answer = "Here Hub";
let how: { state?: string; deployingUntil?: string } = {};

beforeEach(() => {
  answer = "Here Hub";
  how = {};
  calls = stubFetch((url) => {
    if (url.startsWith("/api/engineering/nearest")) return { body: { stations: [{ name: answer, system: "Sys", pad: "L", ls: 10, kind: "raw", kindConfirmed: false, distanceLy: 5, state: null, ...how }] } };
    if (url.startsWith("/api/stations/at")) return { body: { stations: [{ name: answer, type: "Outpost", pad: "M", distanceLs: 10, services: [], updated: null, ...how }] } };
    if (url.startsWith("/api/engineering/material-sites")) return { body: { sites: {} } };
    return { status: 404, body: {} };
  });
  view = mount();
});

afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
});

function Sites({ pos }: { pos: { x: number; y: number; z: number } | null }) {
  useMaterialSites(["iron", "zinc"], pos);
  return null;
}

const asked = (prefix: string) => calls.filter((c) => c.url.startsWith(prefix)).length;

describe("nearest stations and farm sites follow the commander (Fable review G4)", () => {
  it("asks for the nearest traders again after a jump, not on a drift", async () => {
    view.render(<NearestStations what="trader" kind="raw" title="Nearest" pos={{ x: 0, y: 0, z: 0 }} />);
    await settle();
    expect(asked("/api/engineering/nearest")).toBe(1);
    expect(view.host.textContent).toContain("Here Hub");
    // Supercruise drift: the same light year.
    view.render(<NearestStations what="trader" kind="raw" title="Nearest" pos={{ x: 0.2, y: 0.1, z: -0.3 }} />);
    await settle();
    expect(asked("/api/engineering/nearest")).toBe(1);
    // A jump: asked again, and the answer from there replaces the old one.
    answer = "There Port";
    view.render(<NearestStations what="trader" kind="raw" title="Nearest" pos={{ x: 1000, y: 0, z: 50 }} />);
    await settle();
    expect(asked("/api/engineering/nearest")).toBe(2);
    expect(view.host.textContent).toContain("There Port");
    expect(view.host.textContent).not.toContain("Here Hub");
  });

  it("says how a station is doing: in deployment, damaged, or nothing", async () => {
    const badge = async (state: typeof how, x: number) => {
      how = state;
      view.render(<NearestStations what="broker" kind="human" title="Nearest" pos={{ x, y: 0, z: 0 }} />);
      await settle();
      return view.host.querySelector(".eng-badge")?.textContent ?? null;
    };
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    expect(await badge({ state: "Construction", deployingUntil: at(3_600_000) }, 0)).toBe("in deployment");
    // The list stays open over the restart.
    expect(await badge({ state: "Construction", deployingUntil: at(-1000) }, 100)).toBeNull();
    expect(await badge({ state: "UnderRepairs" }, 200)).toBe("under repair");
    expect(await badge({}, 300)).toBeNull();
  });

  it("says so on the shopping list's trader and in the map's station list too", async () => {
    how = { deployingUntil: new Date(Date.now() + 3_600_000).toISOString() };
    const items: ListItem[] = [{ kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 0, to: 5, qty: 1, label: "x" }];
    view.render(<ShoppingListView data={engData()} reply={engReply()} items={items} canSave onSave={() => {}} onMaterial={() => {}} onPlan={() => {}} />);
    await settle();
    expect(view.host.querySelector(".eng-trip__list .eng-badge")?.textContent).toBe("in deployment");
    view.render(<StationsList x={1} y={2} z={3} />);
    await vi.waitFor(() => expect(view.host.querySelector(".g3d-stations-list")?.textContent).toContain("Here Hub"));
    expect(view.host.querySelector(".g3d-stations-list .eng-badge")?.textContent).toBe("in deployment");
  });

  it("asks for the farm sites again after a jump", async () => {
    view.render(<Sites pos={{ x: 0, y: 0, z: 0 }} />);
    await settle();
    view.render(<Sites pos={{ x: 0, y: 0, z: 0.4 }} />);
    await settle();
    expect(asked("/api/engineering/material-sites")).toBe(1);
    view.render(<Sites pos={{ x: -500, y: 3, z: 20 }} />);
    await settle();
    expect(asked("/api/engineering/material-sites")).toBe(2);
  });
});
