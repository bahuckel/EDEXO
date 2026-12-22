import type { SpeciesMatch } from "../shared/types.js";
import { deckAbsolutePercentFromScore } from "./exomasteryPathHygiene.js";

/**
 * Below this many distinct feeder bodies, a habitat-quality of 0 says more about the sample than
 * about the species, so it is not allowed to demote anything. Two profiles currently ship with a
 * single observed body; one body cannot establish where a species does not grow.
 */
export const MIN_SAMPLES_TO_DEMOTE_ON_HABITAT = 20;

/**
 * Marks strict matches whose exomastery habitat quality is exactly 0 — the body resembles nothing
 * the species has been observed on.
 *
 * These used to be deleted. They are now demoted: the candidate stays in the list, sorts last and
 * carries {@link SpeciesMatch.exomasteryHabitatUnlikely} so the UI can label it. A profile is a
 * sample of where a species *has* been seen, never proof of where it cannot be, and the samples are
 * thin — 11 of 79 shipped profiles have fewer than 20 bodies. Deleting on that evidence hid real
 * finds; a low rank costs the reader one line.
 */
export function markExomasteryZeroHabitatMatches(matches: SpeciesMatch[]): SpeciesMatch[] {
  return matches.map((m) => {
    if (!m.exomasteryProfilePresent || m.exomasteryHabitatQuality !== 0) return m;
    const n = m.exomasteryProfileSampleCount;
    if (typeof n !== "number" || n < MIN_SAMPLES_TO_DEMOTE_ON_HABITAT) return m;
    return { ...m, exomasteryHabitatUnlikely: true };
  });
}

/** `exomasterySimilarityPercent`: the deck score as an absolute percentage (linear vs {@link DECK_SCORE_FULL_SCALE}). */
export function applyExomasterySimilarityPercent(matches: SpeciesMatch[]): void {
  for (const m of matches) {
    if (!m.exomasteryProfilePresent) continue;
    const quality = m.exomasteryHabitatQuality;
    const score = m.exomasteryOtherMatchCardScore;
    const known = quality != null && Number.isFinite(quality) && quality > 0 && score != null && Number.isFinite(score);
    m.exomasterySimilarityPercent = known ? deckAbsolutePercentFromScore(score) : null;
  }
}
