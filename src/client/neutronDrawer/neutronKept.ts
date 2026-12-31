/**
 * What the Neutron route drawer keeps while it is closed (NeutronDrawer.tsx): the stops, the ship's numbers, the
 * route and the plan in flight, and the hand-over from the Spansh drawer that fills them.
 */
import type { RouteDTO, Stop } from "./neutronTypes";

/*
  The plan, kept while another drawer is open (owner, 2026-10-28: "click on some other tab (i.e. Layers) … it forgets
  the whole route", its line still on the map): the map unmounts a drawer it is not showing, so the stops, the
  ship's numbers and the route live here, for as long as the window; its line and dots in galaxy3d/neutronMarks.ts.
*/
export const kept = {
  stops: [] as Stop[],
  range: "",
  tank: "",
  /** The range and jumps a tank last filled in from the ship: a field still holding them follows the ship. */
  rangeFromShip: null as string | null,
  tankFromShip: null as string | null,
  boostNow: null as number | null,
  optimise: false,
  route: null as RouteDTO | null,
  /** `route` is the one being flown ("Fly this route" from here): a re-plot or the end of it replaces it. */
  routeFlown: false,
  liveVersion: -1,
  /** The newest plan asked for, by any opening of the drawer: an older answer is stale. */
  planSeq: 0,
  /** The newest plan's request: a newer plan cancels it, so the server stops searching for it (review 2026-11-10 B13). */
  planAbort: null as AbortController | null,
  /** A plan still on its way, for a drawer opened while it runs. */
  inFlight: null as Promise<RouteDTO | null> | null,
  /** The first stop handed over (handToNeutron), until the ship's system is known: dropped when the ship is there. */
  handedStart: null as string | null,
  /** Predicted stops he marked "Real neutron" ✓ (true) or ✗ (false), by address; the ✗ ones are left out of plans. */
  verdicts: new Map<number, boolean>(),
};

/**
 * A route's ends handed over from the Spansh drawer (review P12, 2026-11-05: "Open in Neutron tab" instead of adding
 * them again by hand): they replace the stops and the plan shown; the start is dropped once the ship turns out to be
 * there (the plan starts from the ship). A plan still running for the stops before is stale.
 */
export function handToNeutron(ends: Stop[]): void {
  kept.planSeq++;
  kept.planAbort?.abort();
  kept.stops = ends;
  kept.route = null;
  kept.routeFlown = false;
  kept.handedStart = ends.length > 1 ? ends[0]!.name : null;
}
