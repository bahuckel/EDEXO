import type {
  EncyclopediaExomasteryFieldDTO,
  EncyclopediaExomasteryFocusBodyDTO,
  EncyclopediaExomasteryPlanetsResponseDTO,
  EncyclopediaExomasterySectionDTO,
  ExplorationScanRecord,
  PlanetScan,
  SpeciesEntry,
} from "../shared/types.js";
import {
  exomasteryCompositionRollupDisplay,
  exomasteryPathTailLower,
  exomasteryRollupValueDisplay,
  buildExomasteryDetail,
  buildNumericDistributionDto,
  exomasteryHabitatQualityPercent,
  exomasteryObservationForProfilePath,
  feederProfileBodyCount,
  formatExomasteryNum,
  formatPathLabel,
  loadExomasteryProfile,
  type ExomasteryNumericRollup,
  type ExomasteryProfileV1,
} from "./exomasteryProfile.js";
import { mergeScanForExomastery } from "./footScannedCatalog.js";
import { shouldOmitExomasterySciencePath } from "./exomasteryPathHygiene.js";
import { buildSpeciesMatchContext } from "./speciesMatchContext.js";
import { journalHostObservationFromSpeciesContext } from "./journalHostObservation.js";
import type { GameStateStore } from "./gameState.js";
import { bodyKey } from "../shared/bodyKey.js";
import { bodyTabLabel, resolveStarForBodyTab } from "./bodyTabLabel.js";

function deviationToTier(pct: number): EncyclopediaExomasteryFieldDTO["tier"] {
  if (pct < 1) return "blue";
  if (pct <= 5) return "green";
  if (pct <= 7.5) return "yellow";
  if (pct <= 10) return "orange";
  return "red";
}

function encyclopediaRollupDisplay(path: string, raw: number): { displayNumber: number; suffix: string } {
  const low = path.toLowerCase();
  if (
    low.includes(".materials.") ||
    (low.includes("materials") && low.includes("body")) ||
    (low.includes("atmosphere") && low.includes("composition")) ||
    (low.includes("solid") && low.includes("composition"))
  ) {
    return exomasteryCompositionRollupDisplay(raw);
  }
  return exomasteryRollupValueDisplay(path, raw);
}

const EXO_SECTION_ORDER = ["Atmosphere", "Crust & surface", "Orbit & location", "Miscellaneous"] as const;

function buildOrderedSections(
  fields: EncyclopediaExomasteryFieldDTO[],
  sectionFor: (f: EncyclopediaExomasteryFieldDTO) => string,
): EncyclopediaExomasterySectionDTO[] {
  const buckets = new Map<string, EncyclopediaExomasteryFieldDTO[]>();
  for (const f of fields) {
    const t = sectionFor(f);
    const arr = buckets.get(t) ?? [];
    arr.push(f);
    buckets.set(t, arr);
  }
  const seenTitles = new Set<string>();
  const out: EncyclopediaExomasterySectionDTO[] = [];
  for (const title of EXO_SECTION_ORDER) {
    const fs = buckets.get(title);
    if (fs?.length) {
      out.push({ title, fields: fs });
      seenTitles.add(title);
    }
  }
  for (const [title, fs] of buckets) {
    if (!seenTitles.has(title) && fs.length) out.push({ title, fields: fs });
  }
  return out;
}

function profilePathSection(path: string): string {
  const low = path.toLowerCase();
  if (/\bid64\b|systemid64|bodyid64/i.test(low)) {
    return "Miscellaneous";
  }
  if (
    /body_?id|system_?address|(^|[._])id($|[._])|edsm|market|sqlite/i.test(low) ||
    low.endsWith(".id") ||
    low.includes("sqlite")
  ) {
    return "Miscellaneous";
  }
  if (
    low.includes("atmospherecomposition") ||
    low.includes("atmosphere_composition") ||
    (low.includes("atmosphere") && low.includes("composition"))
  ) {
    return "Atmosphere";
  }
  if (
    low.includes("semimajor") ||
    low.includes("semi_major") ||
    low.includes("orbital") ||
    low.includes("eccentric") ||
    (low.includes("distance") && (low.includes("ls") || low.includes("star") || low.includes("arrival")))
  ) {
    return "Orbit & location";
  }
  if (low.includes("pressure") || (low.includes("atmosphere") && !low.includes("composition")))
    return "Atmosphere";
  if (
    low.includes("solidcomposition") ||
    low.includes("solid_composition") ||
    low.includes("materials") ||
    low.includes("volcanism") ||
    low.includes("gravity") ||
    low.includes("radius") ||
    low.includes("temperature") ||
    low.includes("temp") ||
    low.includes("landable") ||
    low.includes("terraform") ||
    low.includes("planetclass") ||
    low.includes("planet_class")
  ) {
    return "Crust & surface";
  }
  return "Crust & surface";
}

function buildProfileNumericField(
  labelPath: string,
  displayPath: string,
  r: ExomasteryNumericRollup,
  id: string,
  currentValue: number | null = null,
): EncyclopediaExomasteryFieldDTO {
  const modeRaw = r.mode ?? r.mean;
  const meanRaw = r.mean;
  const den = Math.max(Math.abs(meanRaw), 1e-12);
  const deviationPercent = (Math.abs(modeRaw - meanRaw) / den) * 100;

  const dMode = encyclopediaRollupDisplay(displayPath, modeRaw);
  const dMean = encyclopediaRollupDisplay(displayPath, meanRaw);
  const typicalDisplay = `${formatExomasteryNum(dMean.displayNumber)}${dMean.suffix}`;
  const modeDisplay = `${formatExomasteryNum(dMode.displayNumber)}${dMode.suffix}`;
  const valueDisplay = `mode ${modeDisplay} · μ ${typicalDisplay}`;
  const deviationDisplay = `${Math.round(deviationPercent * 10) / 10}%`;

  const dMin = encyclopediaRollupDisplay(displayPath, r.min);
  const dMax = encyclopediaRollupDisplay(displayPath, r.max);
  const ctxParts = [
    `min ${formatExomasteryNum(dMin.displayNumber)}${dMin.suffix} · max ${formatExomasteryNum(dMax.displayNumber)}${dMax.suffix}`,
    typeof r.count === "number" ? `n=${r.count}` : null,
    typeof r.modeCount === "number" ? `modeCount=${r.modeCount}` : null,
  ].filter(Boolean);

  const distribution = buildNumericDistributionDto(displayPath, r, currentValue);

  return {
    id,
    columnKey: labelPath,
    label: formatPathLabel(labelPath),
    valueDisplay,
    typicalDisplay,
    modeDisplay,
    deviationDisplay,
    tier: deviationToTier(deviationPercent),
    deviationPercent: Math.round(deviationPercent * 100) / 100,
    contextNote: ctxParts.join(" · "),
    distribution,
  };
}

function buildProfileCategoricalField(
  path: string,
  counts: Record<string, number>,
  id: string,
): EncyclopediaExomasteryFieldDTO {
  const entries = Object.entries(counts).filter(([, c]) => c > 0);
  const total = entries.reduce((s, [, c]) => s + c, 0);
  let modeLabel = "";
  let modeC = -1;
  for (const [k, c] of entries) {
    if (c > modeC) {
      modeC = c;
      modeLabel = k;
    }
  }
  const k = Math.max(entries.length, 1);
  const uniform = 100 / k;
  const modeShare = total > 0 ? (modeC / total) * 100 : 0;
  const deviationPercent = uniform > 1e-9 ? (Math.abs(modeShare - uniform) / uniform) * 100 : 0;

  const deviationDisplay = `${Math.round(deviationPercent * 10) / 10}%`;
  const typicalDisplay = `${formatExomasteryNum(uniform)}% bucket`;
  const modeDisplay = `"${modeLabel}" (${formatExomasteryNum(modeShare)}%)`;

  return {
    id,
    columnKey: path,
    label: formatPathLabel(path),
    valueDisplay: `mode "${modeLabel}" (${formatExomasteryNum(modeShare)}%) · uniform ${formatExomasteryNum(uniform)}%`,
    typicalDisplay,
    modeDisplay,
    deviationDisplay,
    tier: deviationToTier(deviationPercent),
    deviationPercent: Math.round(deviationPercent * 100) / 100,
    contextNote: `total n=${total} · ${k} buckets`,
  };
}

/** Same habitat math as Candidate species → Similarity index; works for any species with a feeder profile. */
export function buildEncyclopediaFocusBodyMatch(
  store: GameStateStore,
  profile: ExomasteryProfileV1,
  focusBodyKey: string,
): EncyclopediaExomasteryFocusBodyDTO {
  const key = focusBodyKey.trim();
  const b = store.bodies.get(key);
  if (!b) {
    return {
      bodyKey: key,
      bodyTabLabel: key,
      starSystem: "—",
      planetClass: null,
      habitatMatchPercent: null,
      unavailableReason:
        "That body is not in the current system’s bio tab list — select a BODY on the main screen (or sync journals) before comparing in the Encyclopedia.",
      detail: null,
    };
  }
  const sk = bodyKey(b.systemAddress, b.bodyId);
  const explorationRec = store.explorationScans.get(sk) ?? null;
  const mergedScan = mergeScanForExomastery(b.scan, explorationRec);
  const tab = bodyTabLabel(b, store);
  const star = resolveStarForBodyTab(b, store);
  if (!mergedScan?.PlanetClass?.trim()) {
    return {
      bodyKey: key,
      bodyTabLabel: tab,
      starSystem: star,
      planetClass: null,
      habitatMatchPercent: null,
      unavailableReason:
        "No merged detailed planetary scan for this body yet — FSS / Detail Scan lines in the journal are required (class, materials, atmosphere).",
      detail: null,
    };
  }
  const speciesMatchCtx = buildSpeciesMatchContext(b, store);
  const journalHost = journalHostObservationFromSpeciesContext(speciesMatchCtx);
  const hq = exomasteryHabitatQualityPercent(profile, mergedScan, explorationRec ?? undefined, journalHost);
  const detail = buildExomasteryDetail(profile, mergedScan, explorationRec ?? undefined, journalHost);
  return {
    bodyKey: key,
    bodyTabLabel: tab,
    starSystem: star,
    planetClass: mergedScan.PlanetClass ?? null,
    habitatMatchPercent: hq,
    unavailableReason: null,
    detail,
  };
}

export function buildEncyclopediaExomasteryFromProfile(
  entry: SpeciesEntry,
  profile: ExomasteryProfileV1,
  fieldCtx?: {
    focusScan: PlanetScan | null;
    focusRec: ExplorationScanRecord | null;
  },
): EncyclopediaExomasteryPlanetsResponseDTO | null {
  const materialKeysLower = new Set(Object.keys(profile.materials).map((k) => k.toLowerCase()));
  const atmoKeysLower = new Set(Object.keys(profile.atmosphereComposition).map((k) => k.toLowerCase()));
  const solidKeysLower = new Set(Object.keys(profile.solidComposition ?? {}).map((k) => k.toLowerCase()));

  const fields: EncyclopediaExomasteryFieldDTO[] = [];
  let idx = 0;
  const nid = () => `exo-prof-${idx++}`;

  const obsVal = (displayPath: string): number | null => {
    if (!fieldCtx?.focusScan) return null;
    const o = exomasteryObservationForProfilePath(
      displayPath,
      fieldCtx.focusScan,
      fieldCtx.focusRec ?? undefined,
    );
    return o.known ? o.value : null;
  };

  for (const [path, r] of Object.entries(profile.numerics)) {
    if (shouldOmitExomasterySciencePath(path)) continue;
    const tail = exomasteryPathTailLower(path);
    if (materialKeysLower.has(tail) || atmoKeysLower.has(tail) || solidKeysLower.has(tail)) continue;
    fields.push(buildProfileNumericField(path, path, r, nid(), obsVal(path)));
  }

  for (const [el, r] of Object.entries(profile.materials)) {
    const displayPath = el.includes(".") ? el : `body.materials.${el}`;
    if (shouldOmitExomasterySciencePath(displayPath)) continue;
    fields.push(buildProfileNumericField(el, displayPath, r, nid(), obsVal(displayPath)));
  }
  for (const [el, r] of Object.entries(profile.atmosphereComposition)) {
    const displayPath = el.includes(".") ? el : `body.atmosphereComposition.${el}`;
    if (shouldOmitExomasterySciencePath(displayPath)) continue;
    fields.push(buildProfileNumericField(el, displayPath, r, nid(), obsVal(displayPath)));
  }
  for (const [el, r] of Object.entries(profile.solidComposition ?? {})) {
    const displayPath = el.includes(".") ? el : `body.solidComposition.${el}`;
    if (shouldOmitExomasterySciencePath(displayPath)) continue;
    fields.push(buildProfileNumericField(el, displayPath, r, nid(), obsVal(displayPath)));
  }
  for (const [path, counts] of Object.entries(profile.categorical ?? {})) {
    if (shouldOmitExomasterySciencePath(path)) continue;
    fields.push(buildProfileCategoricalField(path, counts, nid()));
  }

  if (fields.length === 0) return null;

  const sections = buildOrderedSections(fields, (f) => profilePathSection(f.columnKey));
  const flatFields = sections.flatMap((s) => s.fields);

  return {
    speciesEntryId: entry.id,
    displayName: entry.displayName,
    genusDataDir: entry.genusDataDir,
    sampleCount: feederProfileBodyCount(profile),
    source: "profile",
    planets: [
      {
        index: 0,
        title: "Feeder profile (mode vs mean)",
        sections,
        fields: flatFields,
      },
    ],
  };
}

export function buildEncyclopediaExomasteryPlanetsPayload(
  projectRoot: string,
  entry: SpeciesEntry,
  store?: GameStateStore | null,
  focusBodyKey?: string | null,
): EncyclopediaExomasteryPlanetsResponseDTO | null {
  const profile = loadExomasteryProfile(projectRoot, entry);
  if (!profile) return null;
  const fbKey = (focusBodyKey?.trim() || store?.uiSelectedBodyKey || "").trim() || null;
  let focusScan: PlanetScan | null = null;
  let focusRec: ExplorationScanRecord | null = null;
  const b = fbKey ? store?.bodies.get(fbKey) : undefined;
  if (store && b) {
    focusRec = store.explorationScans.get(bodyKey(b.systemAddress, b.bodyId)) ?? null;
    focusScan = mergeScanForExomastery(b.scan, focusRec);
  }
  const fromProfile = buildEncyclopediaExomasteryFromProfile(entry, profile, { focusScan, focusRec });
  if (fromProfile && store && fbKey) fromProfile.focusBody = buildEncyclopediaFocusBodyMatch(store, profile, fbKey);
  return fromProfile;
}
