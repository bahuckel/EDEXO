/**
 * The neutron route planner (plan 8.3, owner 2026-10-13): from A through B, C … with supercharged jumps from neutron
 * star to neutron star, refuel stops, and the FSD's wear. No code or text from other planners; the mechanic is the
 * game's: at a neutron star the FSD supercharges, and the next jump reaches four times the range.
 *
 * Model, conservative where it has to guess:
 * - From a neutron star a jump of d ly costs 1 jump when d ≤ 4R (supercharged), else 1 + ⌈(d − 4R) / R⌉ (the
 *   supercharged jump, then the game's own plot for the rest). From anywhere else ⌈d / R⌉ normal jumps.
 * - Fuel is counted in jumps: a full tank does `jumpsPerTank` of the longest jumps the drive allows (each supercharged
 *   jump burns what the longest normal jump does), and the tank has `jumpsNow` left at the start.
 * - A refuel is a neutron star whose own system has a scoopable star (42 % of them: no extra jump); the plan goes by
 *   one before the tank would run dry and says "scoop here". Normal-jump stretches are not counted as scooping
 *   chances, though the game's plot may pass scoopable stars.
 * - Each supercharge wears the FSD by `wearPerBoost`; the plan marks the jump after which it is expected under 80 %.
 *
 * - The range grows as the tank empties (`rangeByFuel`): a hop goes by the fuel aboard where it starts; with
 *   `halfTank` a refuel stop may scoop to half a tank, not full, where the lighter ship gets further (Spansh's way).
 * - With the drive's own law (`law`, fsdDrives.ts) a supercharge spends what its distance takes at the mass aboard,
 *   not the most a jump can: counted at the most, the tank was planned up to 26 t emptier than it would be, and the
 *   lighter ship's range put 7 to 10 hops a route up to 3.7 ly past the true reach (a Caspian, x6, Sol to Colonia,
 *   Sagittarius A* and Beagle Point, 2026-10-30). Normal jumps still count at the most (the game picks their stars).
 *
 * - A neutron star that is a second star near arrival counts too (secondNeutrons.ts), at the cost of the flight to it.
 *
 * Search: weighted A* over (neutron star, jumps of fuel left), with neighbours cut to the ones that make progress
 * towards the leg's end (the best 32 by distance gained). A leg goes in one sweep with several ways side by side
 * (neutronLegBeam.ts), led by a map of where neutron stars are many or few (neutronDensity.ts), then is made shorter
 * stretch by stretch in the time left (neutronLegParts.ts); it hands the event loop back as it goes, so a plan across
 * sparse space (3 s) never stalls the app.
 */

export {
  assertHopsFit,
  hopJumpProblems,
  jumpsFrom,
  rangeAt,
  superchargeReach,
} from "./neutronRouteModel.js";
export type { DriveLaw, HopFuelT, HopJumpProblem, NeutronHop, NeutronRoute, NeutronShip } from "./neutronRouteModel.js";
export { planLeg, planNeutronRoute, replayOnLaw } from "./neutronRouteSearch.js";
export { applyJumponium, inTonnes, optimiseOrder, routeInjections } from "./neutronRouteExtras.js";
export type { JumpHop, JumponiumPlan } from "./neutronRouteExtras.js";
