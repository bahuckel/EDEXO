/**
 * @vitest-environment jsdom
 *
 * Owner 2026-12-04, after the hunt fix: "The HUNT thing on the HUD does not go away after I clear the route in the
 * expedition planner" and "White Dwarfs, carbons, main-sequence etc also need to be grouped". The hunt is forgotten
 * by its stop route and a stopped drawer's asks (hud=0) do not set it again; the Stars picker draws a heading over
 * each family; main sequence is a whole family too.
 */
import { createRoot } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { forgetHunt, lastGalaxyHunt, rememberHunt } from "../src/server/galaxyHuntLookups.js";
import { PickList } from "../src/client/galaxy3d/PickList.js";
import { starOptions } from "../src/client/ExpeditionDrawer.js";
import { inStarGroup, starGroupOfTarget } from "../src/shared/starGroups.js";
import { ROUTE_REACH } from "../src/server/routeReach.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  forgetHunt();
  document.body.innerHTML = "";
});

describe("stopping the HUD's hunt", () => {
  it("forgets the last hunt", () => {
    rememberHunt("star:group:wolf-rayet", null);
    expect(lastGalaxyHunt()).toEqual({ target: "star:group:wolf-rayet", codes: null, visitShare: 0 });
    // The Visit setting is part of the hunt (owner 2026-12-04): a new one is a new hunt for the HUD.
    rememberHunt("star:group:wolf-rayet", null, 0.25);
    expect(lastGalaxyHunt()?.visitShare).toBe(0.25);
    // So are the name, "Not fully explored only" and what comes first.
    rememberHunt("helium:29.5", null, 0, { name: "GG-", open: true });
    const hunt = lastGalaxyHunt();
    expect(hunt).toEqual({ target: "helium:29.5", codes: null, visitShare: 0, more: { name: "GG-", open: true } });
    rememberHunt("helium:29.5", null, 0, { name: "GG-", open: true, first: "near" });
    expect(lastGalaxyHunt()).toBe(hunt);
    rememberHunt("helium:29.5", null, 0, { name: "GG-", open: true, first: "high" });
    expect(lastGalaxyHunt()?.more?.first).toBe("high");
    forgetHunt();
    expect(lastGalaxyHunt()).toBeNull();
  });

  it("has a route a paired device may call, like the look-up", () => {
    expect(ROUTE_REACH["POST /api/expedition/hunt/stop"]).toBe("lan");
  });
});

describe("star families in the picker", () => {
  it("makes main sequence a whole family", () => {
    expect(starGroupOfTarget("group:main")).toBe("main");
    expect(inStarGroup("main", "K (Yellow-Orange) Star")).toBe(true);
    expect(inStarGroup("main", "K (Yellow-Orange giant) Star")).toBe(false);
  });

  it("draws one heading over each family, none of them an option", async () => {
    const options = starOptions({
      stars: [
        { name: "K (Yellow-Orange) Star", systems: 1000, family: "main" },
        { name: "White Dwarf (DA) Star", systems: 50, family: "white-dwarf" },
        { name: "White Dwarf (DC) Star", systems: 70, family: "white-dwarf" },
        { name: "CN Star", systems: 9, family: "carbon" },
      ],
      starGroups: [{ name: "group:white-dwarf", label: "White dwarfs — all", systems: 120 }],
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<PickList label="Stars" hint="h" value="Neutron Star" options={options} onChange={() => undefined} />);
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>("button")!.click();
    });
    const headings = [...host.querySelectorAll(".g3d-pick__group")].map((h) => h.textContent);
    expect(headings).toEqual(["Every type of a family", "White dwarfs", "Carbon and S-type", "Main sequence"]);
    expect(host.querySelectorAll("[role=option]")).toHaveLength(5);
    await act(async () => root.unmount());
  });
});
