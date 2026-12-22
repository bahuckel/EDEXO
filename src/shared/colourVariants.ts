/**
 * Which colour variant a plant will be, from one table per species.
 *
 * ## Why the table is per species and not per genus
 *
 * The app modelled this as a genus property with an optional species override, because that is how
 * the codex reads. It is not how the game works, and the owner's own 259 foot scans say so plainly:
 *
 *   Bacterium alcyoneum, aurasus and cerbrus take their colour from the **parent star**
 *   Bacterium acies, bullaris, informem, tela, verrata, vesicula take it from a **material**
 *
 * Same genus, two different rules. Osseus splits the same way (discus and pumice on materials,
 * cornibus / fractus / pellebantus / spiralis on the star), and so does Concha. Modelled per genus,
 * three genera were simply unanswerable: Fungoida, Fumerola and Recepta shipped material tables that
 * were never consulted, so every candidate came back "(unknown)", and Bacterium aurasus was read off
 * a material table and reported Gold where the plant was Lime.
 *
 * ## Where the tables come from
 *
 * `data/species/eddsn-colour-variants.json`, transcribed from ED-DSN, with provenance in the file.
 * Checked against the owner's journals before it was wired in: **235 star-table predictions correct
 * and none wrong**, and in all 47 material rows the colour the commander actually found was among
 * the candidates.
 *
 * ## Two materials, two answers
 *
 * A material table lists six materials and a body carries two of them about a third of the time, and
 * **nothing decides which one drives the colour**. Both are returned and the caller says "Cyan or
 * Orange".
 *
 * That was the answer, then briefly was not, and is again. A rule — the rarest of the species' own
 * materials — held on 14 of the owner's 15 Fungoida finds and shipped in 1.1.2. An EDDN capture of
 * 25,858 bodies then settled it properly: 14,502 codex entries whose variant suffix **names the
 * deciding material outright**, and on the 907 bodies carrying more than one of a species' own
 * materials the rarest won 445 and lost 462. A coin flip. A fixed per-species priority fails as
 * well — every species shows contradictory pairs, `Conchas_01` preferring tin over cadmium 13:3
 * while preferring cadmium over molybdenum 7:3. It is not a ranking of the materials at all.
 *
 * Which costs the commander nothing: **colour decides which photograph is shown, not what the plant
 * is worth**, and every variant of a species sells for the same. "White or Peach" is a fine answer.
 * A species being *listed at all* is what matters, and that is the gates' business, not this file's.
 */
import { normaliseMaterial } from "./speciesColour.js";
import { spectralKeysFromJournalStarType } from "./starSpectralKeys.js";

export interface ColourVariantRule {
  source: "star" | "material";
  /** Star class key (`F`, `TTS`, `AEBE`) or lower-case material name, to a colour name. */
  map: Record<string, string>;
}

export type ColourVariantBasis = "star" | "material" | "none";

export interface ColourVariantAnswer {
  /** The colour, when exactly one candidate survives. */
  colour: string | null;
  /** Every colour the evidence allows. One means certain; more means genuinely undecided. */
  candidates: string[];
  basis: ColourVariantBasis;
  /** What matched, so the commander can check our working. */
  reason: string | null;
}

/**
 * One entry of a body's `Materials`, however the source spells it.
 *
 * The journal writes `Name` / `Percent`; records that have been through a Spansh or EDSM shape can
 * arrive lower-case. `PlanetScan.materials` allows all four.
 */
export interface MaterialReading {
  Name?: string;
  name?: string;
  Percent?: number;
  percent?: number;
}

const materialName = (m: MaterialReading | null | undefined): string => String(m?.Name ?? m?.name ?? "");

const NONE: ColourVariantAnswer = { colour: null, candidates: [], basis: "none", reason: null };

function one(colour: string, basis: ColourVariantBasis, reason: string): ColourVariantAnswer {
  return { colour, candidates: [colour], basis, reason };
}

/**
 * Colour from the host star's class.
 *
 * The star must be the body's **direct parent**, not the arrival star — in a multi-star system those
 * are routinely different. The caller resolves the parent; this only reads the class.
 */
export function colourFromStarClass(
  rule: ColourVariantRule | null | undefined,
  parentStarType: string | null | undefined,
): ColourVariantAnswer {
  if (rule?.source !== "star") return NONE;
  const raw = (parentStarType ?? "").trim();
  if (!raw) return NONE;
  for (const key of spectralKeysFromJournalStarType(raw)) {
    const hit = rule.map[key.toUpperCase()];
    if (hit?.trim()) return one(hit.trim(), "star", `${key}-class parent star`);
  }
  /*
   * White dwarfs and Wolf-Rayets come as subtypes (`DA`, `DAB`, `DC`, `WC`, `WN`) and the game's
   * variants name the family, `D` and `W` (codex symbols `..._D_Name;`, `..._W_Name;`). Without this
   * every star-coloured plant under one read "(unknown)".
   */
  const family = /^D[A-Z]*$/i.test(raw)
    ? "D"
    : /^W[A-Z]*$/i.test(raw)
      ? "W"
      : /blackhole/i.test(raw)
        ? "H"
        : null;
  const hit = family ? rule.map[family] : undefined;
  if (family && hit?.trim()) return one(hit.trim(), "star", `${raw} (${family}-class) parent star`);
  return NONE;
}

/**
 * Colour from the body's own materials.
 *
 * Only the names matter; a material the table does not mention says nothing either way, which is
 * most of them — iron is on almost everything.
 */
export function colourFromBodyMaterials(
  rule: ColourVariantRule | null | undefined,
  materials: readonly MaterialReading[] | null | undefined,
): ColourVariantAnswer {
  if (rule?.source !== "material") return NONE;
  if (!materials?.length) return NONE;

  const onBody = new Set(materials.map((m) => normaliseMaterial(materialName(m))).filter(Boolean));
  const hits: { material: string; colour: string }[] = [];
  for (const [material, colour] of Object.entries(rule.map)) {
    if (onBody.has(normaliseMaterial(material)) && colour?.trim()) hits.push({ material, colour: colour.trim() });
  }
  if (hits.length === 0) return NONE;

  const candidates = [...new Set(hits.map((h) => h.colour))];
  if (candidates.length === 1) {
    return one(candidates[0]!, "material", `${hits.map((h) => h.material).join(", ")} on this body`);
  }

  return {
    colour: null,
    candidates,
    basis: "material",
    reason: hits.map((h) => `${h.material} → ${h.colour}`).join(", "),
  };
}

/** Whichever rule this species uses. */
export function resolveColourVariant(
  rule: ColourVariantRule | null | undefined,
  input: { parentStarType?: string | null; materials?: readonly MaterialReading[] | null },
): ColourVariantAnswer {
  if (!rule) return NONE;
  return rule.source === "star"
    ? colourFromStarClass(rule, input.parentStarType)
    : colourFromBodyMaterials(rule, input.materials);
}

/** One short label for the candidate line: the colour, "A or B", or null when nothing decides. */
export function colourVariantLabel(answer: ColourVariantAnswer): string | null {
  if (answer.colour) return answer.colour;
  if (answer.candidates.length > 1) return answer.candidates.join(" or ");
  return null;
}
