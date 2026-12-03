/**
 * A predicted neutron star on the route being flown, checked against the game (owner, 2026-11-29: "if plotted to it
 * and logs show its not a neutron, it should notify in HUD and recalculate the jumps automatically"). The game names
 * a system's star class as soon as he targets it in the galaxy map (FSDTarget) and again at the jump's countdown
 * (StartJump), so a wrong prediction is caught before the jump, not after it: the HUD says so, the system is left
 * out, and the route is planned again from where the ship is. Every check is logged (neutronCheckLog.ts), right or
 * wrong; "Real neutron: ✓ ✗" in the drawer (owner, 2026-11-30) does the same for a stop he has checked himself.
 */
import type { JournalLine } from "../shared/types.js";
import type { NeutronLive } from "./neutronLive.js";
import type { NeutronReplanner } from "./neutronReplan.js";
import { logNeutronCheck, type NeutronCheckRecord } from "./neutronCheckLog.js";

export interface PredictedCheckDeps {
  neutronLive: Pick<NeutronLive, "active" | "checkStar" | "flagWrong" | "confirm">;
  replanner: Pick<NeutronReplanner, "replan">;
  log?: (rec: Omit<NeutronCheckRecord, "at">) => boolean;
}

/** The HUD's reason for the re-plot. */
export function notNeutronWhy(name: string, starClass: string | null): string {
  return starClass
    ? `${name} is not a neutron star (class ${starClass}): plotting again without it`
    : `${name} flagged as not a neutron star: plotting again without it`;
}

/** One live journal line: a FSDTarget or hyperspace StartJump naming a predicted stop's star class. True when it checked one. */
export function onPredictedStarLine(line: JournalLine, deps: PredictedCheckDeps): boolean {
  const event = line.event;
  const jump = event === "StartJump" && line.JumpType === "Hyperspace";
  if ((event !== "FSDTarget" && !jump) || typeof line.StarClass !== "string" || !deps.neutronLive.active()) return false;
  const name = typeof line.Name === "string" ? line.Name : typeof line.StarSystem === "string" ? line.StarSystem : null;
  const address = typeof line.SystemAddress === "number" ? line.SystemAddress : null;
  const checked = deps.neutronLive.checkStar({ address, name }, line.StarClass);
  if (!checked) return false;
  (deps.log ?? logNeutronCheck)({
    system: checked.hop.name,
    address: checked.hop.address ?? address,
    chance: checked.hop.chance ?? 0,
    neutron: checked.neutron,
    starClass: line.StarClass,
    source: jump ? "StartJump" : "FSDTarget",
  });
  // `again`: a re-plot already running took the old list of systems to leave out; this one must still run (review R10).
  if (!checked.neutron) void deps.replanner.replan({ why: notNeutronWhy(checked.hop.name, line.StarClass), again: true });
  return true;
}

/** ✗ in the drawer: a predicted stop ahead he knows is not a neutron star. False: no such stop. */
export function flagPredictedStop(address: number, deps: PredictedCheckDeps): boolean {
  const hop = deps.neutronLive.flagWrong(address);
  if (!hop) return false;
  (deps.log ?? logNeutronCheck)({
    system: hop.name,
    address,
    chance: hop.chance ?? 0,
    neutron: false,
    starClass: null,
    source: "flag",
  });
  void deps.replanner.replan({ why: notNeutronWhy(hop.name, null), again: true });
  return true;
}

/**
 * His verdict on a predicted stop, from the drawer's "Real neutron: ✓ ✗" (owner, 2026-11-30): logged either way. On the
 * route being flown, ✗ leaves the system out and plans again from where the ship is, ✓ marks it checked; on a plan
 * not flown the drawer plans again itself, with the system left out. `flown`: the route being flown took it.
 */
export function predictedVerdict(
  v: { address: number; system: string; chance: number; neutron: boolean },
  deps: PredictedCheckDeps,
): { flown: boolean } {
  if (!v.neutron) {
    if (flagPredictedStop(v.address, deps)) return { flown: true };
  } else {
    const hop = deps.neutronLive.confirm(v.address);
    if (hop) {
      (deps.log ?? logNeutronCheck)({ system: hop.name, address: v.address, chance: hop.chance ?? v.chance, neutron: true, starClass: null, source: "flag" });
      return { flown: true };
    }
  }
  (deps.log ?? logNeutronCheck)({ system: v.system, address: v.address, chance: v.chance, neutron: v.neutron, starClass: null, source: "flag" });
  return { flown: false };
}
