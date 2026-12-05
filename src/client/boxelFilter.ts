/**
 * The Boxels screen's one filter (owner, 2026-10-05: "one filter search bar + a dropdown for what it
 * searches — no long lists"): System name, Body type, Star type or Exobio species, over every
 * system of every ticked boxel.
 *
 * Plain substring matching, never a scattered fuzzy one: a filter has to say yes or no, and "helium
 * gas giant" must never take in a Helium-rich one (the body types name only the exact class).
 */
import type { BoxelTableRowDTO, PredictedStarDTO } from "@shared/boxel";
import { predictedStarKeys, predictedStarLabel } from "./boxel/boxelLabels";
import { BODY_TRAITS, STAR_CLASSES } from "@shared/galaxyTraits";
import { NOTABLE_KINDS, type NotableKind } from "@shared/notices";
import { RARE_STAR_KEYS, RARE_STAR_SUMMARY, rareFamilyOfLabel } from "@shared/rareStars";

export type BoxelFilterKind = "system" | "body" | "star" | "species";

export const BOXEL_FILTER_KINDS: readonly { value: BoxelFilterKind; label: string; hint: string }[] = [
  { value: "system", label: "a name", hint: "e.g. d1-12" },
  { value: "body", label: "a body type", hint: "e.g. Earth-like, Water world, Helium gas giant, green" },
  { value: "star", label: "a star type", hint: "pick a type (≈ predicted ones too)" },
  { value: "species", label: "an exobio species", hint: "e.g. Stratum, Tussock Ignis, Anemone" },
];

/** Short names for the notable kinds, as the table shows them. */
export const NOTABLE_SHORT: Record<NotableKind, string> = {
  earthlike: "ELW",
  water: "WW",
  ammonia: "AW",
  terraformable: "TF",
  helium: "He GG",
  green: "GGG",
};

/** Extra words a notable kind answers to. */
const NOTABLE_WORDS: Record<NotableKind, string[]> = {
  earthlike: ["earth-like", "earthlike", "elw"],
  water: ["water world", "ww"],
  ammonia: ["ammonia world", "aw"],
  terraformable: ["terraformable", "tf"],
  helium: ["helium gas giant", "he gg"],
  green: ["green gas giant", "ggg", "green"],
};

/** Body type keys and notable kinds a query names. */
function bodyQuery(q: string): { traits: Set<string>; kinds: Set<NotableKind> } {
  const traits = new Set(
    BODY_TRAITS.filter((t) => t.key === q || t.label.toLowerCase().includes(q)).map((t) => t.key),
  );
  const kinds = new Set(
    NOTABLE_KINDS.filter(
      (k) => k.label.toLowerCase().includes(q) || NOTABLE_WORDS[k.key].some((w) => w.includes(q)),
    ).map((k) => k.key),
  );
  return { traits, kinds };
}

/** Star class keys a query names: the key itself ("K"), or any class whose name holds it. */
function starQuery(q: string): Set<string> {
  const exact = STAR_CLASSES.filter((c) => c.key.toLowerCase() === q);
  if (exact.length) return new Set(exact.map((c) => c.key));
  return new Set(STAR_CLASSES.filter((c) => c.label.toLowerCase().includes(q)).map((c) => c.key));
}

/** The Star type filter's "Rare stars" choice (shared/rareStars.ts). */
export const RARE_STAR_FILTER = "rare";

/**
 * A system with a rare star (shared/rareStars.ts, 1 in 150 main stars or rarer; owner 2026-12-05): a recorded one by its
 * class or its words, else one its prediction gives 5 % or more.
 */
function rareStarRow(r: BoxelTableRowDTO): boolean {
  if (r.starClasses.some((k) => RARE_STAR_KEYS.has(k))) return true;
  if ([r.mainStar, ...r.otherStars].some((s) => rareFamilyOfLabel(s) != null)) return true;
  return !r.mainStar && !!r.predictedStar && predictedStarKeys(r.predictedStar).some((k) => RARE_STAR_KEYS.has(k));
}

/** A predicate for one query, built once for the whole table. */
export function boxelRowFilter(kind: BoxelFilterKind, raw: string): (r: BoxelTableRowDTO) => boolean {
  const q = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return () => true;
  switch (kind) {
    case "system":
      return (r) => r.name.toLowerCase().includes(q);
    case "species":
      return (r) => !!r.bio?.species.some((s) => s.toLowerCase().includes(q));
    case "star": {
      if (q === RARE_STAR_FILTER) return rareStarRow;
      const keys = starQuery(q);
      /*
        A star nobody recorded, as its address predicts it (shown "≈"; plan §6j): by the classes it answers to when
        the query names one, else by its words ("small star", "neutron star or black hole").
      */
      const predicted = (p: PredictedStarDTO) =>
        keys.size
          ? predictedStarKeys(p).some((k) => keys.has(k))
          : predictedStarLabel(p).text.toLowerCase().includes(q);
      return (r) =>
        r.starClasses.some((k) => keys.has(k)) ||
        [r.mainStar, ...r.otherStars].some((s) => !!s && s.toLowerCase().includes(q)) ||
        (!r.mainStar && !!r.predictedStar && predicted(r.predictedStar));
    }
    case "body": {
      const { traits, kinds } = bodyQuery(q);
      return (r) => r.bodyTypes.some((k) => traits.has(k)) || r.notables.some((n) => kinds.has(n.kind));
    }
  }
}

/**
 * The Star type filter as a list (owner, 2026-11-30: "Select star types ... everything should be a filter for
 * predictions"): every type, matched against recorded stars and against what a prediction gives 5 % or more.
 */
export const BOXEL_STAR_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "", label: "Any star type" },
  { value: RARE_STAR_FILTER, label: `Any rare star (${RARE_STAR_SUMMARY})` },
  ...STAR_CLASSES.map((c) => ({ value: c.key, label: c.label })),
];

/**
 * Nobody logged it (owner, 2026-11-30: "a chance to have a first discovery"): not flown, and nothing of it in the
 * galaxy index, a Spansh look-up or a route he plotted. Without a look-up of the boxel the index alone may miss
 * systems others found; with one, a system Spansh does not have is marked "not on Spansh".
 */
// A catalogue star carries no boxel name in the game: nobody can log it under this one (review R5).
export const nobodyLogged = (r: BoxelTableRowDTO): boolean => !r.flown && r.from == null && !r.onRoute && !r.catalogue;

/** Suggestions for the search box (a datalist): the names that kind of filter knows. */
export function boxelFilterSuggestions(kind: BoxelFilterKind, rows: readonly BoxelTableRowDTO[]): string[] {
  switch (kind) {
    case "system":
      return [];
    case "body":
      return [...BODY_TRAITS.map((t) => t.label), "Green gas giant"];
    case "star":
      return STAR_CLASSES.map((c) => c.label);
    case "species":
      return [...new Set(rows.flatMap((r) => r.bio?.species ?? []))].sort();
  }
}
