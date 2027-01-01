/**
 * Off the route (owner, 2026-10-13: "always taking into consideration your current location"): planned again from
 * where the ship is to the stops not reached yet, with the ship as the journals know it now. One at a time; the
 * HUD says "re-plotting" meanwhile, and the new next stop goes to the clipboard.
 *
 * Moved out of edexoBootstrap.ts (audit 2026-10-22), with two fixes. A missing or unreadable neutron index returned
 * after the busy flag was set and before the try that clears it, so re-plotting never ran again until a restart,
 * even once the commander had downloaded the index: the flag is now set only once the index is in hand, and
 * everything after it sits in the try. And a re-plot that landed left the route's "re-plotting" mark on (below).
 */
import type { GameStateStore } from "./gameState.js";
import { touchGalaxyMemory } from "./galaxyMemory.js";
import { onJournalReread } from "./journalTap.js";
import type { NeutronIndex } from "./neutronIndex.js";
import { loadNeutronIndex } from "./neutronIndex.js";
import { newerNeutrons } from "./newerNeutrons.js";
import { parseLiveHops, type Here, type LiveHop, type NeutronLive } from "./neutronLive.js";
import { applyJumponium, inTonnes, planNeutronRoute } from "./neutronRoute.js";
import { plannerIndex } from "./predictedNeutrons.js";
import { jumpTonnes, lawFor, neutronShip } from "./neutronShip.js";
import { recipeFor } from "../shared/jumponium.js";

type ReplanOpts = { why?: string; fuelT?: number; again?: boolean };

/** Refining time for a re-plot (ms). */
const REPLAN_REFINE_MS = 700;

export interface NeutronReplanner {
  /**
   * `why`: the HUD's reason when it is not the ship leaving the route; `fuelT`: the tank to plan from, when the caller
   * read it from the journal line (neutronFuelWatch.ts), else the ship's as the store has it; `again`: asked while a
   * re-plot runs, run once more after it (the route's range fell meanwhile: the running one plans with the old one).
   */
  replan(opts?: ReplanOpts): Promise<void>;
}

export function createNeutronReplanner(deps: {
  store: GameStateStore;
  neutronLive: NeutronLive;
  push: () => void;
  shipHere: () => Here;
  /** Tests stub the index and the planner; the app uses the real ones. */
  loadIndex?: () => (Pick<NeutronIndex, "within" | "nameOf"> & Partial<Pick<NeutronIndex, "sectorIds">>) | null;
  planRoute?: typeof planNeutronRoute;
  /** The known and predicted neutron stars a plan goes by (server/predictedNeutrons.ts); tests stub it. */
  plannerIndexFor?: typeof plannerIndex;
}): NeutronReplanner {
  const { store, neutronLive, push, shipHere } = deps;
  const loadIndex = deps.loadIndex ?? loadNeutronIndex;
  const planRoute = deps.planRoute ?? planNeutronRoute;
  const indexFor = deps.plannerIndexFor ?? plannerIndex;
  /*
    One re-plot at a time, whatever the route does meanwhile (review 1.2.16): Stop cleared the route's own flag while
    a search still ran, so a second one could start; and one that finished after a new route was started replaced
    the new route — it lands only if the route is still the one it was asked for (its version).
  */
  let busy = false;
  let queued: ReplanOpts | null = null;
  const replan = async (opts: ReplanOpts = {}): Promise<void> => {
    if (busy) {
      if (opts.again) queued = opts;
      return;
    }
    const here = shipHere();
    const left = neutronLive.remaining();
    if (!here.pos || !left) return;
    let version = neutronLive.version();
    touchGalaxyMemory();
    let index;
    try {
      index = loadIndex();
    } catch {
      index = null;
    }
    // Options → Star predictions "None" (owner 2026-12-01) also holds for the re-plots of a route planned with them
    // (review R12): only the known neutron stars then.
    const predicted = store.starPredictions === "off" ? null : (left.predicted ?? null);
    // Planned with predicted neutron stars: the facts table alone will do (predictedNeutrons.ts).
    if (!index && !predicted) return;
    // Nothing above awaits, so a second call cannot slip in between the check and this.
    busy = true;
    try {
      const s = neutronShip(store);
      const jumpsPerTank = s.jumpsPerTank ?? 4;
      const fuelNowT = opts.fuelT ?? s.fuelNowT;
      const jumpsNow =
        opts.fuelT != null && s.fuelPerJumpT ? Math.floor(opts.fuelT / s.fuelPerJumpT + 1e-9) : s.jumpsNow;
      neutronLive.setReplanning(true, opts.why ?? null);
      push();
      const waypoints = [{ name: here.name ?? "Your ship", ...here.pos }, ...left.targets];
      // In flight nothing is waited for: the newer stars kept from the plan, or from flights before.
      const newer = await newerNeutrons.along(index, waypoints, 0);
      // The predicted ones along the way, less the systems this route found not to be neutron stars.
      const idx = indexFor(index, {
        rangeLy: left.rangeLy ?? s.rangeLy ?? 50,
        boost: left.boost ?? s.boostFactor ?? 4,
        predicted,
        notNeutron: neutronLive.notNeutron(),
        newer,
      });
      if (!idx) return;
      const route = await planRoute(
        idx.index,
        waypoints,
        {
          // The range the route was planned with (he may have typed one for another ship), else the journals'.
          rangeLy: left.rangeLy ?? s.rangeLy,
          rangeByFuel: s.rangeByFuel,
          halfTank: left.halfTank === true,
          reserve: left.reserve ?? 0,
          boost: left.boost ?? s.boostFactor,
          jumpsPerTank,
          jumpsNow: Math.min(jumpsPerTank, Math.max(0, jumpsNow ?? jumpsPerTank)),
          fsdHealth: s.fsdHealth,
          wearPerBoost: s.wearPerBoost,
          law: lawFor(store, left.rangeLy ?? s.rangeLy),
          fuelNowT,
        },
        // In flight: the next stop on the HUD within a second, not the three a plan in the drawer takes.
        REPLAN_REFINE_MS,
      );
      // Planned with FSD injections: the re-plot keeps them (shared/jumponium.ts).
      const planned = left.useJumponium
        ? applyJumponium(
            route,
            left.rangeLy ?? s.rangeLy ?? 50,
            left.boost ?? s.boostFactor ?? 4,
            (t) => recipeFor(store.jumponium, t),
            store.jumponium?.raw ?? null,
          ).route
        : route;
      const hops = parseLiveHops(inTonnes(planned.hops, jumpTonnes(store, left.rangeLy ?? s.rangeLy)));
      /*
        No fuel-safe neutron way from here (a refuel missed, a guild mate 2026-11-08): the planner's answer is the
        game's plot to the destination, which replaced the stops ahead, put the destination on the clipboard and never
        re-plotted again. The route stays and the HUD says to scoop a star: the fuel watch re-plots once he has.
        A later leg with no way (less fuel at its destination than the route had planned) keeps the route's own stops
        from that destination on; the fuel watch re-plots there, and says to scoop then if it must.
      */
      const flown = neutronLive.hops();
      const at = neutronLive.position(here)?.at ?? 0;
      const ahead = legsOf(flown?.slice(at + 1) ?? []);
      const lost = route.unsafeLegs.find((w) => ahead[w - 1]?.some((h) => h.kind === "neutron"));
      const current = neutronLive.active() && neutronLive.version() === version;
      if (lost === 1 && current) neutronLive.setNoFuelWay(true);
      else if (hops && current) {
        const next = lost
          ? [hops[0]!, ...legsOf(hops.slice(1)).slice(0, lost - 1).flat(), ...ahead.slice(lost - 1).flat()]
          : hops;
        neutronLive.replace(next, left.targets);
        /*
          replace() moves the version on, and the flag below was cleared only for the version asked for: after
          every re-plot that landed the HUD said "re-plotting" until the route ended, and offRoute() stayed false,
          so it never re-plotted again (audit 2026-10-22). The route it just put in is this re-plot's own.
        */
        version = neutronLive.version();
      }
    } catch (e) {
      console.warn("[edexo-compare] neutron re-plot failed:", e);
    } finally {
      busy = false;
      if (neutronLive.version() === version) neutronLive.setReplanning(false);
      touchGalaxyMemory();
      push();
      const next = queued;
      queued = null;
      if (next) void replan({ ...next, again: false });
    }
  };
  return { replan };
}

/**
 * Jumps made while EDEXO was closed never come as live lines, and the route went on asking for a stop long passed: each
 * time the journals were read, it is looked at from where the ship is now, as after a jump. Returns the unsubscribe.
 */
export function catchUpWithJournals(d: {
  neutronLive: NeutronLive;
  replanner: NeutronReplanner;
  shipHere: () => Here;
}): () => void {
  const live = d.neutronLive;
  return onJournalReread(() => {
    const here = d.shipHere();
    // Still at the stop reached last: a route that comes through here again later is not there yet.
    if (live.follows() !== "ship" || live.position(here)?.onStop) return;
    if (live.onJump(here) == null && live.offRoute(here)) void d.replanner.replan();
  });
}

/** The stops of each leg in turn: a leg ends at its destination's "waypoint" hop. */
function legsOf(hops: LiveHop[]): LiveHop[][] {
  const out: LiveHop[][] = [];
  let leg: LiveHop[] = [];
  for (const h of hops) {
    leg.push(h);
    if (h.kind === "waypoint") {
      out.push(leg);
      leg = [];
    }
  }
  if (leg.length) out.push(leg);
  return out;
}
