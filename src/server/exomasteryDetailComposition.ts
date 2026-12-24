/**
 * The composition half of {@link buildExomasteryDetail}: crust materials, atmosphere gases and solid composition
 * against the profile's rollups, the journal's extra elements the profile never saw, and the groups the modal
 * draws from them (split out of exomasteryDetail.ts, 1.4.4 §4).
 */
import type {
  ExomasteryCompositionGroupDTO,
  ExomasteryCompositionSummaryDTO,
  ExomasteryStatDetailDTO,
} from "../shared/types.js";
import { atmosphereCompositionKey } from "../shared/scanAtmosphereMatch.js";
import {
  crustMaterialValue,
  atmoGasValue,
  collectJournalMaterialElementNames,
  collectJournalAtmosphereGasNames,
  collectJournalSolidKeys,
  solidValue,
} from "./exomasteryBodyValues.js";
import { formatExomasteryNum } from "./exomasteryFormat.js";
import type { ExomasteryNumericRollup } from "./exomasteryProfileFile.js";
import { compositionChevron, similarityToRollupComposition } from "./exomasteryHabitat.js";
import { buildCompositionDistributionDto } from "./exomasteryDistribution.js";
import type { ExomasteryDetailContext } from "./exomasteryDetailStats.js";

/** The three composition lists and the match scores behind each group's summary. */
export interface ExomasteryCompositionRows {
  crustRows: ExomasteryStatDetailDTO[];
  crustScores: { label: string; score: number }[];
  atmoRows: ExomasteryStatDetailDTO[];
  atmoScores: { label: string; score: number }[];
  solidRows: ExomasteryStatDetailDTO[];
  solidScores: { label: string; score: number }[];
}

function summarizeCompositionMatch(
  items: { label: string; score: number }[],
): ExomasteryCompositionSummaryDTO {
  if (items.length === 0) {
    return { overallMatchPercent: null, best: null, worst: null };
  }
  const avg = items.reduce((s, x) => s + x.score, 0) / items.length;
  const sorted = [...items].sort((a, b) => a.score - b.score);
  const worst = sorted[0]!;
  const best = sorted[sorted.length - 1]!;
  return {
    overallMatchPercent: Math.round(avg * 10) / 10,
    best: { label: best.label, matchPercent: Math.round(best.score * 10) / 10 },
    worst: { label: worst.label, matchPercent: Math.round(worst.score * 10) / 10 },
  };
}

function makeCompRow(
  nid: () => string,
  kind: "material" | "atmosphere" | "solid",
  chartKey: string,
  el: string,
  rollup: ExomasteryNumericRollup,
  cur: { v: number | null; known: boolean },
): ExomasteryStatDetailDTO {
  const mode = rollup.mode ?? rollup.mean;
  const missing = !cur.known;
  const curN = cur.known ? (cur.v ?? 0) : NaN;
  const dpp = cur.known && Number.isFinite(mode) ? Math.round(Math.abs(curN - mode) * 10) / 10 : null;
  let relVsTyp: number | null = null;
  let diffHuge = false;
  if (cur.known && Number.isFinite(mode) && Math.abs(mode) > 1e-6) {
    const raw = (Math.abs(curN - mode) / Math.abs(mode)) * 100;
    if (raw > 200) diffHuge = true;
    else relVsTyp = Math.round(raw * 10) / 10;
  }
  const curForComp = cur.known ? (cur.v ?? null) : null;
  return {
    id: nid(),
    kind,
    chartPath: chartKey,
    label: el,
    typicalDisplay: `${formatExomasteryNum(mode)}%`,
    currentDisplay: missing ? "—" : `${formatExomasteryNum(cur.v ?? 0)}%`,
    isMissing: missing,
    diffPoints: dpp,
    diffRelativePercent: relVsTyp,
    diffHuge,
    chevron: compositionChevron(curN, mode, missing),
    compact: true,
    distribution: buildCompositionDistributionDto(chartKey, rollup, curForComp, cur.known),
  };
}

/** The profile's own materials, gases and solids, each against this body. */
function compositionRowsFromProfile(c: ExomasteryDetailContext): ExomasteryCompositionRows {
  const { profile, scan, rec, nid } = c;
  const crustRows: ExomasteryStatDetailDTO[] = [];
  const crustScores: { label: string; score: number }[] = [];
  for (const [el, r] of Object.entries(profile.materials)) {
    const cur = crustMaterialValue(scan, rec, el);
    crustRows.push(makeCompRow(nid, "material", `material:${el}`, el, r, cur));
    if (cur.known) {
      crustScores.push({
        label: el,
        score: similarityToRollupComposition(cur.v ?? 0, r) * 100,
      });
    }
  }

  const atmoRows: ExomasteryStatDetailDTO[] = [];
  const atmoScores: { label: string; score: number }[] = [];
  for (const [el, r] of Object.entries(profile.atmosphereComposition)) {
    const cur = atmoGasValue(scan, rec, el);
    atmoRows.push(makeCompRow(nid, "atmosphere", `atmosphere:${el}`, el, r, cur));
    if (cur.known) {
      atmoScores.push({
        label: el,
        score: similarityToRollupComposition(cur.v ?? 0, r) * 100,
      });
    }
  }

  const solidRows: ExomasteryStatDetailDTO[] = [];
  const solidScores: { label: string; score: number }[] = [];
  for (const [el, r] of Object.entries(profile.solidComposition ?? {})) {
    const cur = solidValue(scan, rec, el);
    solidRows.push(makeCompRow(nid, "solid", `solid:${el}`, el, r, cur));
    if (cur.known) {
      solidScores.push({
        label: el,
        score: similarityToRollupComposition(cur.v ?? 0, r) * 100,
      });
    }
  }
  return { crustRows, crustScores, atmoRows, atmoScores, solidRows, solidScores };
}

/** What the journal names on this body that the profile has no rollup for: shown, with no typical value. */
function addJournalExtraCompositionRows(c: ExomasteryDetailContext, rows: ExomasteryCompositionRows): void {
  const { profile, scan, rec, nid } = c;
  const { crustRows, atmoRows, solidRows } = rows;
  const profMatLower = new Set(Object.keys(profile.materials).map((k) => k.toLowerCase()));
  for (const name of collectJournalMaterialElementNames(scan, rec)) {
    const low = name.toLowerCase();
    if (profMatLower.has(low)) continue;
    const cur = crustMaterialValue(scan, rec, name);
    if (!cur.known) continue;
    crustRows.push({
      id: nid(),
      kind: "material",
      chartPath: `material:journal-extra:${low}`,
      label: name,
      typicalDisplay: "—",
      currentDisplay: `${formatExomasteryNum(cur.v ?? 0)}%`,
      isMissing: false,
      diffPoints: null,
      diffRelativePercent: null,
      diffHuge: false,
      chevron: "none",
      compact: true,
    });
  }

  // By key: the journal's "CarbonDioxide" is the profile's "Carbon dioxide", not a second gas.
  const profGases = new Set(Object.keys(profile.atmosphereComposition).map(atmosphereCompositionKey));
  for (const name of collectJournalAtmosphereGasNames(scan, rec)) {
    const low = name.toLowerCase();
    if (profGases.has(atmosphereCompositionKey(name))) continue;
    const cur = atmoGasValue(scan, rec, name);
    if (!cur.known) continue;
    atmoRows.push({
      id: nid(),
      kind: "atmosphere",
      chartPath: `atmosphere:journal-extra:${low}`,
      label: name,
      typicalDisplay: "—",
      currentDisplay: `${formatExomasteryNum(cur.v ?? 0)}%`,
      isMissing: false,
      diffPoints: null,
      diffRelativePercent: null,
      diffHuge: false,
      chevron: "none",
      compact: true,
    });
  }

  const profSolidLower = new Set(Object.keys(profile.solidComposition ?? {}).map((k) => k.toLowerCase()));
  for (const key of collectJournalSolidKeys(scan, rec)) {
    if (profSolidLower.has(key.toLowerCase())) continue;
    const cur = solidValue(scan, rec, key);
    if (!cur.known) continue;
    solidRows.push({
      id: nid(),
      kind: "solid",
      chartPath: `solid:journal-extra:${key.toLowerCase()}`,
      label: key,
      typicalDisplay: "—",
      currentDisplay: cur.v != null && Number.isFinite(cur.v) ? `${formatExomasteryNum(cur.v)}%` : "—",
      isMissing: false,
      diffPoints: null,
      diffRelativePercent: null,
      diffHuge: false,
      chevron: "none",
      compact: true,
    });
  }
}

/** The profile's rows, then the journal's extras, each list sorted closest first. */
export function buildCompositionRows(c: ExomasteryDetailContext): ExomasteryCompositionRows {
  const rows = compositionRowsFromProfile(c);
  addJournalExtraCompositionRows(c, rows);

  const byCompDiff = (a: ExomasteryStatDetailDTO, b: ExomasteryStatDetailDTO) =>
    (a.diffPoints ?? 9999) - (b.diffPoints ?? 9999) || a.label.localeCompare(b.label);
  rows.crustRows.sort(byCompDiff);
  rows.atmoRows.sort(byCompDiff);
  rows.solidRows.sort(byCompDiff);
  return rows;
}

/** Crust & surface (solids, then materials) and the atmosphere's gases, each with its match summary. */
export function buildCompositionGroups(rows: ExomasteryCompositionRows): ExomasteryCompositionGroupDTO[] {
  const { crustRows, crustScores, atmoRows, atmoScores, solidRows, solidScores } = rows;
  const compositionGroups: ExomasteryCompositionGroupDTO[] = [];
  if (solidRows.length > 0 || crustRows.length > 0) {
    compositionGroups.push({
      id: "crust",
      title: "Crust & surface",
      summary: summarizeCompositionMatch([...solidScores, ...crustScores]),
      rows: [...solidRows, ...crustRows],
    });
  }
  if (atmoRows.length) {
    compositionGroups.push({
      id: "atmosphere",
      title: "Atmosphere composition (gases)",
      summary: summarizeCompositionMatch(atmoScores),
      rows: atmoRows,
    });
  }
  return compositionGroups;
}
