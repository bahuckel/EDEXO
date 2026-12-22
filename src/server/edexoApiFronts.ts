/**
 * How whole EDEXO-API's data is, front by front (Fable review 2026-12-11 §1.5, owner "proceed with the plan"): the
 * service says it on /v1/health (`fronts`, set by hand on the NAS), EDEXO reads it when it checks the service.
 *
 * - "whole": EDEXO-API first, its answer final (the owner's rule of 2026-12-10).
 * - "basic" (bodies): EDEXO-API first; for a system the user opens, the fields it does not keep yet (orbits, star
 *   subclass and luminosity, materials ...) are filled from Spansh in the background while Options allows Spansh.
 * - "thin": both are asked and the answers merged (Find Tritium: the nearest of both lists).
 * - "off": not asked of EDEXO-API at all.
 * A service that names no fronts (older than this) gets the defaults below, the review's table A2.
 */
export type ApiFront = "systems" | "bodies" | "names" | "boxels" | "species" | "known" | "hotspots" | "markets" | "ages" | "honk";
export type FrontState = "whole" | "basic" | "thin" | "off";

export const API_FRONTS: readonly ApiFront[] = ["systems", "bodies", "names", "boxels", "species", "known", "hotspots", "markets", "ages", "honk"];
const STATES: readonly FrontState[] = ["whole", "basic", "thin", "off"];

/** The review's table A2 (2026-12-11): what the service's data covers today. */
export const DEFAULT_FRONTS: Readonly<Record<ApiFront, FrontState>> = {
  systems: "whole",
  bodies: "basic",
  names: "whole",
  boxels: "whole",
  species: "whole",
  known: "whole",
  hotspots: "thin",
  markets: "thin",
  ages: "thin",
  honk: "thin",
};

/**
 * Each watched service's own word (2026-12-12): the public one and, in the owner's exe, his local one. Kept apart so a
 * failed check of one cannot wipe what the other said: the owner-tools exe checks the (stopped) local service every
 * 30 s, and that used to put the defaults back over the NAS's fronts each time. The local one wins while it answers
 * (it is the one asked then); with neither, the defaults.
 */
export type FrontsSource = "public" | "local";
const bySource: Record<FrontsSource, Record<ApiFront, FrontState> | null> = { public: null, local: null };
/**
 * Whether each service's galaxy search has the first-footfall flags (/v1/health `galaxy.flags`; `galaxy` is null where
 * the service has no galaxy file): the Expedition drawer's "Known bodies" mode is offered only then (1.4.7). The NAS
 * runs without a galaxy file today, so the mode stays hidden there until the owner switches it on.
 */
const footfallBySource: Record<FrontsSource, boolean> = { public: false, local: false };

function active(): Readonly<Record<ApiFront, FrontState>> {
  return bySource.local ?? bySource.public ?? DEFAULT_FRONTS;
}

export function frontState(f: ApiFront): FrontState {
  return active()[f];
}

export function currentFronts(): Readonly<Record<ApiFront, FrontState>> {
  return active();
}

/**
 * A /v1/health answer's `fronts`: each known front with a known state is taken, the rest keep the defaults. Returns
 * whether the service has any front on (a service saying every front is off is "not answering").
 */
export function setFrontsFromHealth(health: unknown, source: FrontsSource = "public"): boolean {
  const next: Record<ApiFront, FrontState> = { ...DEFAULT_FRONTS };
  const given = health && typeof health === "object" ? (health as { fronts?: unknown }).fronts : undefined;
  if (given && typeof given === "object") {
    for (const f of API_FRONTS) {
      const v = (given as Record<string, unknown>)[f];
      if (typeof v === "string" && (STATES as readonly string[]).includes(v)) next[f] = v as FrontState;
    }
  }
  const on = API_FRONTS.some((f) => next[f] !== "off");
  // A service saying every front is off is not up: its word must not hide the other one's.
  bySource[source] = on ? next : null;
  const g = health && typeof health === "object" ? (health as { galaxy?: unknown }).galaxy : undefined;
  footfallBySource[source] = on && !!g && typeof g === "object" && (g as { flags?: unknown }).flags === true;
  return on;
}

/** A service that answered without naming fronts (older than them): up, with the defaults. */
export function setDefaultFronts(source: FrontsSource): void {
  bySource[source] = { ...DEFAULT_FRONTS };
  footfallBySource[source] = false;
}

/** The answering service's galaxy search has the first-footfall flags (the local one while it answers, as fronts). */
export function galaxyFootfallSearch(): boolean {
  return bySource.local ? footfallBySource.local : bySource.public ? footfallBySource.public : false;
}

/** A service that stopped answering forgets its word; with no source (tests), both do. */
export function resetFronts(source?: FrontsSource): void {
  if (source) {
    bySource[source] = null;
    footfallBySource[source] = false;
  } else {
    bySource.public = bySource.local = null;
    footfallBySource.public = footfallBySource.local = false;
  }
}
