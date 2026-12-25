import { SEVERAL_KINDS } from "@shared/severalKinds";
import type { CSSProperties } from "react";
import type {
  BodyComputed,
  EstimatedSurfaceTempBand,
  ExomasteryDetailDTO,
  FootCatalogConfirmation,
  MatchReason,
  OrganicGenusLock,
  PlanetScan,
  SpeciesMatch,
  StarRoleDTO,
} from "@shared/types";
import {
  atmospherePillStyle,
  formatPressurePill,
  formatTemperaturePillLine,
  gravityFromScan,
  gravHeatStyle,
  planetClassPillStyle,
  pressHeatStyle,
  tempHeatStyle,
  type TempUnit,
} from "./planetDisplayUtils";
import { journalPressureToAtm } from "@shared/journalPhysics";
import {
  candidateMorphColorCause,
  candidateMorphColorShortLabel,
  candidateMorphColorShortLabelForHosts,
} from "@shared/candidateSpawnHints";
import { readableAtmosphereLead } from "@shared/atmosphereLabel";

export function primaryStarRoleTooltip(role: StarRoleDTO): string {
  if (role === "fuel") return "Main-sequence scoopable star — refuel with a fuel scoop.";
  if (role === "neutron_boost") return "Neutron star — strong FSD supercharge through the jet cone.";
  if (role === "wd_boost") return "White dwarf — smaller FSD supercharge; very tight jet cone.";
  return "Not practical for fuel scooping or common FSD supercharge routes.";
}

export function formatOrganicLockDisplay(l: OrganicGenusLock): string {
  const g = (l.genusLocalised || l.genusSymbol || "").trim();
  const spRaw = (l.speciesLocalised || "").trim();
  const v = (l.variantLocalised || "").trim();
  const gl = g.toLowerCase();
  const spl = spRaw.toLowerCase();
  const speciesSameAsGenus = g.length > 0 && spl === gl;
  let speciesBody: string;
  if (g && spRaw && !speciesSameAsGenus) {
    if (!spl.startsWith(`${gl} `) && !spl.startsWith(`${gl}-`)) {
      speciesBody = `${g} ${spRaw}`;
    } else {
      speciesBody = spRaw;
    }
  } else if (g && (!spRaw || speciesSameAsGenus)) {
    speciesBody = g;
  } else {
    speciesBody = spRaw || g;
  }
  if (v) {
    let vTrim = v.trim();
    const sbNorm = speciesBody.trim();
    const vl = vTrim.toLowerCase();
    const sbLower = sbNorm.toLowerCase();
    /** Journal sometimes repeats `{species} - {species} - Colour` — strip redundancy before formatting. */
    if (vl === sbLower || vl === `${sbLower} - ${sbLower}`) {
      return speciesBody;
    }
    const withSep = `${sbLower} - `;
    if (vl.startsWith(withSep)) {
      vTrim = vTrim.slice(sbNorm.length + 3).trim();
    } else if (vl.startsWith(`${sbLower} `) && vTrim.length > sbNorm.length) {
      const rest = vTrim.slice(sbNorm.length).trim();
      if (rest.length > 0 && rest.toLowerCase() !== sbLower) vTrim = rest;
    }
    if (!vTrim.length || vTrim.toLowerCase() === sbLower) return speciesBody;
    const low = speciesBody.toLowerCase();
    const vs = vTrim.toLowerCase();
    if (low.endsWith(` - ${vs}`) || low.endsWith(`-${vs}`)) return speciesBody;
    if (speciesBody.includes(" - ")) return speciesBody;
    return `${speciesBody} - ${vTrim}`;
  }
  return speciesBody;
}

export function safeGenusHeadId(groupKey: string): string {
  return (
    groupKey
      .replace(/[^a-zA-Z0-9_-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "genus"
  );
}

export function titleCaseFromSlug(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/** Title-case each word for candidate species label (e.g. `tectonicas` → `Tectonicas`). */
export function titleCaseSpeciesWords(s: string): string {
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function speciesCaptionParts(
  genus: string,
  displayName: string,
): { genusShow: string; epithet: string } {
  const g = genus.trim();
  const d = displayName.trim();
  if (!g) return { genusShow: "", epithet: d };
  const m = d.match(new RegExp(`^${escapeRegExp(g)}\\s+(.+)$`, "i"));
  if (m?.[1]?.trim()) return { genusShow: g, epithet: m[1].trim() };
  return { genusShow: g, epithet: d };
}

/**
 * One genus's species by what tells them apart, for a line that names them side by side: "Aurasus" of "Bacterium
 * Aurasus", "Roseum" of "Brain Tree Roseum", "Roseum" and "Roseum Bioluminescent" of the two Anemones of that colour.
 * The words all names end in go, else the words all of them begin with.
 */
export function shortKindNames(names: readonly string[]): (full: string) => string {
  const words = names.map((n) => n.trim().split(/\s+/));
  const most = Math.min(...words.map((w) => w.length)) - 1;
  const shared = (at: (w: string[], i: number) => string | undefined) => {
    let n = 0;
    while (n < most && words.every((w) => at(w, n) === at(words[0]!, n))) n++;
    return n;
  };
  if (names.length < 2) return (full) => full;
  const tail = shared((w, i) => w[w.length - 1 - i]);
  const head = tail ? 0 : shared((w, i) => w[i]);
  return (full) => {
    const w = full.trim().split(/\s+/);
    return w.slice(head, w.length - tail).join(" ") || full;
  };
}

export const SEVERAL_KINDS_LINE = "More than one kind can grow here, each is sampled on its own.";

/** Whether a genus's rows get {@link SEVERAL_KINDS_LINE}: two or more of them shown, and not all sampled yet. */
export function severalKindsCanGrow(items: BodyComputed["matches"]): boolean {
  const shown = items.filter((m) => !m.unlikely && SEVERAL_KINDS.has(m.entry.genusDataDir));
  return shown.length > 1 && shown.some((m) => m.organicAnalysisComplete !== true);
}

/** Presence probability, or -1 when the ranking model had no opinion about this row. */
function presenceOf(m: BodyComputed["matches"][number]): number {
  const p = m.presenceProbabilityPercent;
  return typeof p === "number" && Number.isFinite(p) ? p : -1;
}

/**
 * Candidates grouped by genus.
 *
 * `genusOrder` is the server's likelihood ranking — `genusDataDir` keys, most likely first. Genera it
 * does not name keep the alphabetical order they have always had, after the ranked ones, so a body
 * with no signal count or no co-occurrence table looks exactly as it did before.
 */
export function groupedSortedMatches(matches: BodyComputed["matches"], genusOrder?: string[] | null) {
  const map = new Map<string, { title: string; items: BodyComputed["matches"] }>();
  for (const m of matches) {
    const rawGenus = m.entry.genus?.trim();
    const key = (rawGenus || m.entry.genusDataDir).toLowerCase();
    const title = rawGenus || titleCaseFromSlug(m.entry.genusDataDir);
    let g = map.get(key);
    if (!g) {
      g = { title, items: [] };
      map.set(key, g);
    }
    g.items.push(m);
  }
  for (const g of map.values()) {
    g.items.sort((a, b) => {
      // Candidates the feeder profile says look nothing like this body sink to the bottom of their
      // genus. They are still shown — see markExomasteryZeroHabitatMatches.
      const ua = a.exomasteryHabitatUnlikely === true;
      const ub = b.exomasteryHabitatUnlikely === true;
      if (ua !== ub) return ua ? 1 : -1;
      // Likeliest first, when the ranking model could score them. It beat sorting by price or by
      // habitat similarity on 398 species: top-1 26.9 % → 36.2 %, top-3 52.5 % → 66.3 %.
      //
      // A row the model could not score sits below the ones it could. That is a statement about the
      // evidence, not about the species: a thin profile is unmeasured, not unlikely (§15.2), and it
      // keeps its own price order among the other unscored rows.
      const ra = presenceOf(a);
      const rb = presenceOf(b);
      if (ra >= 0 !== rb >= 0) return ra >= 0 ? -1 : 1;
      if (ra >= 0 && rb >= 0 && ra !== rb) return rb - ra;
      const pa = a.priceCredits;
      const pb = b.priceCredits;
      if (pa == null && pb == null) return 0;
      if (pa == null) return 1;
      if (pb == null) return -1;
      return pb - pa;
    });
  }
  const rank = new Map((genusOrder ?? []).map((g, i) => [g, i]));
  const rankOf = (items: BodyComputed["matches"]) => {
    const dir = items[0]?.entry.genusDataDir;
    const r = dir ? rank.get(dir) : undefined;
    return r ?? Number.POSITIVE_INFINITY;
  };
  /**
   * A genus is as likely as its likeliest species, so the groups sort on that when the model has
   * scored them. The co-occurrence order (§26) is the fallback: it knows which genera are common in
   * the galaxy, this knows which are likely on *this* body.
   */
  const presenceOfGroup = (items: BodyComputed["matches"]) => Math.max(...items.map(presenceOf), -1);
  return [...map.entries()]
    .map(([groupKey, g]) => ({ groupKey, title: g.title, items: g.items }))
    .sort((a, b) => {
      const pa = presenceOfGroup(a.items);
      const pb = presenceOfGroup(b.items);
      if (pa >= 0 && pb >= 0 && pa !== pb) return pb - pa;
      return (
        rankOf(a.items) - rankOf(b.items) ||
        a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
      );
    });
}

const REASON_FIELD_LABELS: Record<string, string> = {
  PlanetClass: "Planet Class",
  AtmosphereType: "Atmosphere Type",
  SurfaceGravity: "Surface Gravity",
  SurfaceTemperature: "Temperature",
  SurfacePressure: "Pressure",
  Landable: "Landable",
  Volcanism: "Volcanism",
  Source: "Source",
  "Match mode": "Match mode",
  "Foot scan match": "Foot scan match",
  "DB disagreement": "DB vs foot scan",
};

export function labelForReasonField(field: string): string {
  return REASON_FIELD_LABELS[field] ?? field.replace(/([a-z])([A-Z])/g, "$1 $2");
}

const REASON_FIELD_ORDER: string[] = [
  "PlanetClass",
  "AtmosphereType",
  "SurfaceGravity",
  "SurfaceTemperature",
  "SurfacePressure",
  "Landable",
  "Volcanism",
  "Match mode",
  "Foot scan match",
  "DB disagreement",
  "Source",
];

function sortMatchReasons<T extends { field: string }>(reasons: T[]): T[] {
  const rank = (f: string) => {
    const i = REASON_FIELD_ORDER.indexOf(f);
    return i === -1 ? 1_000 : i;
  };
  return [...reasons].sort((a, b) => rank(a.field) - rank(b.field) || a.field.localeCompare(b.field));
}

const PRIMARY_QUAD_FIELDS = new Set([
  "PlanetClass",
  "AtmosphereType",
  "SurfaceGravity",
  "SurfaceTemperature",
  "SurfacePressure",
]);

const TRIVIAL_SOURCE_JSON_RE = /^data\/species\/[^/]+\/[^/]+\.json$/i;

export function speciesMatchExtraReasons(m: SpeciesMatch): MatchReason[] {
  const base = m.reasons.filter((r) => !PRIMARY_QUAD_FIELDS.has(r.field) && r.field !== "Foot scan match");
  const sorted = sortMatchReasons(base);
  const nonSrc = sorted.filter((r) => r.field !== "Source");
  if (nonSrc.length > 0) return nonSrc;
  const src = sorted.find((r) => r.field === "Source");
  if (src?.detail?.trim() && TRIVIAL_SOURCE_JSON_RE.test(src.detail.trim())) return [];
  return sorted;
}

export type MatchQuadCell = {
  key: string;
  label: string;
  value: string;
  pillStyle: CSSProperties;
  onPillClick?: () => void;
  pillTitle?: string;
  openExomasteryModal?: boolean;
};

export function primaryMatchQuad(
  m: SpeciesMatch,
  scan: PlanetScan | null,
  est: EstimatedSurfaceTempBand | null,
  tempUnit: TempUnit,
): MatchQuadCell[] {
  const d = (field: string) => m.reasons.find((r) => r.field === field)?.detail?.trim();

  const planet = d("PlanetClass") || scan?.PlanetClass?.trim() || "—";
  const atmoRaw = d("AtmosphereType") || scan?.AtmosphereType?.trim() || scan?.Atmosphere?.trim() || "";
  const atmo = !atmoRaw || atmoRaw.toLowerCase() === "none" ? "No Atmosphere" : readableAtmosphereLead(atmoRaw);

  let grav = d("SurfaceGravity");
  if (!grav && scan) {
    const { label } = gravityFromScan(scan);
    if (label !== "—") grav = label;
  }
  if (!grav) grav = "—";

  const j = scan?.SurfaceTemperature;
  const journalK = j != null && !Number.isNaN(j) ? j : null;
  const tempLine = formatTemperaturePillLine(journalK, est, tempUnit);
  const tempStyleK = journalK ?? est?.midK ?? NaN;

  const { gEarth } = gravityFromScan(scan);
  const gravStyle = Number.isFinite(gEarth)
    ? gravHeatStyle(gEarth)
    : { borderColor: "#6b7280", color: "#d1d5db", background: "rgba(107,114,128,0.15)" };
  const tempStyle = Number.isFinite(tempStyleK)
    ? tempHeatStyle(tempStyleK)
    : { borderColor: "#6b7280", color: "#d1d5db", background: "rgba(107,114,128,0.15)" };

  const rawP = scan?.SurfacePressure;
  const pressAtm = rawP != null && Number.isFinite(rawP) ? journalPressureToAtm(rawP) : null;
  const pressDisp =
    pressAtm != null && Number.isFinite(pressAtm)
      ? `${pressAtm.toFixed(3)} atm`
      : d("SurfacePressure") || "—";
  const pressStyle =
    pressAtm != null && Number.isFinite(pressAtm)
      ? pressHeatStyle(pressAtm)
      : { borderColor: "#6b7280", color: "#d1d5db", background: "rgba(107,114,128,0.15)" };

  return [
    {
      key: "PlanetClass",
      label: "Type",
      value: planet,
      pillStyle: planetClassPillStyle(planet === "—" ? "" : planet),
    },
    {
      key: "AtmosphereType",
      label: "Atmosphere",
      value: atmo,
      pillStyle: atmospherePillStyle(atmoRaw || atmo),
    },
    { key: "SurfaceGravity", label: "Gravity", value: grav, pillStyle: gravStyle },
    {
      key: "SurfaceTemperature",
      label: "Temperature",
      value: tempLine,
      pillStyle: tempStyle,
      pillTitle: "Cycles Kelvin → Celsius → Fahrenheit (display only)",
    },
    {
      key: "SurfacePressure",
      label: "Pressure",
      value: rawP != null && Number.isFinite(rawP) ? formatPressurePill(rawP, "atm") : pressDisp,
      pillStyle: pressStyle,
      pillTitle: "Journal SurfacePressure normalized to atmospheres when value is Pa scale",
    },
  ];
}

export function footCatalogBadgeText(confirmations: FootCatalogConfirmation[] | undefined): string {
  if (!confirmations?.length) return "FOOT CATALOG";
  const hasA = confirmations.includes("analyse");
  const hasS = confirmations.includes("sample");
  if (hasA && hasS) return "FOOT CATALOG — Analyse + Sample";
  if (hasA) return "FOOT CATALOG — Analyse";
  return "FOOT CATALOG — Sample";
}

export const EXO_PRESENCE_HELP =
  "Chance here %: how likely it is that this species is one of those on this body. It comes from how often the species has been seen at this gravity, temperature, pressure, planet class, atmosphere and star, and, before a DSS, from the genera found on 2.8 million mapped bodies. The chances of a body then add up to its biological signals. Checked on bodies where every species is known, before a DSS: rows it calls 90-100 % turn up 99.9 % of the time, rows under 10 % turn up 1.7 % of the time. Blank when the species has been seen on fewer than 20 bodies: not measured, not unlikely.";

export const EXO_CODEX_VS_EXO_PROFILE_HELP =
  "This species is listed because the body meets its codex conditions. Habitat fit and deck match also need observed bodies for it, and stay blank until enough have been recorded.";

export function exomasteryDetailHasContent(d: ExomasteryDetailDTO | null | undefined): boolean {
  if (!d) return false;
  if ((d.stats?.length ?? 0) > 0) return true;
  if ((d.atmosphereClimateStats?.length ?? 0) > 0) return true;
  return (d.compositionGroups ?? []).some((g) => g.rows.length > 0);
}

/**
 * The photograph of the colour this body is actually going to grow.
 *
 * The app works out the variant from the host star or the body's crust materials, and the commanders
 * are photographing the variants one at a time — `Cactoida-peperatis-Amethyst.jpg` beside
 * `Cactoida-peperatis-Teal.jpg`. Apart, the two facts are worth little; together they let a row show
 * the plant waiting on the surface rather than one of its siblings.
 *
 * It lived inline in `SpeciesCard`, so the hero image was right and the **rows** view was not: a row
 * printed "Cactoida Peperatis - Amethyst" beside a photograph of the Teal one. The owner reported
 * exactly that, and the fix is one rule in one place rather than the same `useMemo` copied twice.
 *
 * "Red or White" (the rule allows more than one) takes the first of those colours somebody has
 * photographed: a plant this body can grow beats the species' default picture, which may be a colour
 * it cannot (owner, 2026-11-02: Concha renibus "Red or White" showed the Aquamarine one while a White
 * was in the tree). The gallery labels each photograph with its colour, so the pick is not hidden.
 *
 * Null for a colour that was not decided (`(unknown)`: the rule had nothing to read) or that nobody
 * has photographed. The caller falls back to the species' own photograph,
 * which is stable rather than random: the same species shows the same picture every time, which
 * matters for a list somebody is scanning down.
 */
export function variantPhotoUrlFor(
  m: Pick<SpeciesMatch, "photoVariants">,
  predictedColour: string | null | undefined,
): string | null {
  const raw = (predictedColour ?? "").trim();
  if (!raw || raw === "(unknown)") return null;
  for (const want of raw.toLowerCase().split(/\s+or\s+/)) {
    const url = m.photoVariants?.find((v) => v.colour.trim().toLowerCase() === want.trim())?.url;
    if (url) return url;
  }
  return null;
}

/** The variant photograph when there is one, otherwise the species' own. Never empty. */
export function heroPhotoUrlFor(
  m: Pick<SpeciesMatch, "photoVariants" | "photoUrl">,
  predictedColour: string | null | undefined,
): string {
  return variantPhotoUrlFor(m, predictedColour) ?? m.photoUrl;
}

/**
 * The cause tag beside a predicted colour (review F-5.2): the star class or material that decided it,
 * "Emerald [G]". Only for a prediction: a colour logged on this body needs no working shown. And only
 * when the server's prediction is the one these hosts and materials give, so the tag never explains
 * a different colour from the one printed.
 */
export function predictedColourCause(
  m: Pick<SpeciesMatch, "entry" | "confirmedColour" | "predictedColour">,
  hostStarType: string | null | undefined,
  hostStarTypes: readonly (string | null | undefined)[] | null | undefined,
  materials: PlanetScan["materials"] | null | undefined,
): string | null {
  if (m.confirmedColour) return null;
  const hosts = hostStarType ? [hostStarType] : hostStarTypes;
  const local = hostStarType
    ? candidateMorphColorShortLabel(m.entry, hostStarType, materials)
    : candidateMorphColorShortLabelForHosts(m.entry, hostStarTypes, materials);
  if (m.predictedColour != null && m.predictedColour !== local) return null;
  return candidateMorphColorCause(m.entry, hosts, materials);
}
