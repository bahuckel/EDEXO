/**
 * The HUD's jump view (owner 2026-12-10: "during jump 'loading' on HUD ... The HUD discovery scanner shows hexagon with
 * dancing triangles in it with text 'Hyperspace jump in progress...' The jump distance and fuel used on two rows on
 * the right"): the jump under way (GameStateStore.hyperspaceJump, StartJump → FSDJump), its length and its fuel.
 *
 * The length: from where the ship left (its position is still the old system's until FSDJump) to the target's position
 * in NavRoute.json, kept from the jump's start (owner 2026-12-11: the numbers turned to dashes 2-3 s into the jump: on a
 * one-jump route the game writes NavRouteClear and empties the file ~6 s after StartJump); a target off the plotted
 * route has no known position, so no length. The fuel: the drive's law at
 * the ship's mass now (shared/fsdFuel.ts fuelForJump), an estimate; FSDJump's own FuelUsed ends the view. Checked on
 * his 7,319 journal jumps: |error| median 0.0 %, 99 % within 0.3 % (the one miss a taxi, whose fuel is not his).
 */
import type { GameStateStore } from "./gameState.js";
import type { AppSnapshot } from "../shared/types.js";
import { distanceLy3d } from "./navRouteFuel.js";
import { fsdFuelModel, fuelForJump } from "../shared/fsdFuel.js";

/** A jump older than this lost its FSDJump (the game closed mid-jump): not shown. */
const STALE_MS = 3 * 60_000;

export function hyperspaceJumpView(store: GameStateStore, nowMs = Date.now()): NonNullable<AppSnapshot["hyperspaceJump"]> | null {
  const j = store.hyperspaceJump;
  if (!j) return null;
  const at = Date.parse(j.at);
  if (Number.isFinite(at) && nowMs - at > STALE_MS) return null;
  const from = store.commanderPos;
  const hop = (store.liveNavRoute ?? []).find((w) => (j.systemAddress ? w.systemAddress === j.systemAddress : w.starSystem === j.starSystem));
  // The route read after StartJump (a journal replayed before the file) also fills the kept place.
  if (hop && !j.targetPos) j.targetPos = [hop.starPos[0], hop.starPos[1], hop.starPos[2]];
  const target = hop?.starPos ?? j.targetPos ?? null;
  const ly = from && target ? distanceLy3d([from.x, from.y, from.z], target) : null;
  const model = fsdFuelModel(store.fsdFuel);
  // A supercharged jump (neutron ×4, white dwarf ×1.5) burns fuel for its length over the boost: without this 190 of
  // his 7,319 jumps were off by up to ~90× (docs/perf/1.4.6/jump_fuel_check.ts). The boost is cleared by FSDJump.
  const boost = store.jetConeBoost != null && store.jetConeBoost > 1 ? store.jetConeBoost : 1;
  const fuelT =
    ly != null && ly > 0 && model && !j.taxi ? fuelForJump(model, ly / boost, j.fuelT0 ?? store.liveStatusFuelMainT ?? 0, j.cargoT0 ?? store.liveStatusCargoT ?? 0) : null;
  return {
    starSystem: j.starSystem,
    starClass: j.starClass,
    at: j.at,
    distanceLy: ly != null ? Math.round(ly * 100) / 100 : null,
    // Four places: a short boxel hop takes a few thousandths of a tonne (0.0021 t for 3.3 ly, his journal 2026-12-10).
    fuelT: fuelT != null && Number.isFinite(fuelT) ? Math.round(fuelT * 1e4) / 1e4 : null,
  };
}
