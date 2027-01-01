/**
 * @vitest-environment jsdom
 *
 * Predicted neutron stars on screen (owner, 2026-11-29: "the % of how sure EDEXO is that its a neutron star … notify
 * in HUD", "make them able to flag wrong predictions"): the hop table's mark and its "Wrong", the route banner and the
 * HUD's Next jump card.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { NeutronHopTable, NeutronLiveStops, type LiveStop } from "../src/client/galaxy3d/NeutronHopTable";
import { LiveRouteBanner } from "../src/client/galaxy3d/LiveRouteBanner";
import { jump } from "../src/client/hud/sections/jump";
import type { HudSnapshot } from "../src/client/hud/types";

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
const show = (el: React.ReactNode) => {
  act(() => root.render(<>{el}</>));
  return host.textContent ?? "";
};

const stop = (name: string, x: number, o: Partial<LiveStop> = {}): LiveStop =>
  ({ name, x, y: 0, z: 0, kind: "neutron", jumps: 1, boosted: 1, refuel: false, ...o }) as LiveStop;
const HOPS: LiveStop[] = [
  stop("Sol", 0, { kind: "start", jumps: 0, boosted: 0 }),
  stop("Pred AB-C d1-5", 200, { address: 1001, chance: 0.72 }),
  stop("PSR B", 440, { address: 1002 }),
  stop("Pred CD-E d2-9", 640, { address: 1003, chance: 0.99 }),
  stop("Colonia", 900, { kind: "waypoint" }),
];

describe("the hop table", () => {
  it("marks a predicted neutron star with how sure EDEXO is, and says what happens to it", () => {
    const text = show(<NeutronHopTable hops={HOPS} onFocus={() => undefined} />);
    expect(text).toMatch(/Pred AB-C d1-5\s+≈ neutron 72 %/);
    expect(text).toMatch(/Pred CD-E d2-9\s+≈ neutron 99 %/);
    expect(text).not.toMatch(/PSR B\s+≈/);
    expect(host.querySelector(".g3d-neutron-predicted")!.getAttribute("title")).toContain(
      "checks it as you target it in the galaxy map and plots again without it if it is not one",
    );
    // Not flown: nothing to flag.
    expect(text).not.toContain("Wrong");
  });

  it("asks Real neutron ✓ ✗ on the predicted stops ahead, in place of the Spansh line", () => {
    const onVerdict = vi.fn();
    const state = (h: LiveStop) => (h.address === 1003 ? true : null);
    const text = show(
      <NeutronHopTable
        hops={HOPS}
        onFocus={() => undefined}
        worth={() => "not on Spansh: nobody reported it"}
        verdict={{ from: 2, state, onVerdict }}
      />,
    );
    // The logged stop keeps its Spansh line; the predicted ones lose it. Only the one from stop 2 on is asked.
    expect(text.match(/not on Spansh/g)).toHaveLength(3);
    expect(text.match(/Real neutron:/g)).toHaveLength(1);
    const yes = host.querySelector("button.g3d-neutron-yes")!;
    const no = host.querySelector("button.g3d-neutron-no")!;
    expect(yes.getAttribute("aria-pressed")).toBe("true");
    expect(no.getAttribute("aria-pressed")).toBe("false");
    act(() => (no as HTMLButtonElement).click());
    expect(onVerdict).toHaveBeenCalledWith(expect.objectContaining({ name: "Pred CD-E d2-9", address: 1003 }), false);
    act(() => (yes as HTMLButtonElement).click());
    expect(onVerdict).toHaveBeenLastCalledWith(expect.objectContaining({ address: 1003 }), true);
  });

  it("asks it on the stops ahead of the route being flown", () => {
    const onVerdict = vi.fn();
    show(<NeutronLiveStops hops={HOPS} at={1} onFocus={() => undefined} verdict={{ state: () => null, onVerdict }} />);
    // The stop reached (1) is behind; only the predicted one ahead (3) is asked.
    expect(host.querySelectorAll("button.g3d-neutron-no")).toHaveLength(1);
    act(() => (host.querySelector("button.g3d-neutron-no") as HTMLButtonElement).click());
    expect(onVerdict).toHaveBeenCalledWith(expect.objectContaining({ address: 1003 }), false);
  });
});

describe("the route banner and the HUD", () => {
  const view = {
    at: 0,
    total: 4,
    next: "Pred AB-C d1-5",
    destination: "Colonia",
    replanning: false,
    nextChance: 0.72,
  };

  it("says the next stop is a predicted one, and when the game showed one is not", () => {
    expect(show(<LiveRouteBanner view={view} onStop={() => undefined} />)).toContain(
      "next Pred AB-C d1-5 (a predicted neutron star, 72 % sure: checked when you target it)",
    );
    const text = show(<LiveRouteBanner view={{ ...view, notNeutron: { name: "Pred X d1-3", starClass: "K" } }} onStop={() => undefined} />);
    expect(text).toContain("Pred X d1-3 is not a neutron star (class K): the route is plotted again without it.");
    expect(show(<LiveRouteBanner view={{ ...view, notNeutron: { name: "Pred X d1-3", starClass: null } }} onStop={() => undefined} />)).toContain(
      "Pred X d1-3 was flagged as not a neutron star",
    );
  });

  it("puts both on the Next jump card", () => {
    const neutronLive = {
      at: 1,
      total: 4,
      next: "Pred AB-C d1-5",
      nextChance: 0.72,
      notNeutron: { name: "Pred X d1-3", starClass: "K" },
      nextJumps: 1,
      nextBoosted: true,
      onStop: true,
      refuelHere: false,
      refuelHalf: false,
      scoopLs: null,
      superchargeHere: false,
      scoopOnWay: false,
      nextInject: null,
      replanning: false,
      done: false,
      destination: "Colonia",
    };
    const text = show(jump.render({ neutronLive } as unknown as HudSnapshot));
    expect(text).toContain("Pred X d1-3 is not a neutron star (class K): re-plotted without it");
    expect(text).toContain("› Pred AB-C d1-5 · ≈ neutron 72 %");
  });
});

describe("a stop past one supercharged jump (owner, 2026-11-30: a 484 ly hop on ×4)", () => {
  const live = (o: Record<string, unknown>) =>
    ({
      at: 0, total: 2, next: "PSR J1752-2806", nextJumps: 1, nextBoosted: true, onStop: true, refuelHere: false,
      refuelHalf: false, scoopLs: null, superchargeHere: true, scoopOnWay: false, nextInject: null, replanning: false,
      done: false, destination: "Synuefue KI-E b4-9", ...o,
    }) as unknown as HudSnapshot["neutronLive"];

  it("says to plot it after supercharging, not to target it", () => {
    expect(show(jump.render({ neutronLive: live({ nextJumps: 4 }) } as unknown as HudSnapshot))).toContain("Supercharge here, then plot (4 jumps)");
    expect(host.querySelector(".jump__neutron-do--boost")!.getAttribute("title")).toContain("the game plans the 3 normal jumps after");
    // Not where the ship arrives: which star, and how far on.
    const at = { superchargeAt: { ls: 6.2, body: "B" } };
    expect(show(jump.render({ neutronLive: live({ nextJumps: 4, ...at }) } as unknown as HudSnapshot))).toContain("Supercharge at star B (6 ls), then plot (4 jumps)");
    expect(show(jump.render({ neutronLive: live(at) } as unknown as HudSnapshot))).toContain("Supercharge at star B (6 ls), then target (don't plot)");
    // Within one supercharged jump: targeted, as before.
    expect(show(jump.render({ neutronLive: live({}) } as unknown as HudSnapshot))).toContain("Supercharge here, then target (don't plot)");
  });

  it("says how to reach the next stop when no supercharge is due: plot a stop several jumps off, target one jump (owner 2026-12-04)", () => {
    // Sirius → Nova Aquila No 3 with no charge: the first stop is 5 normal jumps away.
    const first = { neutronLive: live({ superchargeHere: false, nextBoosted: false, nextJumps: 5 }), boxelCopied: { name: "PSR J1752-2806", source: "neutron" } };
    const text = show(jump.render(first as unknown as HudSnapshot));
    expect(text).toContain("Plot route to it (5 jumps), not Set target");
    expect(text).toContain("Copied PSR J1752-2806 · neutron route: plot a route to it (5 jumps), don't just target it");
    expect(text).not.toContain("target it, don't plot");
    const near = { neutronLive: live({ superchargeHere: false, nextBoosted: false, nextJumps: 1 }), boxelCopied: { name: "PSR J1752-2806", source: "neutron" } };
    const one = show(jump.render(near as unknown as HudSnapshot));
    expect(one).toContain("Target it (one jump), don't plot");
    expect(one).toContain("neutron route: target it, don't plot");
  });

  it("sends a carrier route's next stop to the carrier's map, with no word of targeting it", () => {
    const text = show(jump.render({ neutronLive: live({ carrier: true, superchargeHere: false, nextBoosted: false }), boxelCopied: { name: "PSR J1752-2806", source: "neutron" } } as unknown as HudSnapshot));
    expect(text).toContain("Copied PSR J1752-2806 · carrier route: paste it in the carrier's galaxy map");
    expect(text).not.toMatch(/target|neutron route/i);
  });

  it("and the route banner says the same", () => {
    const view = { at: 0, total: 2, next: "PSR J1752-2806", destination: "Synuefue KI-E b4-9", replanning: false };
    expect(show(<LiveRouteBanner view={{ ...view, nextJumps: 4, nextBoosted: true }} onStop={() => undefined} />)).toContain(
      "(on the clipboard: supercharge, then plot to it in the galaxy map, 4 jumps; F6 copies it again)",
    );
    expect(show(<LiveRouteBanner view={{ ...view, nextJumps: 1, nextBoosted: true }} onStop={() => undefined} />)).toContain(
      "(on the clipboard: target it in the galaxy map, don't plot to it; F6 copies it again)",
    );
  });
});

describe("the game plots more jumps than the plan (owner, 2026-11-30: a \"lock\")", () => {
  const plotTooLong = { name: "PSR J1752-2806", game: 5, planned: 4 };

  it("says so on the Next jump card and in the route banner", () => {
    const neutronLive = {
      at: 0, total: 2, next: "PSR J1752-2806", nextJumps: 4, nextBoosted: true, onStop: true, refuelHere: false,
      refuelHalf: false, scoopLs: null, superchargeHere: true, scoopOnWay: false, nextInject: null, replanning: false,
      done: false, destination: "Synuefue KI-E b4-9", plotTooLong,
    };
    expect(show(jump.render({ neutronLive } as unknown as HudSnapshot))).toContain(
      "The game plots 5 jumps to PSR J1752-2806, the plan 4: set routes to Fastest, or check your jump range",
    );
    const view = { at: 0, total: 2, next: "PSR J1752-2806", destination: "Synuefue KI-E b4-9", replanning: false, plotTooLong };
    expect(show(<LiveRouteBanner view={view} onStop={() => undefined} />)).toContain(
      "The game plots 5 jumps to PSR J1752-2806; the plan has 4. Set the galaxy map to fastest routes, or check the ship's jump range (cargo, modules).",
    );
  });

  it("shows the range re-plot's reason in the banner", () => {
    const view = { at: 0, total: 2, next: "PSR A", destination: "Colonia", replanning: true, replanWhy: "jump range now 60.0 ly, the route was planned for 64.0 ly" };
    expect(show(<LiveRouteBanner view={view} onStop={() => undefined} />)).toContain(
      "Jump range now 60.0 ly, the route was planned for 64.0 ly: re-plotting from where you are",
    );
  });
});
