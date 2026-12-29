/**
 * "Known bodies" (galaxySearchKnownBodies.ts) ranked again without asking EDEXO-API again: by a genus (the drawer's
 * Genus filter, 2026-12-13) and from another place (the HUD's Hunt line: the last answer's best body from where the
 * ship is now). Same ranking as the server's: a system's value over the jumps to it (one at least), nearest first
 * among equals.
 */
import type { KnownBodyDTO, KnownSystemDTO } from "./dto/expedition.js";
import { jumpsToReach } from "./jumpRange.js";

type Xyz = { x: number; y: number; z: number };

export interface KnownRerank {
  /** Rank from here (distances and jumps worked out again); absent: the answer's own distances. */
  from?: Xyz | null;
  /** The ship's jump range for `from` (ly); absent or 0: the jumps the answer had. */
  jumpRangeLy?: number | null;
  /** Only bodies where the predictor shows a species of this genus; null or "": every body. */
  genus?: string | null;
  /** Systems to leave out (the HUD: ones flown since the search). */
  skip?: (s: KnownSystemDTO) => boolean;
}

/** Whether a body's shown species include the genus (case and a plural "s" aside: "Brain Tree" / "Brain Trees"). */
export function bodyHasGenus(b: Pick<KnownBodyDTO, "genera">, genus: string): boolean {
  const g = genus.trim().toLowerCase().replace(/s$/, "");
  return (b.genera ?? []).some((x) => x.toLowerCase().replace(/s$/, "") === g);
}

/** The genera the answer's bodies show, for the drawer's filter. */
export function knownGenera(systems: readonly KnownSystemDTO[]): string[] {
  const out = new Set<string>();
  for (const s of systems) for (const b of s.bodies) for (const g of b.genera ?? []) out.add(g);
  return [...out].sort((a, b) => a.localeCompare(b));
}

export function rerankKnownSystems(systems: readonly KnownSystemDTO[], o: KnownRerank = {}): KnownSystemDTO[] {
  const range = o.jumpRangeLy && o.jumpRangeLy > 0 ? o.jumpRangeLy : null;
  const out: KnownSystemDTO[] = [];
  for (const s of systems) {
    if (o.skip?.(s)) continue;
    const bodies = o.genus ? s.bodies.filter((b) => bodyHasGenus(b, o.genus!)) : s.bodies;
    if (!bodies.length) continue;
    const distanceLy = o.from ? Math.round(Math.hypot(s.x - o.from.x, s.y - o.from.y, s.z - o.from.z) * 100) / 100 : s.distanceLy;
    const jumps = o.from && range ? jumpsToReach(distanceLy, range) : s.jumps;
    const valueCr = bodies.reduce((a, b) => a + b.valueCr, 0);
    out.push({ ...s, bodies, distanceLy, jumps, valueCr, valuePerJump: Math.round(valueCr / jumps) });
  }
  out.sort((a, b) => b.valuePerJump - a.valuePerJump || a.distanceLy - b.distanceLy);
  return out;
}
