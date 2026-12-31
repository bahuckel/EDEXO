/**
 * The bodies of a snapshot in the order picked under "BODY" (shared/bodySort.ts), for every window and the HUD alike.
 *
 * Bodies keep the place they came in with while a system is on show; new ones go behind them. A sorted order is made
 * anew on a jump, a landing, a new body, another choice, a figure that moved or a new route, and never on an ordinary
 * push: tabs do not move under the cursor while the ship flies.
 */
import type { AppSnapshot, BodyComputed } from "../shared/types.js";
import {
  bodyExpectedCredits,
  bodyProfitValue,
  bodyTabSections,
  sortBodies,
  type BodyRouteSettings,
  type BodySortMode,
} from "../shared/bodySort.js";
import { exoFilterView, matchesFirst } from "../shared/exoFilter.js";

/** Scans come in bursts: the route is planned again once they have settled. */
const SETTLE_MS = 400;
/** The tabs open without the route when it takes longer (a system looked up elsewhere first). */
const WAIT_MS = 1500;
const NONE: readonly string[] = [];

export interface BodyOrderDeps {
  sort: () => BodySortMode | null;
  route: () => BodyRouteSettings;
  /** The body ids of the Scan route's stops, in its order. */
  plan: (addr: number, name: string, route: BodyRouteSettings) => Promise<readonly number[]>;
  /** The order changed on its own: a route has come in. */
  moved: () => void;
}

export interface BodyOrder {
  /** Puts the snapshot's bodies in order, and with them the tab strip's order for the HUD (`uiBodyOrder`). */
  apply: (snap: AppSnapshot) => void;
}

/** The order the bodies came in: from anew in another system, else what is still there, then the new ones by body number. */
export function arrivalOrder(before: readonly string[], bodies: readonly BodyComputed[], newSystem: boolean): string[] {
  if (newSystem || !before.length) return bodies.map((b) => b.state.key);
  const here = new Set(bodies.map((b) => b.state.key));
  const kept = before.filter((k) => here.has(k));
  const had = new Set(kept);
  const added = bodies.filter((b) => !had.has(b.state.key)).sort((a, b) => a.state.bodyId - b.state.bodyId);
  return [...kept, ...added.map((b) => b.state.key)];
}

const inOrder = (bodies: readonly BodyComputed[], keys: readonly string[]): BodyComputed[] => {
  const by = new Map(bodies.map((b) => [b.state.key, b]));
  return keys.flatMap((k) => by.get(k) ?? []);
};

/** Everything here that moves a stop: where the ship is, the bodies scanned and mapped, what is left to sample. */
function routeRev(snap: AppSnapshot, route: BodyRouteSettings, addr: number, name: string): string {
  const map = snap.systemMap;
  return JSON.stringify([
    addr,
    name,
    [route.minDssCr, route.bioMinCr, route.codexOn, route.skips.find(([a]) => a === String(addr))?.[1]],
    snap.shipProximity?.originBodyKey,
    map && [Object.keys(map.detailsByBodyId).length, Math.round(map.journalExplorationSaleCreditsFocused)],
    snap.bodies.map((b) => [b.state.key, Math.round(bodyExpectedCredits(b)), b.matches.filter((m) => m.organicAnalysisComplete).length]),
  ]);
}

export function createBodyOrder(deps: BodyOrderDeps): BodyOrder {
  let system: number | null = null;
  let arrived: string[] = [];
  let held: { sig: string; keys: string[] } | null = null;

  let stops: { addr: number; keys: readonly string[] } | null = null;
  let asked = "";
  let asking = 0;
  let soon: ReturnType<typeof setTimeout> | undefined;
  let late: ReturnType<typeof setTimeout> | undefined;

  function noRoute(): void {
    clearTimeout(soon);
    clearTimeout(late);
    asking++;
    asked = "";
    stops = null;
  }

  /** The route's stops here as last planned, and whether the first plan for this system is still out. */
  function routeHere(snap: AppSnapshot, addr: number): { keys: readonly string[]; waiting: boolean } {
    const route = deps.route();
    const name = (snap.viewingSystemAddress != null ? snap.viewingSystemName : snap.currentSystem) ?? "";
    const known = () => stops?.addr === addr;
    const rev = routeRev(snap, route, addr, name);
    if (rev !== asked) {
      asked = rev;
      const mine = ++asking;
      const settle = (keys: readonly string[] | null) => {
        if (mine !== asking) return;
        // Without an answer the order there was stays; with none the bodies are in system order.
        if (keys || !known()) stops = { addr, keys: keys ?? NONE };
        clearTimeout(late);
        deps.moved();
      };
      clearTimeout(soon);
      clearTimeout(late);
      soon = setTimeout(
        () =>
          void deps.plan(addr, name, route).then(
            (ids) => settle(ids.map((id) => `${addr}:${id}`)),
            () => settle(null),
          ),
        known() ? SETTLE_MS : 0,
      );
      soon.unref?.();
      if (!known()) {
        late = setTimeout(() => {
          stops = { addr, keys: NONE };
          deps.moved();
        }, WAIT_MS);
        late.unref?.();
      }
    }
    return { keys: known() ? stops!.keys : NONE, waiting: !known() };
  }

  return {
    apply(snap) {
      // While the journals load there are no bodies: what was held stays for when they are back.
      if (snap.journalBoot) return;
      const focus = snap.viewingSystemAddress ?? snap.currentSystemAddress ?? null;
      const mode = deps.sort() ?? "system";
      arrived = arrivalOrder(arrived, snap.bodies, focus !== system);
      system = focus;
      const bodies = inOrder(snap.bodies, arrived);

      let route: readonly string[] = NONE;
      // One body with life still has a place among the "+ Notable" tabs; nothing waits for that one.
      const notable = bodies.length === 1 && snap.notableBodies.some((n) => `${n.systemAddress}:${n.bodyId}` !== bodies[0]!.state.key);
      if (mode === "route" && focus != null && (bodies.length > 1 || notable)) {
        const { keys, waiting } = routeHere(snap, focus);
        snap.bodyRoute = { keys, waiting: waiting && !notable };
        route = keys;
      } else noRoute();

      if (mode === "system") held = null;
      else {
        const figure = mode === "profit" ? bodyProfitValue : mode === "expected" ? bodyExpectedCredits : null;
        const sig = JSON.stringify([
          mode,
          focus,
          snap.shipProximity?.originBodyKey,
          [...arrived].sort(),
          figure && bodies.map((b) => [b.state.key, Math.round(figure(b))]),
          route,
        ]);
        if (held?.sig !== sig) held = { sig, keys: sortBodies(bodies, mode, snap.shipProximity, route).map((b) => b.state.key) };
      }
      snap.bodies = held ? inOrder(bodies, held.keys) : bodies;

      const matching = new Set(snap.bodies.filter((b) => exoFilterView(b, snap.exoFilter).match).map((b) => b.state.key));
      snap.uiBodyOrder = bodyTabSections(matchesFirst(snap.bodies, snap.exoFilter), mode, snap.systemMap, matching)
        .flatMap((s) => s.hostCards.flat())
        .map((b) => b.state.key);
    },
  };
}
