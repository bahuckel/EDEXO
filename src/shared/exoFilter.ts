/**
 * The exobiology filter (owner, 2026-12-23; it replaces the Bacterium switch): which species and bodies the commander
 * wants on screen. It works on what is **shown**, after the chances: a species left out still competes for the body's
 * signals, so every percentage is the same with and without a filter.
 *
 * Empty for everybody to start with: nothing is hidden until he sets something. It counts on the body tabs, the
 * candidate list, the HUD and the System map; never in sale values, discoveries, achievements or the backlog.
 *
 * One pure test for the app, the HUD's push and the map, so the three can never disagree.
 */
import type { BodyComputed, SpeciesMatch } from "./types.js";
import { RARITY_TIERS, type RarityTier } from "./speciesRarity.js";
import { footfallCertainty, footfallPrice, type FootfallCertainty } from "./footfallValue.js";
import { bodyGenusProgress } from "./genusProgress.js";
import { journalSurfaceGravityToG } from "./journalPhysics.js";

/** New codex entries: no matter / shown even outside the rest of the filter / nothing else shown. */
export type ExoFilterCodex = "any" | "also" | "only";
/** What counts as new: in this region, anywhere in his codex, or a first by anybody in this region. */
export type ExoFilterCodexKind = "region" | "anywhere" | "first";
/** First footfall: no matter / not known to be taken / known to be free. */
export type ExoFilterFootfall = "any" | "possible" | "free";

export interface ExoFilter {
  /* Species */
  /** List price in credits, without the first-footfall bonus. */
  minCredits: number | null;
  maxCredits: number | null;
  /** Genera switched off (`SpeciesEntry.genusDataDir`). */
  hiddenGenera: string[];
  /** Species switched off (`SpeciesEntry.id`). */
  hiddenSpecies: string[];
  hiddenRarities: RarityTier[];
  codex: ExoFilterCodex;
  codexKind: ExoFilterCodexKind;
  /** Percent. */
  minChance: number | null;
  /** Metres between two samples of the genus. */
  maxSampleDistanceM: number | null;
  /* Bodies */
  footfall: ExoFilterFootfall;
  maxGravityG: number | null;
  maxArrivalLs: number | null;
  minTempK: number | null;
  maxTempK: number | null;
  minSignals: number | null;
  /** Bodies with a finished analysis for every signal. */
  hideFinished: boolean;
  /* Prices (hides nothing) */
  /** The body tabs, the candidate lists and the HUD: five times the list price where nobody has landed yet. */
  footfallPrices: boolean;
}

export const EMPTY_EXO_FILTER: Readonly<ExoFilter> = Object.freeze({
  minCredits: null,
  maxCredits: null,
  hiddenGenera: [],
  hiddenSpecies: [],
  hiddenRarities: [],
  codex: "any",
  codexKind: "region",
  minChance: null,
  maxSampleDistanceM: null,
  footfall: "any",
  maxGravityG: null,
  maxArrivalLs: null,
  minTempK: null,
  maxTempK: null,
  minSignals: null,
  hideFinished: false,
  footfallPrices: true,
});

/* ------------------------------------------------------------------ reading one back */

const num = (v: unknown, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(v, max) : null;
const oneOf = <T extends string>(v: unknown, all: readonly T[], def: T): T => (all.includes(v as T) ? (v as T) : def);
const names = (v: unknown): string[] =>
  Array.isArray(v)
    ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 80))].slice(0, 500).sort()
    : [];

/** A filter from a settings file or a request: known fields only, each in its bounds; anything else reads as not set. */
export function parseExoFilter(raw: unknown): ExoFilter {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const tiers = RARITY_TIERS.map((t) => t.tier);
  return {
    minCredits: num(r.minCredits, 1e9),
    maxCredits: num(r.maxCredits, 1e9),
    hiddenGenera: names(r.hiddenGenera),
    hiddenSpecies: names(r.hiddenSpecies),
    hiddenRarities: tiers.filter((t) => Array.isArray(r.hiddenRarities) && r.hiddenRarities.includes(t)),
    codex: oneOf(r.codex, ["any", "also", "only"] as const, "any"),
    codexKind: oneOf(r.codexKind, ["region", "anywhere", "first"] as const, "region"),
    minChance: num(r.minChance, 100),
    maxSampleDistanceM: num(r.maxSampleDistanceM, 10_000),
    footfall: oneOf(r.footfall, ["any", "possible", "free"] as const, "any"),
    maxGravityG: num(r.maxGravityG, 100),
    maxArrivalLs: num(r.maxArrivalLs, 1e8),
    minTempK: num(r.minTempK, 10_000),
    maxTempK: num(r.maxTempK, 10_000),
    minSignals: num(r.minSignals, 20),
    hideFinished: r.hideFinished === true,
    // On unless he took the tick out (owner, 2026-12-23).
    footfallPrices: r.footfallPrices !== false,
  };
}

function speciesRuleCount(f: ExoFilter): number {
  return [
    f.minCredits != null || f.maxCredits != null,
    f.hiddenGenera.length > 0 || f.hiddenSpecies.length > 0,
    f.hiddenRarities.length > 0,
    // "Also" adds to what the other rules leave; alone it hides nothing.
    f.codex === "only",
    f.minChance != null,
    f.maxSampleDistanceM != null,
  ].filter(Boolean).length;
}

function bodyRuleCount(f: ExoFilter): number {
  return [
    f.footfall !== "any",
    f.maxGravityG != null,
    f.maxArrivalLs != null,
    f.minTempK != null || f.maxTempK != null,
    f.minSignals != null,
    f.hideFinished,
  ].filter(Boolean).length;
}

/** How many of its rules can hide something: the number on the Filter button, 0 when everything is shown. */
export const exoFilterRules = (f: ExoFilter): number => speciesRuleCount(f) + bodyRuleCount(f);

/* ------------------------------------------------------------------ species */

/** What the species test reads of a row: a decorated one, or the map's own with only the entry and the chance. */
export type ExoFilterRow = Pick<SpeciesMatch, "entry"> & Partial<SpeciesMatch>;

/** Sampled or scanned on this body by him: always shown, whatever the filter says. */
export const isOwnFind = (m: ExoFilterRow): boolean =>
  m.organicAnalysisComplete === true ||
  m.sampledHere === true ||
  m.confirmedByCompositionScan === true ||
  m.loggedBy === "you";

function isCodexNew(m: ExoFilterRow, kind: ExoFilterCodexKind): boolean {
  if (kind === "first") return m.codexFirst === true;
  if (kind === "anywhere") return m.notInCodex === true;
  return m.codexNew === true;
}

/** Whether the species rules let a row through. An unknown price, rarity or chance never hides one. */
export function speciesPassesFilter(m: ExoFilterRow, f: ExoFilter, priceCredits: number | null | undefined = m.priceCredits): boolean {
  if (isOwnFind(m)) return true;
  const fresh = f.codex !== "any" && isCodexNew(m, f.codexKind);
  if (f.codex === "also" && fresh) return true;
  if (f.codex === "only" && !fresh) return false;
  if (priceCredits != null) {
    if (f.minCredits != null && priceCredits < f.minCredits) return false;
    if (f.maxCredits != null && priceCredits > f.maxCredits) return false;
  }
  if (f.hiddenGenera.includes(m.entry.genusDataDir) || f.hiddenSpecies.includes(m.entry.id)) return false;
  if (f.hiddenRarities.length) {
    const tier = m.regionRarity?.found && m.regionRarity.tier ? m.regionRarity.tier : m.entry.rarity?.tier;
    if (tier && f.hiddenRarities.includes(tier)) return false;
  }
  const chance = m.presenceProbabilityPercent;
  if (f.minChance != null && typeof chance === "number" && chance < f.minChance) return false;
  const gap = m.entry.genusMinSampleDistanceM;
  if (f.maxSampleDistanceM != null && gap != null && gap > f.maxSampleDistanceM) return false;
  return true;
}

/* ------------------------------------------------------------------ bodies */

type BodyFacts = Pick<BodyComputed, "state" | "mergedScan" | "matches"> &
  Partial<Pick<BodyComputed, "exoPayoutRange" | "footfallFacts" | "estimatedSurfaceTempK">>;

/** The body's first-footfall answer, "unknown" while nothing has said. */
export function bodyFootfallOf(b: Partial<Pick<BodyComputed, "exoPayoutRange" | "footfallFacts">>): FootfallCertainty {
  const said = b.exoPayoutRange ?? b.footfallFacts;
  return said
    ? footfallCertainty({ journalWasFootfalled: said.journalWasFootfalled, commanderFirstFootfall: said.commanderFirstFootfall })
    : "unknown";
}

/** Every signal has its finished analysis. */
export function bodyFinished(b: Pick<BodyFacts, "state">): boolean {
  const signals = b.state.biologicalSignals ?? 0;
  if (signals <= 0) return false;
  const done = bodyGenusProgress(b.state.genusHints, b.state.organicGenusLocks, null).filter((r) => r.status === "done");
  return done.length >= signals;
}

/** Why the body rules leave this body out, as shown to him; null when they do not. What is not known never does. */
export function bodyFilterReason(b: BodyFacts, f: ExoFilter): string | null {
  const scan = b.mergedScan;
  const foot = bodyFootfallOf(b);
  if (f.footfall !== "any" && foot === "walked") return "somebody has landed here already";
  if (f.footfall === "free" && foot !== "unwalked") return "nobody knows yet whether the first footfall is free";
  const g = scan?.SurfaceGravity != null ? journalSurfaceGravityToG(scan.SurfaceGravity) : null;
  if (f.maxGravityG != null && g != null && g > f.maxGravityG) return `gravity ${g.toFixed(2)} g is over ${f.maxGravityG} g`;
  const ls = scan?.distanceFromArrivalLs;
  if (f.maxArrivalLs != null && ls != null && ls > f.maxArrivalLs)
    return `${Math.round(ls).toLocaleString("en-US")} ls from arrival is over ${f.maxArrivalLs.toLocaleString("en-US")} ls`;
  const k = scan?.SurfaceTemperature ?? b.estimatedSurfaceTempK?.midK ?? null;
  if (k != null && f.minTempK != null && k < f.minTempK) return `${Math.round(k)} K is under ${f.minTempK} K`;
  if (k != null && f.maxTempK != null && k > f.maxTempK) return `${Math.round(k)} K is over ${f.maxTempK} K`;
  const signals = b.state.biologicalSignals;
  if (f.minSignals != null && signals != null && signals < f.minSignals)
    return `${signals} biological signal${signals === 1 ? " is" : "s are"} fewer than ${f.minSignals}`;
  if (f.hideFinished && bodyFinished(b)) return "every signal here is analysed";
  return null;
}

/* ------------------------------------------------------------------ one body, filtered */

export interface ExoFilterView {
  /** The rows to show, the unlikely ones included, in the order given. */
  shown: SpeciesMatch[];
  /** The rows the filter leaves out, likeliest first; the unlikely ones are not listed here. */
  hidden: SpeciesMatch[];
  /** False: nothing here is what he is looking for. It goes to the back and is never opened by itself. */
  match: boolean;
  /** The body rule that leaves the whole body out, or null. */
  bodyReason: string | null;
}

/** Listed with the candidates, not behind "show unlikely": what is likely here, and what he sampled here whatever it is. */
export const isListed = (m: Pick<SpeciesMatch, "unlikely" | "sampledHere">): boolean => !m.unlikely || m.sampledHere === true;
const views = new WeakMap<object, { filter: ExoFilter; view: ExoFilterView }>();

/** A body through the filter. Kept while the body and the filter are the same objects. */
export function exoFilterView(b: BodyFacts, f: ExoFilter): ExoFilterView {
  const kept = views.get(b);
  if (kept && kept.filter === f) return kept.view;
  const view = buildView(b, f);
  views.set(b, { filter: f, view });
  return view;
}

function buildView(b: BodyFacts, f: ExoFilter): ExoFilterView {
  if (exoFilterRules(f) === 0) return { shown: b.matches, hidden: [], match: true, bodyReason: null };
  const bodyReason = bodyFilterReason(b, f);
  const shown = b.matches.filter((m) => (bodyReason ? isOwnFind(m) : speciesPassesFilter(m, f)));
  const kept = new Set(shown);
  const hidden = b.matches
    .filter((m) => isListed(m) && !kept.has(m))
    .sort((x, y) => (y.presenceProbabilityPercent ?? -1) - (x.presenceProbabilityPercent ?? -1));
  /*
    A body with a plant he has started on is one he is on, so it stays, except when he asked for finished bodies to go.
    A body with no candidates at all (not scanned yet) says nothing against the species rules.
  */
  const match = bodyReason
    ? shown.length > 0 && !(f.hideFinished && bodyFinished(b))
    : shown.some(isListed) || !b.matches.some(isListed);
  return { shown, hidden, match, bodyReason };
}

/** "Bacterium Aurasus 95 %": the likeliest species the filter leaves out, for the lines that say what is hidden. */
export function hiddenLeader(view: ExoFilterView): string | null {
  const m = view.hidden[0];
  if (!m) return null;
  const p = m.presenceProbabilityPercent;
  return m.entry.displayName + (typeof p === "number" && Number.isFinite(p) ? ` ${Math.round(p)} %` : "");
}

/**
 * The number on a body's tab and in the HUD's body line: its dearest shown candidate, at list price, or five times it
 * where nobody has landed, unless he took that tick out.
 */
export function bodyBestPrice(b: BodyFacts, f: ExoFilter): { credits: number; x5: boolean } {
  const best = exoFilterView(b, f).shown.reduce((a, m) => (isListed(m) ? Math.max(a, m.priceCredits ?? 0) : a), 0);
  const { mult } = footfallPrice(bodyFootfallOf(b), f.footfallPrices);
  return { credits: best * mult, x5: mult === 5 && best > 0 };
}

/** Bodies in the order given, those without a match behind the others. */
export function matchesFirst<T extends BodyFacts>(bodies: readonly T[], f: ExoFilter): T[] {
  if (exoFilterRules(f) === 0) return bodies as T[];
  const out = [...bodies];
  // sort is stable: within each half his own order stays.
  return out.sort((a, b) => Number(exoFilterView(b, f).match) - Number(exoFilterView(a, f).match));
}
