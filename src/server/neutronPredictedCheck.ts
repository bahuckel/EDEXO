/**
 * A predicted neutron star on the route being flown, checked against the game (owner, 2026-11-29: "if plotted to it
 * and logs show its not a neutron, it should notify in HUD and recalculate the jumps automatically"). The game names
 * a system's star class as soon as he targets it in the galaxy map (FSDTarget) and again at the jump's countdown
 * (StartJump), so a wrong prediction is caught before the jump, not after it: the HUD says so, the system is left
 * out, and the route is planned again from where the ship is. Every check is logged (neutronCheckLog.ts), right or
 * wrong; "Wrong" in the drawer does the same for a stop he knows is not one.
 */
import type { JournalLine } from "../shared/types.js";
import type { NeutronLive } from "./neutronLive.js";
import type { NeutronReplanner } from "./neutronReplan.js";
import { logNeutronCheck, type NeutronCheckRecord } from "./neutronCheckLog.js";

export interface PredictedCheckDeps {
  neutronLive: Pick<NeutronLive, "active" | "checkStar" | "flagWrong">;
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
  if (!checked.neutron) void deps.replanner.replan({ why: notNeutronWhy(checked.hop.name, line.StarClass) });
  return true;
}

/** "Wrong" in the drawer: a predicted stop ahead he knows is not a neutron star. False: no such stop. */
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
  void deps.replanner.replan({ why: notNeutronWhy(hop.name, null) });
  return true;
}
