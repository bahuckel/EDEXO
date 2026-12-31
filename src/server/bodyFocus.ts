/**
 * Which body the HUD's species list is about, with or without the Compare window.
 *
 * Compare used to be the only one to open a body after a scan, a mapping or a jump, so with only the launcher running the
 * list stayed empty, and a body of the system before went on standing in the way of the one landed on. The server now
 * picks by the same rule as Compare's tabs (shared/bodyPick.ts). A page that is open tells its own pick as before, and
 * the server leaves that one alone.
 */
import { bodyKey } from "../shared/bodyKey.js";
import { pickBodyTab, stepBodyTab } from "../shared/bodyPick.js";
import { exoFilterView, matchesFirst } from "../shared/exoFilter.js";
import type { AppSnapshot } from "../shared/types.js";
import { computeBody } from "./bodyComputeCore.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "./speciesDb.js";
import { bodyIsHere, resolveExoOverlayFocusBodyKey } from "./gameStateBodyViews.js";
import type { GameStateStore } from "./gameState.js";

const matchingOf = (snap: AppSnapshot): Set<string> =>
  new Set(snap.bodies.filter((b) => exoFilterView(b, snap.exoFilter).match).map((b) => b.state.key));

/** Opens a body where none of this system is open, and what a landing or a finished mapping asks for. */
export function settleBodyFocus(store: GameStateStore, snap: AppSnapshot): void {
  if (snap.journalBoot) return;
  const matching = matchingOf(snap);
  const asked = snap.uiAutoSelectBodyKey;
  // A target or a notice's Show has opened its body already; a landing or a mapping leaves out what the filter hides.
  if (asked && !snap.uiAutoSelectByHand && (matching.has(asked) || !matching.size)) {
    store.uiSelectedBodyKey = asked;
    store.uiSelectedByHand = false;
    store.targetLeads = false;
  }
  const open = bodyIsHere(store, store.uiSelectedBodyKey) ? store.uiSelectedBodyKey : null;
  const keys = matchesFirst(snap.bodies, snap.exoFilter).map((b) => b.state.key);
  // A body without life that he landed on, targeted or opened stays; so does nothing at all until the route is in.
  if (!(open && !keys.includes(open)) && !snap.bodyRoute?.waiting) {
    const dest = store.statusDestination;
    const destKey = dest ? bodyKey(dest.systemAddress, dest.bodyId) : null;
    const next = pickBodyTab(keys, open, snap.shipProximity?.originBodyKey ?? null, destKey, {
      matching,
      byHand: store.uiSelectedByHand ? open : store.targetLeads ? destKey : null,
    });
    if (next !== store.uiSelectedBodyKey) {
      store.uiSelectedBodyKey = next;
      store.uiSelectedByHand = false;
    }
  }
  tell(store, snap);
}

/** The snapshot was built before the pick: its fields about the open body, again. */
function tell(store: GameStateStore, snap: AppSnapshot): void {
  snap.uiSelectedBodyKey = store.uiSelectedBodyKey;
  snap.targetLeads = store.targetLeads;
  const key = resolveExoOverlayFocusBodyKey(store);
  if (key === snap.exoOverlayFocusBodyKey) return;
  snap.exoOverlayFocusBodyKey = key;
  const listed = key === null || snap.bodies.some((b) => b.state.key === key);
  snap.exoOverlayFocusBody = listed ? null : computeBody(store.bodies.get(key)!, getCachedSpeciesDatabase(), getCachedPrices(), store);
}

/** The next or previous tab, as Compare would open it. */
export function stepBodyFocus(store: GameStateStore, snap: AppSnapshot, dir: number): boolean {
  const next = stepBodyTab(snap.uiBodyOrder ?? [], store.uiSelectedBodyKey, dir, matchingOf(snap));
  return next !== null && store.setUiSelectedBodyKeyFromClient(next);
}

/** How long a page has to say which body a key opened. */
const PAGE_ANSWERS_MS = 250;

export interface BodyKeys {
  /** A body key was pressed; `pages`: how many it was passed on to. */
  pressed: (dir: number, pages: number) => void;
  /** A page has told which body is open. */
  answered: () => void;
}

/** The body keys with Compare closed. A second screen gets them too and opens nothing, so an answer counts, not a page. */
export function createBodyKeys(step: (dir: number) => void, waitMs = PAGE_ANSWERS_MS): BodyKeys {
  let answers = 0;
  return {
    pressed(dir, pages) {
      if (!pages) return step(dir);
      const before = answers;
      setTimeout(() => answers === before && step(dir), waitMs).unref?.();
    },
    answered: () => void answers++,
  };
}
