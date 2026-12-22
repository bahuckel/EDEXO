/** The order of a body's candidate rows by chance, the same in the app (client/SpeciesRows.tsx) and the HUD (server/wsChannels.ts). */
import type { SpeciesMatch } from "./types.js";

type Chance = Pick<SpeciesMatch, "presenceProbabilityPercent" | "chanceBeforeRecal">;

/** Likeliest first, a tie by the model's own chance before its correction; rows without a chance last. */
export function byChance(a: Chance, b: Chance): number {
  const ca = a.presenceProbabilityPercent ?? -1;
  const cb = b.presenceProbabilityPercent ?? -1;
  return cb - ca || (b.chanceBeforeRecal ?? cb) - (a.chanceBeforeRecal ?? ca);
}
