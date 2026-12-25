// @vitest-environment jsdom
/** The Ship HUD: a hurt hull does not repaint whole modules, and old module figures say that they are old. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { ship } from "../src/client/hud/sections/ship";
import type { HudSnapshot } from "../src/client/hud/types";
import { newShipDamage, type ShipDamageState } from "../src/shared/shipDamage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function show(s: Partial<ShipDamageState>): HTMLElement {
  const host = document.createElement("div");
  const parts = [
    { slot: "PowerPlant", item: "int_powerplant_size6_class5", label: "Power plant 6A", group: "core" as const, health: 0.99 },
    { slot: "TinyHardpoint1", item: "hpt_shieldbooster_size0_class5", label: "Shield booster", group: "utility" as const, health: 1 },
  ];
  const shipDamage = { ...newShipDamage(), ship: "krait_mkii", shipName: "Test", hull: 0.39, loadoutAt: minutesAgo(41), parts, ...s };
  act(() => createRoot(host).render(ship.render({ shipDamage } as unknown as HudSnapshot)));
  return host;
}

describe("the Ship HUD", () => {
  it("keeps whole modules in the theme's own colour when the hull turns the section red", () => {
    const host = show({ hullAt: minutesAgo(3) });
    expect(ship.state!({ shipDamage: { ...newShipDamage(), hull: 0.39 } } as unknown as HudSnapshot)).toBe("warn");
    expect(host.querySelectorAll(".ship-part.ship--ok")).toHaveLength(2);
    expect(host.querySelector(".ship-hull")!.classList).toContain("ship--bad");
    // The warning state re-points --hud to red for all the section holds; --hud-own stays what was chosen.
    const css = readFileSync(path.join(__dirname, "..", "public", "hud.css"), "utf8");
    expect(/\.hud-section--warn \{[^}]*--hud: var\(--bad\)/.test(css)).toBe(true);
    expect(/\.ship-part\.ship--ok \{\s*fill: var\(--hud-own\);/.test(css)).toBe(true);
    expect(/:root \{[^}]*--hud-own: var\(--hud\);/.test(css)).toBe(true);
  });

  it("says how old the module figures are once the hull was hit after them", () => {
    expect(show({ hullAt: minutesAgo(3) }).textContent).toContain("No module damaged before the hull was hit.");
    expect(show({ hullAt: minutesAgo(3) }).textContent).toContain("Module health read 41 min ago");
    const fresh = show({ hullAt: minutesAgo(41), loadoutAt: minutesAgo(3) });
    expect(fresh.textContent).toContain("No module damaged.");
    expect(fresh.textContent).not.toContain("Module health read");
  });
});
