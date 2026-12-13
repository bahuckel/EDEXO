/**
 * Show a Laboratory body on the galaxy map from elsewhere (1.4.7: the Laboratory moved into the Engineering tab, owner
 * 2026-12-13 "Fold into Engineering"; a body picked there opens the map on it, its card filled in). Kept until the map
 * takes it, since the map may not be mounted yet, and announced for a map that already is (the expeditionFocus.ts
 * pattern). A module of its own, so asking does not pull the lazy map into the window.
 */
import { tabStore } from "./tabs/tabStore";
import type { JumpRow } from "./galaxy3d/jumpRow";

export type GalaxyFly = JumpRow;

export const GALAXY_FLY_EVENT = "edexo:galaxy-fly";
let pending: GalaxyFly | null = null;

export function requestGalaxyFly(at: GalaxyFly): void {
  pending = at;
  window.dispatchEvent(new CustomEvent(GALAXY_FLY_EVENT));
  tabStore.open("galaxy");
}

export function takeGalaxyFly(): GalaxyFly | null {
  const f = pending;
  pending = null;
  return f;
}
