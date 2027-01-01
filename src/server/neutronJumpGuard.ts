/**
 * Two live checks that no jump the route being flown asks for is out of the ship's reach (owner, 2026-11-30, after a
 * 484 ly stop on ×4 was read as one jump: "Do we have some confirmation method or a 'lock' that stops this from
 * happening again?"). The plan's own check (neutronRoute.ts hopJumpProblems) holds for the ship it was planned with;
 * these hold the route to the ship flown and to the game's own plot.
 *
 * - The range: a route is planned for a range. When the ship's own (neutronShip.ts: a full tank, the hold as it is)
 *   falls more than half the margin its supercharges are planned with ({@link rangeDrop}) under it after a Loadout, Cargo or FSDJump line (cargo taken on, a module
 *   changed, another ship), the HUD says so and the route is planned again from here with the ship's range. A range
 *   that grows changes nothing: the route is still flyable.
 * - The game's plot: when he plots on a stop to the next one (NavRoute.json from here to it), the game's jumps against
 *   the plan's. More than planned: the HUD says so until the next jump. A supercharged hop is compared only once the
 *   FSD is supercharged (JetConeBoost since the last jump): before it the game plots without the supercharge. A planned
 *   FSD injection may not be made yet: one jump more is allowed there.
 */
import type { JournalLine } from "../shared/types.js";
import { LAW_MARGIN, rangeText, SUPERCHARGE_MARGIN } from "../shared/jumpRange.js";
import type { Here, LiveHop, NeutronLive } from "./neutronLive.js";
import type { NeutronReplanner } from "./neutronReplan.js";
import type { NavRouteWaypointDTO } from "./navRouteFuel.js";

/** The lines after which the ship's range is looked at again. */
export const RANGE_EVENTS: ReadonlySet<string> = new Set(["Loadout", "Cargo", "FSDJump"]);
/** How far the ship's range may be under the route's before it re-plots: half the margin its supercharges were planned with. */
export const rangeDrop = (exact: boolean): number => (exact ? LAW_MARGIN : SUPERCHARGE_MARGIN) / 2;

/** The HUD's reason for the re-plot. */
export function rangeWhy(plannedLy: number, nowLy: number): string {
  return `jump range now ${rangeText(nowLy)} ly, the route was planned for ${rangeText(plannedLy)} ly`;
}

export interface JumpGuardDeps {
  neutronLive: Pick<NeutronLive, "active" | "follows" | "remaining" | "setRange" | "position" | "setPlotCheck">;
  replanner: Pick<NeutronReplanner, "replan">;
  shipHere: () => Here;
  /** The system the ship is in (id64), when known. */
  currentAddress: () => number | null;
  /** The ship's unboosted range with a full tank and the hold as it is (neutronShip.ts), or null. */
  shipRangeLy: () => number | null;
  /** The drive's own law gives that range: routes are planned closer to it (shared/jumpRange.ts). */
  exactRange?: () => boolean;
  /** The game's plotted route as the store holds it (NavRoute.json, when it agrees with the last FSDTarget). */
  navRoute: () => readonly NavRouteWaypointDTO[] | null;
}

export interface JumpGuard {
  /** Every live journal line, after the store applied it and the route saw an FSDJump (neutronLive.onJump). */
  onLine(line: JournalLine): void;
}

const SAME_PLACE_LY = 0.1;

/** The plotted route's last system is this stop: its address, else its name, else its place. */
function isStop(w: NavRouteWaypointDTO, h: LiveHop): boolean {
  if (h.address != null) return w.systemAddress === h.address;
  if (w.starSystem.toLowerCase() === h.name.toLowerCase()) return true;
  const [x, y, z] = w.starPos;
  return Math.abs(x - h.x) < SAME_PLACE_LY && Math.abs(y - h.y) < SAME_PLACE_LY && Math.abs(z - h.z) < SAME_PLACE_LY;
}

export function createJumpGuard(deps: JumpGuardDeps): JumpGuard {
  let supercharged = false;

  const checkRange = (): void => {
    const plan = deps.neutronLive.remaining();
    const now = deps.shipRangeLy();
    if (!plan || now == null || !(now >= 5) || plan.rangeLy <= now * (1 + rangeDrop(deps.exactRange?.() ?? false))) return;
    deps.neutronLive.setRange(now);
    // Again after a re-plot already running: that one plans with the old range.
    void deps.replanner.replan({ why: rangeWhy(plan.rangeLy, now), again: true });
  };

  const checkPlot = (): void => {
    const here = deps.shipHere();
    const pos = deps.neutronLive.position(here);
    // Between two stops the plan has no count from here.
    if (!pos?.onStop || !pos.next) return;
    const route = deps.navRoute();
    if (!route || route.length < 2) return;
    const first = route[0]!;
    const address = deps.currentAddress();
    // A route plotted from somewhere else (the file of an older plot): its count is not from here.
    const fromHere =
      address != null ? first.systemAddress === address : here.name != null && first.starSystem.toLowerCase() === here.name.toLowerCase();
    if (!fromHere || !isStop(route[route.length - 1]!, pos.next)) return;
    const next = pos.next;
    if (next.boosted && !supercharged) return;
    const game = route.length - 1;
    const allowed = next.jumps + (next.inject ? 1 : 0);
    deps.neutronLive.setPlotCheck(game > allowed ? { name: next.name, game, planned: next.jumps } : null);
  };

  return {
    onLine(line) {
      const event = typeof line.event === "string" ? line.event : "";
      if (event === "JetConeBoost") supercharged = true;
      else if (event === "FSDJump") supercharged = false;
      if (!deps.neutronLive.active() || deps.neutronLive.follows() !== "ship") return;
      if (RANGE_EVENTS.has(event)) checkRange();
      if (event === "NavRoute" || event === "FSDTarget") checkPlot();
    },
  };
}
