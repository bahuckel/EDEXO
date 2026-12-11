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

let fronts: Record<ApiFront, FrontState> = { ...DEFAULT_FRONTS };

export function frontState(f: ApiFront): FrontState {
  return fronts[f];
}

export function currentFronts(): Readonly<Record<ApiFront, FrontState>> {
  return fronts;
}

/**
 * A /v1/health answer's `fronts`: each known front with a known state is taken, the rest keep the defaults. Returns
 * whether the service has any front on (a service saying every front is off is "coming soon").
 */
export function setFrontsFromHealth(health: unknown): boolean {
  const next: Record<ApiFront, FrontState> = { ...DEFAULT_FRONTS };
  const given = health && typeof health === "object" ? (health as { fronts?: unknown }).fronts : undefined;
  if (given && typeof given === "object") {
    for (const f of API_FRONTS) {
      const v = (given as Record<string, unknown>)[f];
      if (typeof v === "string" && (STATES as readonly string[]).includes(v)) next[f] = v as FrontState;
    }
  }
  fronts = next;
  return API_FRONTS.some((f) => next[f] !== "off");
}

/** Tests, and a service that stopped answering: back to the defaults. */
export function resetFronts(): void {
  fronts = { ...DEFAULT_FRONTS };
}
