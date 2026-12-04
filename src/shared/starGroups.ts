/**
 * Star types by family, for the hunt's Stars filter (owner 2026-12-04: "we also need like Wolf-Rayet - all option that
 * includes all types of them, also group star types based on type"). One matcher reads both spellings a star comes
 * in: Spansh's full subtype ("Wolf-Rayet NC Star", "A (Blue-White super giant) Star", "L (Brown dwarf) Star") and the
 * short label a boxel look-up keeps (server/boxelLookup.ts starLabel: "Wolf-Rayet NC", "A supergiant", "L").
 * A hunt for a whole family is the target `star:group:<key>`.
 */

export type StarFamily =
  | "main"
  | "giant"
  | "supergiant"
  | "wolf-rayet"
  | "white-dwarf"
  | "remnant"
  | "carbon"
  | "brown-dwarf"
  | "young"
  | "other";

/** The family of a star type, in either spelling. */
export function starFamilyOf(nameOrLabel: string): StarFamily {
  const t = nameOrLabel.trim();
  if (/wolf-rayet/i.test(t)) return "wolf-rayet";
  if (/white dwarf/i.test(t)) return "white-dwarf";
  if (/super ?giant/i.test(t)) return "supergiant";
  if (/giant/i.test(t)) return "giant";
  if (/neutron|black hole/i.test(t)) return "remnant";
  if (/t tauri|herbig/i.test(t)) return "young";
  if (/^(C|CN|CJ|CH|CHd|CS|S-type|MS-type)( Star)?$/i.test(t)) return "carbon";
  if (/brown dwarf/i.test(t) || /^[LTY]$/.test(t)) return "brown-dwarf";
  if (/^[OBAFGKM]( \(|$)/.test(t)) return "main";
  return "other";
}

/** The families shown in the Stars filter, in this order (each type listed under its own). */
export const STAR_FAMILY_LABEL: Readonly<Record<StarFamily, string>> = {
  "wolf-rayet": "Wolf-Rayet",
  supergiant: "Supergiants",
  giant: "Giants",
  "white-dwarf": "White dwarfs",
  remnant: "Neutron stars and black holes",
  carbon: "Carbon and S-type",
  young: "Young stars",
  main: "Main sequence",
  "brown-dwarf": "Brown dwarfs",
  other: "Other",
};
export const STAR_FAMILY_ORDER: readonly StarFamily[] = [
  "wolf-rayet",
  "supergiant",
  "giant",
  "white-dwarf",
  "remnant",
  "carbon",
  "young",
  "main",
  "brown-dwarf",
  "other",
];

export type StarGroupKey =
  | "wolf-rayet"
  | "giants"
  | "supergiants"
  | "white-dwarf"
  | "remnant"
  | "carbon"
  | "young"
  | "main"
  | "brown-dwarf";

/**
 * The "all of them" targets. `heightKey`: the key of shared/starHeightMix.ts the family's height factor is read from
 * (its commonest member's), null where its members move apart (neutron stars and black holes, the brown dwarfs).
 */
export const STAR_GROUPS: readonly { key: StarGroupKey; label: string; short: string; heightKey: string | null }[] = [
  { key: "wolf-rayet", label: "Wolf-Rayet — all", short: "Wolf-Rayet star (any)", heightKey: "W" },
  { key: "giants", label: "Giants and supergiants — all", short: "giant or supergiant", heightKey: "giant" },
  { key: "supergiants", label: "Supergiants — all", short: "supergiant", heightKey: "giant" },
  { key: "white-dwarf", label: "White dwarfs — all", short: "white dwarf (any)", heightKey: "D" },
  { key: "remnant", label: "Neutron stars and black holes — all", short: "neutron star or black hole", heightKey: null },
  { key: "carbon", label: "Carbon and S-type — all", short: "carbon or S-type star", heightKey: "giant" },
  { key: "young", label: "Young stars (T Tauri, Herbig Ae/Be) — all", short: "young star", heightKey: "TTS" },
  { key: "main", label: "Main sequence (O to M) — all", short: "main-sequence star", heightKey: null },
  { key: "brown-dwarf", label: "Brown dwarfs (L, T, Y) — all", short: "brown dwarf", heightKey: null },
];

const GROUP_PREFIX = "group:";

/** The group a Stars target names (`group:wolf-rayet`), or null for a single type. */
export function starGroupOfTarget(star: string): StarGroupKey | null {
  if (!star.startsWith(GROUP_PREFIX)) return null;
  const key = star.slice(GROUP_PREFIX.length);
  return STAR_GROUPS.some((g) => g.key === key) ? (key as StarGroupKey) : null;
}

export const starGroupTarget = (key: StarGroupKey): string => `${GROUP_PREFIX}${key}`;

/** Whether a star type, in either spelling, belongs to the group (giants take the supergiants in). */
export function inStarGroup(key: StarGroupKey, nameOrLabel: string): boolean {
  const f = starFamilyOf(nameOrLabel);
  if (key === "giants") return f === "giant" || f === "supergiant";
  if (key === "supergiants") return f === "supergiant";
  return f === key;
}

const GROUP_KEYS: Readonly<Record<StarGroupKey, readonly string[]>> = {
  "wolf-rayet": ["W"],
  giants: ["SG"],
  supergiants: ["SG"],
  "white-dwarf": ["D"],
  remnant: ["N", "H"],
  carbon: ["C"],
  young: ["TTS", "AeBe"],
  main: ["O", "B", "A", "F", "G", "K", "M"],
  "brown-dwarf": ["L", "T", "Y"],
};

/**
 * The Star type filter keys (shared/galaxyTraits.ts STAR_CLASSES) a Stars target answers to, so a predicted star's
 * share of it can be read (shared/predictedStarWords.ts predictedShareOf): a group's keys, or a single type's.
 */
export function starTargetKeys(star: string): string[] {
  const g = starGroupOfTarget(star);
  if (g) return [...GROUP_KEYS[g]];
  const t = star.trim();
  switch (starFamilyOf(t)) {
    case "wolf-rayet":
      return ["W"];
    case "white-dwarf":
      return ["D"];
    case "giant":
    case "supergiant":
      return ["SG"];
    case "carbon":
      return ["C"];
    case "remnant":
      return /black hole/i.test(t) ? ["H"] : ["N"];
    case "young":
      return /herbig/i.test(t) ? ["AeBe"] : ["TTS"];
    default: {
      const m = /^([OBAFGKMLTY])( \(|$)/.exec(t);
      return m ? [m[1]!] : [];
    }
  }
}

/** Words for a Stars target: the group's ("Wolf-Rayet star (any)") or the type without " Star". */
export function starTargetWords(star: string): string {
  const g = starGroupOfTarget(star);
  return g ? STAR_GROUPS.find((x) => x.key === g)!.short : star.replace(/ Star$/, "");
}
