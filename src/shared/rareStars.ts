/**
 * Rare star classes (owner 2026-12-05: "a filter on the boxel predictor for stars that are less than 1 in 500 and also
 * add those to the Rare Star classes toggles … the 1 in 500 was just an estimate, make sure all star classes you
 * consider rare are included"). Measured on Spansh's dump of 2026-11-29 (galaxy_query.duckdb), as main stars (80.5
 * million) and as all stars (143 million, companions too):
 *
 *   class                       main stars           all stars
 *   Wolf-Rayet (five types)     1 in 1,380           1 in 2,450
 *   carbon and S-type           1 in 2,865-433,000   1 in 4,990-765,000   (S, MS, CN, CJ, C)
 *   supergiants (A B F G M)     1 in 4,300-22,600    1 in 7,500-38,400
 *   giants: K / M               1 in 1,445 / 520     1 in 2,500 / 579
 *   O                           1 in 632             1 in 794
 *   Herbig Ae/Be                1 in 673             1 in 857
 *   white dwarfs (all)          1 in 204             1 in 290             (DC 1 in 456 / 685; D 1 in 8 / 14 million)
 *   black holes                 1 in 192             1 in 294             (one supermassive: Sagittarius A*)
 *   exotic                      none recorded
 *
 * The line falls in a gap: the next class, B main sequence, is 1 in 65 (85), then T Tauri 1 in 86 (41) and neutron stars
 * 1 in 22 (36). So rare here is 1 in 150 or rarer, white dwarfs left out (owner 2026-12-05: "exclude white dwarfs and B
 * types"; B supergiants stay with the supergiants). A player's scans lean to what is hunted, so these are shares of what
 * was logged, not of the galaxy.
 */

export type RareStarFamily =
  | "wolfRayet"
  | "carbon"
  | "supergiant"
  | "giant"
  | "oStar"
  | "herbig"
  | "blackHole"
  | "exotic";

/** The rare classes in the order the settings show them, with their share (main stars, Spansh). */
export const RARE_STAR_FAMILIES: readonly { key: RareStarFamily; label: string; oneIn: string }[] = [
  { key: "wolfRayet", label: "Wolf-Rayet stars", oneIn: "1 in 1,380 main stars" },
  { key: "carbon", label: "Carbon and S-type stars", oneIn: "C, CJ, CN, MS, S: 1 in 2,865 to 433,000 main stars" },
  { key: "supergiant", label: "Supergiants", oneIn: "A, B, F, G, M: 1 in 4,300 to 22,600 main stars" },
  { key: "giant", label: "Red and yellow-orange giants", oneIn: "M 1 in 520, K 1 in 1,445 main stars" },
  { key: "oStar", label: "O stars", oneIn: "1 in 632 main stars" },
  { key: "herbig", label: "Herbig Ae/Be stars", oneIn: "1 in 673 main stars" },
  { key: "blackHole", label: "Black holes", oneIn: "1 in 192 main stars; one supermassive (Sagittarius A*)" },
  { key: "exotic", label: "Exotic stars", oneIn: "none in Spansh's dump" },
];

export const RARE_STAR_SUMMARY = "1 in 150 main stars or rarer";

export const rareFamilyOneIn = (k: RareStarFamily): string => RARE_STAR_FAMILIES.find((f) => f.key === k)!.oneIn;

/** A journal StarType's rare class (`M_RedGiant`, `WN`, `MS`, `DAV`, `H` …); null for a common one. */
export function rareFamilyOfStarType(t: string | null | undefined): RareStarFamily | null {
  const s = (t ?? "").trim();
  if (!s) return null;
  if (/^[A-Z]_\w*SuperGiant\d*$/i.test(s)) return "supergiant";
  if (/^[A-Z]_\w*Giant\d*$/i.test(s)) return "giant";
  if (/^W[A-Z]*$/.test(s)) return "wolfRayet";
  if (/^(C|CJ|CN|CH|CHd|CS|MS|S)$/.test(s)) return "carbon";
  if (s === "O") return "oStar";
  if (s === "AeBe") return "herbig";
  if (s === "H" || s === "SupermassiveBlackHole") return "blackHole";
  if (s === "X") return "exotic";
  return null;
}

/** A star label in words (Spansh's subtype, the Boxels screen's "M giant", "white dwarf (DA)") to its rare class. */
export function rareFamilyOfLabel(label: string | null | undefined): RareStarFamily | null {
  const s = (label ?? "").trim();
  if (!s) return null;
  if (/super ?giant/i.test(s)) return "supergiant";
  if (/giant/i.test(s)) return "giant";
  if (/wolf-rayet/i.test(s)) return "wolfRayet";
  if (/herbig/i.test(s)) return "herbig";
  if (/^(C|CJ|CN|CH|CHd|CS)( Star)?$|^(MS|S)-type|^carbon/i.test(s)) return "carbon";
  if (/^O( \(|$|\d)/.test(s)) return "oStar";
  if (/black hole/i.test(s)) return "blackHole";
  if (/exotic/i.test(s)) return "exotic";
  return null;
}

/**
 * The galaxy index's and the star predictor's class keys (shared/galaxyTraits.ts STAR_CLASSES) that are rare: Wolf-Rayet,
 * carbon, Herbig, O, black holes and the giant bit (every giant and supergiant type is rare).
 */
export const RARE_STAR_KEYS: ReadonlySet<string> = new Set(["W", "C", "AeBe", "O", "H", "SG"]);
