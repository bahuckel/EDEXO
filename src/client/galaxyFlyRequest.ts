/**
 * Show a system or a body on the galaxy map from elsewhere (the Laboratory, the "show on map" buttons in the lists):
 * the map opens on it with its card filled in. Kept until the map takes it, since the map may not be mounted yet, and
 * announced for a map that already is (the expeditionFocus.ts pattern). A module of its own, so asking does not pull
 * the lazy map into the window.
 */
import { heldElsewhere, openScreen, tabStore } from "./tabs/tabStore";
import type { JumpRow } from "./galaxy3d/jumpRow";

export type GalaxyFly = JumpRow;

const GALAXY_FLY_EVENT = "edexo:galaxy-fly";
/** The same request to the map when its tab is in another window. */
const CHANNEL = "edexo-galaxy-fly";
let pending: GalaxyFly | null = null;

export function requestGalaxyFly(at: GalaxyFly): void {
  if (!tabStore.get().tabs.includes("galaxy") && heldElsewhere("galaxy") && typeof BroadcastChannel !== "undefined") {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage(at);
    ch.close();
  } else {
    pending = at;
    window.dispatchEvent(new CustomEvent(GALAXY_FLY_EVENT));
  }
  openScreen("galaxy");
}

function takeGalaxyFly(): GalaxyFly | null {
  const f = pending;
  pending = null;
  return f;
}

/** The map's side: `show` runs for a request waiting now and for every later one; returns the unsubscribe. */
export function onGalaxyFly(show: (at: GalaxyFly) => void): () => void {
  const take = () => {
    const at = takeGalaxyFly();
    if (at) show(at);
  };
  take();
  window.addEventListener(GALAXY_FLY_EVENT, take);
  const ch = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
  if (ch) ch.onmessage = (e: MessageEvent<GalaxyFly>) => show(e.data);
  return () => {
    window.removeEventListener(GALAXY_FLY_EVENT, take);
    ch?.close();
  };
}
