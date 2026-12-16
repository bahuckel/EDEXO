/**
 * Rare colours (1.2.19): a colour logged in at most RARE_COLOUR_MAX_SYSTEMS systems galaxy-wide (EDAstro's codex,
 * server/codexVariantCounts.ts). One threshold and one sentence for the [RARE] mark and the notice.
 */

import { rarityTierFor, rarityTierForShare, type RarityTier } from "./speciesRarity.js";
import { fmtCount } from "./format.js";

/** At most this many systems galaxy-wide makes a colour rare. */
export const RARE_COLOUR_MAX_SYSTEMS = 10;

export interface ColourRarity {
  colour: string;
  galaxySystems: number;
  /** Systems in the body's region; null when the region is unknown. */
  regionSystems: number | null;
  region: string | null;
}

export function isRareColour(r: Pick<ColourRarity, "galaxySystems">): boolean {
  return r.galaxySystems <= RARE_COLOUR_MAX_SYSTEMS;
}

/** "logged in 3 systems galaxy-wide, none in Inner Orion Spur". */
export function rareColourPhrase(r: ColourRarity): string {
  const here =
    r.region && r.regionSystems != null
      ? `, ${r.regionSystems ? fmtCount(r.regionSystems, "system") : "none"} in ${r.region}`
      : "";
  return `logged in ${fmtCount(r.galaxySystems, "system")} galaxy-wide${here}`;
}

/*
  Colour rarity (1.4.8). Owner 2026-12-16: "a list of all of the colors, how many times they were found and percentage
  of all finds"; 2026-12-17: colours on the species' own rarity scale ("Galaxy scale"): each colour gets the same
  Common / Uncommon / Rare / Epic / Legendary helix as a species. The website's species guide copies these rules
  (site/src/lib/exobio.ts).
*/

/** The rule in words, for tooltips. */
export const COLOUR_GEM_RULE =
  "On the species' rarity scale: its species' share of the bio bodies of its planet types × this colour's share of " +
  "the species' finds (by systems when the species has no body share). A colour is never more common than its species.";

/**
 * A colour's tier on the species' scale: the species' body share (`SpeciesRarity.share`) times the colour's share of
 * the species' finds, through the species' body-share cut-offs; with no body share, the colour's own systems through
 * the species' system cut-offs (the species badge falls back the same way). Either way never above the species' tier.
 */
export function colourGemTier(
  systems: number,
  sharePct: number,
  speciesBodyShare: number | null | undefined,
): { tier: RarityTier; bodyShare: number | null } {
  if (typeof speciesBodyShare === "number" && Number.isFinite(speciesBodyShare) && speciesBodyShare > 0) {
    const bodyShare = speciesBodyShare * (sharePct / 100);
    return { tier: rarityTierForShare(bodyShare), bodyShare };
  }
  return { tier: rarityTierFor(systems), bodyShare: null };
}

export interface SpeciesColourCount {
  colour: string;
  /** Distinct systems it was logged in, galaxy-wide. */
  systems: number;
  /** Its share of the species' finds (the systems of all its colours), in percent. */
  sharePct: number;
  /** Its share of the bio bodies of its species' planet types (species share × its share), when known. */
  bodyShare: number | null;
  /** Its helix, on the species' scale. */
  tier: RarityTier;
}

/** One species' colours -> counts with share and tier, commonest first; a colour named twice is added up. */
export function speciesColourCounts(
  rows: readonly { colour: string; systems: number }[],
  speciesBodyShare: number | null = null,
): SpeciesColourCount[] {
  const by = new Map<string, number>();
  for (const r of rows) if (r.colour && r.systems > 0) by.set(r.colour, (by.get(r.colour) ?? 0) + r.systems);
  const total = [...by.values()].reduce((a, b) => a + b, 0);
  if (!total) return [];
  return [...by]
    .map(([colour, systems]) => {
      const sharePct = Math.round((systems / total) * 100_000) / 1000;
      return { colour, systems, sharePct, ...colourGemTier(systems, sharePct, speciesBodyShare) };
    })
    .sort((a, b) => b.systems - a.systems || a.colour.localeCompare(b.colour));
}

/** "43 %", "8.9 %", "0.33 %", "0.07 %", "< 0.01 %". */
export function fmtSharePct(p: number): string {
  if (p >= 10) return `${Math.round(p)} %`;
  if (p >= 1) return `${p.toFixed(1)} %`;
  if (p >= 0.01) return `${p.toFixed(2)} %`;
  return "< 0.01 %";
}
