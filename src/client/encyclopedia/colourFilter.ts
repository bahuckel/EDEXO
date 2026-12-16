/**
 * The Encyclopedia's Colour and Rarity filters (1.4.8, owner 2026-12-16): a species is kept when it comes in the
 * colour picked, and when that colour (or, with no colour picked, any of its colours) has the helix picked.
 * A species' colours are its colour table's (the predictor's per-species rule) and every colour the codex counts
 * logged for it, so a colour players found that the table lacks can still be filtered for.
 */
import type { SpeciesColourCount } from "@shared/rareColour";
import type { RarityTier } from "@shared/speciesRarity";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function speciesColours(tableColours: readonly string[], counts: readonly SpeciesColourCount[] | undefined): string[] {
  const out: string[] = [];
  for (const c of [...tableColours, ...(counts ?? []).map((x) => x.colour)]) {
    const t = c.trim();
    if (t && !out.some((o) => same(o, t))) out.push(t);
  }
  return out;
}

export function keepByColour(
  colours: readonly string[],
  counts: readonly SpeciesColourCount[] | undefined,
  colour: string,
  rarity: RarityTier | "",
): boolean {
  if (colour && !colours.some((c) => same(c, colour))) return false;
  if (!rarity) return true;
  return (counts ?? []).some((c) => c.tier === rarity && (!colour || same(c.colour, colour)));
}
