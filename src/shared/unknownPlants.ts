/**
 * "Unknown plant" rows (owner, 2026-10-03): a body whose signals the candidate list cannot fill gets
 * a placeholder for each empty slot, so a one-signal body with no candidate still says "there is
 * something here, go and look" instead of an empty panel.
 *
 * After a DSS the slots are the named genera with no shown row (the server's
 * `dssGenusOrphanHints`). Before it, the slots are the signals left once each shown genus has taken
 * one — the game places one genus per signal and never the same genus twice. Counted on every candidate,
 * never on what the commander's filter leaves (shared/exoFilter.ts): a hidden species is not unknown.
 */
import type { GenusHint, SpeciesMatch } from "./types.js";
import { genusNameForCodexToken } from "./codexGenusNames.js";
import { isListed } from "./exoFilter.js";

export interface UnknownPlantSlot {
  /** The genus the DSS named, or null before a DSS. */
  genus: string | null;
}

export function unknownPlantSlots(input: {
  signals: number | null | undefined;
  matches: readonly SpeciesMatch[];
  genusHints: readonly GenusHint[] | null | undefined;
  orphanHints: readonly GenusHint[] | null | undefined;
}): UnknownPlantSlot[] {
  const shown = input.matches.filter(isListed);
  if (input.genusHints?.length) {
    return (input.orphanHints ?? []).map((h) => ({
      genus: h.Genus_Localised?.trim() || genusNameForCodexToken(h.Genus ?? "") || h.Genus || null,
    }));
  }
  const signals = input.signals ?? 0;
  if (!(signals > 0)) return [];
  const genera = new Set(shown.map((m) => m.entry.genusDataDir));
  return Array.from({ length: Math.max(0, signals - genera.size) }, () => ({ genus: null }));
}
