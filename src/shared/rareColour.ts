/**
 * Rare colours (1.2.19): a colour logged in at most RARE_COLOUR_MAX_SYSTEMS systems galaxy-wide (EDAstro's codex,
 * server/codexVariantCounts.ts). One threshold and one sentence for the [RARE] mark and the notice.
 */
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
  Colour rarity (1.4.8, owner 2026-12-16: "a list of all of the colors, how many times they were found and percentage
  of all finds"): each colour of a species by the systems it was logged in, its share of the species' finds and a tier.
  Cut-offs agreed with the owner the same day. The website's species guide copies these rules (site/src/lib/exobio.ts).
*/

export type ColourRarityTier = "very-rare" | "rare" | "uncommon" | "common";

export const COLOUR_RARITY_TIERS: readonly { tier: ColourRarityTier; label: string; rule: string }[] = [
  { tier: "very-rare", label: "Very rare", rule: `${RARE_COLOUR_MAX_SYSTEMS} systems or fewer, or 0.1 % of its finds or less` },
  { tier: "rare", label: "Rare", rule: "under 1 % of its finds" },
  { tier: "uncommon", label: "Uncommon", rule: "under 5 % of its finds" },
  { tier: "common", label: "Common", rule: "5 % of its finds or more" },
];

export function colourRarityTier(systems: number, sharePct: number): ColourRarityTier {
  if (systems <= RARE_COLOUR_MAX_SYSTEMS || sharePct <= 0.1) return "very-rare";
  if (sharePct < 1) return "rare";
  if (sharePct < 5) return "uncommon";
  return "common";
}

export function colourRarityLabel(tier: ColourRarityTier): string {
  return COLOUR_RARITY_TIERS.find((t) => t.tier === tier)?.label ?? tier;
}

export interface SpeciesColourCount {
  colour: string;
  /** Distinct systems it was logged in, galaxy-wide. */
  systems: number;
  /** Its share of the species' finds (the systems of all its colours), in percent. */
  sharePct: number;
  tier: ColourRarityTier;
}

/** One species' colours -> counts with share and tier, commonest first; a colour named twice is added up. */
export function speciesColourCounts(rows: readonly { colour: string; systems: number }[]): SpeciesColourCount[] {
  const by = new Map<string, number>();
  for (const r of rows) if (r.colour && r.systems > 0) by.set(r.colour, (by.get(r.colour) ?? 0) + r.systems);
  const total = [...by.values()].reduce((a, b) => a + b, 0);
  if (!total) return [];
  return [...by]
    .map(([colour, systems]) => {
      const sharePct = Math.round((systems / total) * 100_000) / 1000;
      return { colour, systems, sharePct, tier: colourRarityTier(systems, sharePct) };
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
