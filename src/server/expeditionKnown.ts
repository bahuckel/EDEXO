/**
 * The systems of a boxel somebody has been to and how far each is explored, for the Expedition's boxel card: what a
 * look-up lists (EDEXO-API, Spansh, EDSM), with the commander's own scans over it.
 */
import { lookupRecordFor, lookupSystems, systemStateOf } from "./galaxyHuntLookups.js";
import type { GameStateStore } from "./gameState.js";
import { ownBoxels } from "./ownBoxels.js";
import { bodiesSeen } from "./procgenChecks.js";
import { systemPrefixOf, type ExpeditionBoxel } from "./expedition.js";
import { boxelFrameAt } from "../shared/stellarPlacement.js";
import type { KnownSystemDetailDTO, KnownSystemStateDTO } from "../shared/dto/expedition.js";

/** The most systems a card is sent; the counts are whole. */
export const KNOWN_SYSTEMS_MAX = 500;
const ORDER: readonly KnownSystemStateDTO[] = ["open", "unsure", "none", "whole"];

export function knownSystemsOf(
  b: ExpeditionBoxel,
  store: GameStateStore | null,
): { known: KnownSystemDetailDTO[]; knownStates: Record<KnownSystemStateDTO, number> } | null {
  if (!b.name) return null;
  const prefix = systemPrefixOf(b.name);
  const by = new Map<number, KnownSystemDetailDTO>();
  const look = lookupRecordFor(prefix);
  if (look)
    for (const [n, f] of Object.entries(lookupSystems(look))) {
      const state = systemStateOf(f);
      by.set(Number(n), {
        name: `${prefix}${n}`,
        state,
        bodies: f.honked ? (f.listed ?? null) : f.bodyCount,
        of: f.honked || f.counted ? f.bodyCount : null,
      });
    }
  const base = store ? boxelFrameAt(b.code, b.cell, b.position)?.base : null;
  for (const s of (base != null && ownBoxels(store!).get(Number(base))?.systems) || []) {
    const seen = bodiesSeen(store!, s.addr);
    const had = by.get(s.n);
    const bodies = Math.max(had?.bodies ?? 0, seen.scanned);
    const of = Math.max(seen.honk ?? 0, had?.of ?? 0) || null;
    const whole = had?.state === "whole" || store!.fssAllBodiesCompleteSystems.has(s.addr) || (of != null && of > 0 && bodies >= of && had?.state !== "open");
    const state: KnownSystemStateDTO = whole ? "whole" : had?.state === "open" || (of != null && of > bodies) ? "open" : bodies > 0 ? "unsure" : "none";
    by.set(s.n, { name: `${prefix}${s.n}`, state, bodies, of, yours: true });
  }
  const knownStates: Record<KnownSystemStateDTO, number> = { open: 0, none: 0, unsure: 0, whole: 0 };
  for (const k of by.values()) knownStates[k.state]++;
  const known = [...by].sort(([n, a], [m, z]) => ORDER.indexOf(a.state) - ORDER.indexOf(z.state) || n - m).map(([, k]) => k);
  return { known: known.slice(0, KNOWN_SYSTEMS_MAX), knownStates };
}
