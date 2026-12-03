/**
 * The encyclopedia's spawn-condition cards for one species on one body, and the matcher's grades laid over them.
 * Each card has a builder of its own (1.4.4 §4): the body and its air (speciesSpawnCardsBody.ts), climate and orbit
 * (speciesSpawnCardsClimate.ts), the stars and the place (speciesSpawnCardsPlace.ts), called in the order the cards
 * are shown.
 */
import type { EstimatedSurfaceTempBand, PlanetScan, SpeciesEntry, SpeciesMatchContext } from "./types.js";
import { isBacteriumSpeciesEntry } from "./speciesBacterium.js";
import {
  planetTemperatureBandFromSnapshot,
  type CardRun,
  type EncyclopediaSpawnConditionCard,
  type PlanetTemperatureBand,
} from "./speciesSpawnCardParts.js";
import {
  planetClassCard,
  atmosphereTypeCard,
  presenceCard,
  gasShareCard,
  requiredGasCard,
  systemBodiesCard,
  landableCard,
  volcanismCard,
  softVolcanismCard,
  gravityCard,
} from "./speciesSpawnCardsBody.js";
import {
  temperatureCard,
  linkedTemperatureCard,
  softTemperatureCard,
  softOrbitCard,
  starlightCard,
  pressureCard,
  pressureByAtmosphereCard,
  pressureCategoryCard,
} from "./speciesSpawnCardsClimate.js";
import {
  parentStarCard,
  orbitDistanceCard,
  knownSystemsCard,
  outsideSignalCountCard,
  allConditionsCard,
  arrivalDistanceCard,
  geologicalSignalsCard,
  supportedStarTypesCard,
  codexNotesCard,
} from "./speciesSpawnCardsPlace.js";

export {
  GENUS_DATA_DIR_REQUIRING_VOLCANISM,
  type EncyclopediaSpawnConditionCard,
  type EncyclopediaSpawnTier,
} from "./speciesSpawnCardParts.js";

/** Mirrors matcher: UI cards vs selected BODY planet. */
export function buildEncyclopediaSpawnConditionCards(args: {
  entry: SpeciesEntry;
  scan: PlanetScan | null;
  estimatedSurfaceTempK: EstimatedSurfaceTempBand | null;
  speciesMatchContext: SpeciesMatchContext | null | undefined;
}): EncyclopediaSpawnConditionCard[] {
  const { entry } = args;
  const scan = args.scan ?? null;
  const ctx = args.speciesMatchContext;
  const c = entry.criteria;
  /*
    The matcher's band: the journal's own SurfaceTemperature when the scan has it, the estimate only
    when it does not (`resolvePlanetTemperatureBand`). The cards used the estimate — about 137 K wide on
    average — and showed blue where the matcher had already rejected the body (code review A7).
  */
  const journalT = scan?.SurfaceTemperature;
  const planetBand: PlanetTemperatureBand | null =
    journalT != null && Number.isFinite(journalT)
      ? { minK: journalT, maxK: journalT }
      : planetTemperatureBandFromSnapshot(args.estimatedSurfaceTempK);
  const midK = args.estimatedSurfaceTempK?.midK;
  const out: EncyclopediaSpawnConditionCard[] = [];

  const bac = isBacteriumSpeciesEntry(entry);

  const run: CardRun = { entry, scan, ctx, c, bac, planetBand, midK, out };
  planetClassCard(run);
  atmosphereTypeCard(run);
  presenceCard(run);
  gasShareCard(run);
  requiredGasCard(run);
  systemBodiesCard(run);
  landableCard(run);
  volcanismCard(run);
  softVolcanismCard(run);
  gravityCard(run);
  temperatureCard(run);
  linkedTemperatureCard(run);
  softTemperatureCard(run);
  softOrbitCard(run);
  starlightCard(run);
  pressureCard(run);
  pressureByAtmosphereCard(run);
  pressureCategoryCard(run);
  parentStarCard(run);
  orbitDistanceCard(run);
  knownSystemsCard(run);
  outsideSignalCountCard(run);
  allConditionsCard(run);
  arrivalDistanceCard(run);
  geologicalSignalsCard(run);
  supportedStarTypesCard(run);
  codexNotesCard(run);

  return out;
}

/** The matcher's grade for one card (server `cardVerdicts.ts`). */
export interface EncyclopediaCardVerdict {
  tier: "blue" | "yellow" | "red";
  detail: string;
}

/**
 * The cards with the matcher's tiers (plan 1.10, code review B9): a card the matcher graded takes its
 * tier, and its caption becomes the matcher's reason where the two disagreed. Only the matcher can
 * exclude a species, so a card it did not grade is never red: its own red reads yellow, with the
 * caption saying the matcher does not exclude on it.
 */
export function applyCardVerdicts(
  cards: EncyclopediaSpawnConditionCard[],
  verdicts: Record<string, EncyclopediaCardVerdict> | null | undefined,
): EncyclopediaSpawnConditionCard[] {
  if (!verdicts) return cards;
  return cards.map((c) => {
    const v = verdicts[c.id];
    if (v) return v.tier === c.tier ? c : { ...c, tier: v.tier, caption: v.detail || c.caption };
    if (c.tier === "red") return { ...c, tier: "yellow", caption: `${c.caption} — not a reason the app excludes it` };
    return c;
  });
}
