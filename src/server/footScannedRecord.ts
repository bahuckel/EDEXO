/**
 * Recording an on-foot scan into the catalog, and the catalog's rows added to a body's matches: genus hints, the
 * shared and own rows (split out of footScannedCatalog.ts, 1.4.4 §4: moves only).
 */
import { sharedFindsWithOwnership, sharedSignature } from "./sharedExomastery.js";
import { FOOT_CONFIRMATION_RANK } from "../shared/types.js";
import type {
  BodyExoState,
  ExplorationScanRecord,
  FootCatalogConfirmation,
  FootScannedEntry,
  GenusHint,
  JournalHostStarObservation,
  OrganicGenusLock,
  PlanetScan,
  SpeciesDatabase,
  SpeciesEntry,
  SpeciesMatch,
  SpeciesMatchContext,
} from "../shared/types.js";
import type { PriceIndex } from "./priceList.js";
import {
  buildExomasteryDetail,
  buildExomasteryVarietyHints,
  exomasteryHabitatQualityPercent,
  hasExomasteryProfileFile,
  loadExomasteryProfile,
  resolveExomasteryExportBasename,
} from "./exomasteryProfile.js";
import { estimatedTemperatureRangeForScan, normalizeScanAtmosphereForMatch } from "./planetTemperature.js";
import {
  matchDatabaseToScan,
  resolvePlanetTemperatureBand,
  shownSpeciesMatches,
  speciesMatchesCriteria,
} from "./matchSpecies.js";
import { filterByGenusHints } from "./genusMatchUtils.js";
import { resolveSpeciesPhoto } from "./speciesPhotos.js";
import { isBacteriumSpeciesEntry } from "../shared/speciesBacterium.js";
import { lookupPrice } from "./priceList.js";
import { REL_TOLERANCE, buildFootScanMatchPayload } from "./footScanCompare.js";
import { sampleGenusEvidence } from "../shared/genusEvidence.js";
import {
  dedupeFootRowsById,
  footScannedCatalogSignature,
  loadFootScannedCatalog,
  orderedConfirmations,
  persistFootScanned,
  speciesDbForCatalog,
} from "./footScannedStore.js";
import {
  entryIdFor,
  genusFold,
  isCloseFootScanProfile,
  mergeScanForExomastery,
  resolveSpeciesIdFromLock,
  speciesMatchesOrganicLabels,
} from "./footScannedProfile.js";

/**
 * Persist one confirmed exobiology species from `ScanOrganic` (`Analyse` and/or `Sample`) plus planet stats.
 * Runs for **all** merged journal systems when a detailed `Scan` row exists for that body key.
 */
/**
 * The smallest `SystemAddress` the game could plausibly issue.
 *
 * ED packs sector coordinates and a body-count seed into a 64-bit value, so a real one is enormous:
 * Sol is 10,477,373,803 and the smallest in the owner's own catalog is 117,415,220,979. A fixture
 * writes `1`.
 *
 * That matters because the catalog is **first-hand evidence** — "you scanned this species, on this
 * exact body" — and a row keyed on a made-up address claims a landing that never happened. One got
 * in: `Tubus Compagibus` in a system called "A", at address 1, with no temperature, no atmosphere
 * and no codex symbols. It survived every other check because a made-up row can still name a real
 * genus on a real planet class.
 *
 * A million is far below anything the game emits and far above anything a fixture types, so it
 * rejects the fixtures without ever being close to a real call.
 */
const MIN_SYSTEM_ADDRESS = 1_000_000;

function isPlausibleSystemAddress(address: number): boolean {
  return Number.isFinite(address) && address >= MIN_SYSTEM_ADDRESS;
}

export function recordFootScanned(
  projectRoot: string,
  meta: {
    systemAddress: number;
    bodyId: number;
    bodyName: string;
    starSystem: string;
    scan: PlanetScan;
    lock: OrganicGenusLock;
    ts: string;
    includeBacterium: boolean;
    /** When set, foot-catalog probable species uses same DSS slack as live matching. */
    confirmationSource: FootCatalogConfirmation;
  },
): void {
  const lock = meta.lock;
  const scan: PlanetScan = {
    ...meta.scan,
    BodyName: meta.bodyName,
    BodyID: meta.bodyId,
    StarSystem: meta.starSystem,
    SystemAddress: meta.systemAddress,
  };

  if (!scan.PlanetClass?.trim()) return;
  if (!lock.genusLocalised?.trim() && !lock.genusSymbol?.trim()) return;
  if (!lock.speciesLocalised?.trim() && !lock.variantLocalised?.trim() && !lock.speciesSymbol?.trim()) return;
  if (!isPlausibleSystemAddress(meta.systemAddress)) return;

  const est = estimatedTemperatureRangeForScan(scan);
  let tempBandMinK: number;
  let tempBandMaxK: number;
  let tempMidK: number;
  if (est) {
    tempBandMinK = est.tMin;
    tempBandMaxK = est.tMax;
    tempMidK = est.tMid;
  } else if (scan.SurfaceTemperature != null && Number.isFinite(scan.SurfaceTemperature)) {
    const t = scan.SurfaceTemperature;
    tempBandMinK = t;
    tempBandMaxK = t;
    tempMidK = t;
  } else {
    return;
  }

  const db = speciesDbForCatalog(projectRoot);
  const speciesEntryId = resolveSpeciesIdFromLock(lock, db);

  const genusHint: GenusHint = {
    Genus_Localised: lock.genusLocalised?.trim() || lock.genusSymbol || "",
    Genus: lock.genusSymbol?.trim() || lock.genusLocalised || "",
  };
  if (!genusHint.Genus_Localised.trim()) return;

  const probableRun = matchDatabaseToScan(db, scan, sampleGenusEvidence(genusHint), null, {
    includeBacterium: meta.includeBacterium,
  });
  const probable = shownSpeciesMatches(probableRun.matches);
  const topProb = probable.find((m) => !m.approximateMatch) ?? probable[0] ?? probableRun.matches[0] ?? null;
  const dbProbableSpeciesId = topProb ? topProb.entry.id : null;
  const dbProbableDisagreed =
    !!speciesEntryId && !!dbProbableSpeciesId && speciesEntryId !== dbProbableSpeciesId;

  const id = entryIdFor(meta.systemAddress, meta.bodyId, lock);
  const row: FootScannedEntry = {
    id,
    recordedAt: meta.ts,
    confirmationSource: meta.confirmationSource,
    planetClass: scan.PlanetClass.trim(),
    atmosphereNorm: normalizeScanAtmosphereForMatch(scan),
    surfacePressure:
      scan.SurfacePressure != null && Number.isFinite(scan.SurfacePressure) ? scan.SurfacePressure : null,
    surfaceTemperatureK:
      scan.SurfaceTemperature != null && Number.isFinite(scan.SurfaceTemperature)
        ? scan.SurfaceTemperature
        : null,
    tempBandMinK,
    tempBandMaxK,
    tempMidK,
    surfaceGravityMs2:
      scan.SurfaceGravity != null && Number.isFinite(scan.SurfaceGravity) ? scan.SurfaceGravity : undefined,
    starSystem: meta.starSystem ?? scan.StarSystem ?? "",
    systemAddress: meta.systemAddress,
    bodyId: meta.bodyId,
    bodyName: meta.bodyName,
    genusLocalised: lock.genusLocalised,
    genusSymbol: lock.genusSymbol,
    speciesLocalised: lock.speciesLocalised,
    speciesSymbol: lock.speciesSymbol,
    variantLocalised: lock.variantLocalised,
    speciesEntryId,
    dbProbableSpeciesId,
    dbProbableDisagreed,
  };

  const file = loadFootScannedCatalog(projectRoot);
  const idx = file.entries.findIndex((e) => e.id === id);
  if (idx >= 0) {
    const prev = file.entries[idx]!;
    /*
     * The strongest scan wins, by rank rather than by arrival.
     *
     * A run is Log then Sample then Analyse, so the weaker lines arrive *after* the row already
     * exists — a plain overwrite would leave a fully analysed species recorded as merely logged, and
     * with three types instead of two the old two-way test could not express that at all.
     */
    const prevSrc: FootCatalogConfirmation = prev.confirmationSource ?? "analyse";
    row.confirmationSource =
      FOOT_CONFIRMATION_RANK[meta.confirmationSource] >= FOOT_CONFIRMATION_RANK[prevSrc]
        ? meta.confirmationSource
        : prevSrc;
    // The stronger scan's own timestamp goes with it; a later weak line must not restamp the row.
    if (FOOT_CONFIRMATION_RANK[prevSrc] > FOOT_CONFIRMATION_RANK[meta.confirmationSource]) {
      row.recordedAt = prev.recordedAt;
    }
    file.entries[idx] = row;
  } else {
    file.entries.push(row);
  }
  persistFootScanned(projectRoot, file);
}

function hintedGeneraMissingFromMatches(hints: GenusHint[], matches: SpeciesMatch[]): GenusHint[] {
  const matched = new Set(matches.map((m) => genusFold(m.entry.genus)));
  const entries = matches.map((m) => m.entry);
  return hints.filter((h) => {
    const a = genusFold(h.Genus_Localised || "");
    const b = genusFold(h.Genus || "");
    const k = a || b;
    if (!k) return false;
    if (matched.has(k)) return false;
    // The matcher's own reading of a genus name (plurals, the game's symbols, aliases such as the
    // Thargoid "Barnacles"), so a genus it listed rows for is never also called missing.
    return filterByGenusHints(entries, [h]).length === 0;
  });
}

/** DSS genus hints with no candidate row in that genus (for UI markers). */
export function dssHintsMissingCandidateGenera(
  hints: GenusHint[] | null | undefined,
  matches: SpeciesMatch[],
): GenusHint[] {
  if (!hints?.length) return [];
  return hintedGeneraMissingFromMatches(hints, matches);
}

type FootGenusMode = { kind: "none" } | { kind: "hints"; genera: Set<string> } | { kind: "signal_surplus" };

function footGenusMode(body: BodyExoState, allMatches: SpeciesMatch[]): FootGenusMode {
  if (!body.genusHints?.length || !body.scan?.PlanetClass) return { kind: "none" };
  // A genus that only appears in the demoted tier is still missing from what the commander is shown,
  // so the foot catalog should still be asked to cover it.
  const matches = shownSpeciesMatches(allMatches);
  const missing = hintedGeneraMissingFromMatches(body.genusHints, matches);
  const missingSet = new Set<string>();
  for (const h of missing) {
    const a = genusFold(h.Genus_Localised || "");
    const b = genusFold(h.Genus || "");
    if (a) missingSet.add(a);
    if (b) missingSet.add(b);
  }
  if (missingSet.size > 0) return { kind: "hints", genera: missingSet };
  const sig = body.biologicalSignals;
  const matchedN = new Set(matches.map((m) => genusFold(m.entry.genus))).size;
  if (sig != null && sig > matchedN) return { kind: "signal_surplus" };
  return { kind: "none" };
}

export function needsFootCatalogAugment(body: BodyExoState, matches: SpeciesMatch[]): boolean {
  return footGenusMode(body, matches).kind !== "none";
}

export function resolveEntryForCatalogRow(e: FootScannedEntry, db: SpeciesDatabase): SpeciesEntry | null {
  if (e.speciesEntryId) {
    const hit = db.species.find((s) => s.id === e.speciesEntryId);
    if (hit) return hit;
  }
  const lock: OrganicGenusLock = {
    genusLocalised: e.genusLocalised,
    genusSymbol: e.genusSymbol,
    speciesLocalised: e.speciesLocalised,
    speciesSymbol: e.speciesSymbol,
    variantLocalised: e.variantLocalised,
  };
  const sid = resolveSpeciesIdFromLock(lock, db);
  if (sid) {
    const hit = db.species.find((s) => s.id === sid);
    if (hit) return hit;
  }
  const hint: GenusHint = {
    Genus_Localised: e.genusLocalised || e.genusSymbol || "",
    Genus: e.genusSymbol || e.genusLocalised || "",
  };
  const narrowed = filterByGenusHints(db.species, [hint]);
  if (!narrowed.length) return null;
  const hits = narrowed.filter((x) => speciesMatchesOrganicLabels(x, lock));
  return hits[0] ?? narrowed[0] ?? null;
}

/**
 * Adds learned `SpeciesMatch` rows from `foot_scanned.json` when DSS/signals are under-satisfied vs the DB,
 * and a prior on-foot record is a **close** profile match (same `PlanetClass` + atmosphere; T/P within ±10%).
 */
/**
 * The rows learned candidates are drawn from: this commander's own catalog, plus every find in the
 * shared-exomastery folder it does not already hold (§S — other commanders' finds count exactly like
 * your own; your own backups bring back what the journals lost). A shared row carries who reported it.
 */
let footRowsMemo: { key: string; rows: FootScannedEntry[] } | null = null;

export function footRowsWithShared(projectRoot: string): FootScannedEntry[] {
  const own = loadFootScannedCatalog(projectRoot).entries;
  const shared = sharedFindsWithOwnership();
  if (shared.length === 0) return own;
  const key = `${footScannedCatalogSignature(projectRoot)}#${sharedSignature()}`;
  if (footRowsMemo?.key === key) return footRowsMemo.rows;
  const have = new Set(own.map((e) => e.id));
  const out = [...own];
  for (const { find, own: mine, others } of shared) {
    if (have.has(find.entry.id)) continue;
    out.push(
      mine && others.length === 0
        ? find.entry
        : { ...find.entry, sharedFrom: others.map((c) => c.name ?? "a commander") },
    );
  }
  footRowsMemo = { key, rows: out };
  return out;
}

/** This commander's catalog plus the finds only their own shared backups hold (§S): My exobiology, the export. */
export function ownFootEntriesWithBackups(projectRoot: string): FootScannedEntry[] {
  const own = loadFootScannedCatalog(projectRoot).entries;
  const have = new Set(own.map((e) => e.id));
  const out = [...own];
  for (const { find, own: mine } of sharedFindsWithOwnership()) {
    if (mine && !have.has(find.entry.id)) out.push(find.entry);
  }
  return out;
}

let footListMemo: { key: string; rows: FootScannedEntry[] } | null = null;

/**
 * {@link ownFootEntriesWithBackups}, newest first: My exobiology's list in every snapshot. Copied and sorted on every
 * push (659 KB catalog) until it was kept on the catalog's signature (review 2026-11-07 §4.1); the same array comes
 * back while nothing changed, which also lets the socket skip re-hashing it. Never mutate the result.
 */
export function ownFootEntriesNewestFirst(projectRoot: string): FootScannedEntry[] {
  const key = `${footScannedCatalogSignature(projectRoot)}#${sharedSignature()}`;
  if (footListMemo?.key === key) return footListMemo.rows;
  const rows = ownFootEntriesWithBackups(projectRoot).sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  footListMemo = { key, rows };
  return rows;
}

export function augmentMatchesWithFootCatalog(
  matches: SpeciesMatch[],
  body: BodyExoState,
  db: SpeciesDatabase,
  prices: PriceIndex,
  projectRoot: string,
  isOrganicComplete: (entry: SpeciesEntry) => boolean,
  explorationRec: ExplorationScanRecord | null,
  journalHost?: JournalHostStarObservation | null,
  matchContext?: SpeciesMatchContext | null,
  options?: {
    /**
     * The Candidate species "Bacterium" toggle. Off means off: a bacterium the catalog remembers on a
     * body like this one is not brought back in through this door either (owner, 2026-09-12).
     */
    includeBacterium?: boolean;
  },
): SpeciesMatch[] {
  const mode = footGenusMode(body, matches);
  if (mode.kind === "none") return matches;

  const scan = body.scan;
  const mergedScan = mergeScanForExomastery(scan, explorationRec);
  if (!mergedScan?.PlanetClass?.trim()) return matches;

  const est = estimatedTemperatureRangeForScan(mergedScan);
  const estimatedSurfaceRange =
    est != null
      ? { tMin: est.tMin, tMax: est.tMax, tMid: est.tMid }
      : mergedScan.SurfaceTemperature != null && Number.isFinite(mergedScan.SurfaceTemperature)
        ? (() => {
            const t = Math.round(mergedScan.SurfaceTemperature!);
            return { tMin: t, tMax: t, tMid: t };
          })()
        : null;
  // The matcher's band: the measured temperature first, the estimate only without one (2026-10-10).
  const planetTempBand = resolvePlanetTemperatureBand(mergedScan, est);

  const catalog = { entries: footRowsWithShared(projectRoot) };
  const matchedGenera = new Set(matches.map((m) => genusFold(m.entry.genus)));
  const haveIds = new Set(matches.map((m) => m.entry.id));
  const out: SpeciesMatch[] = [...matches];

  const rowsBySpeciesId = new Map<string, FootScannedEntry[]>();

  for (const row of catalog.entries) {
    if (!isCloseFootScanProfile(mergedScan, row)) continue;

    const g = genusFold(row.genusLocalised || row.genusSymbol);
    if (!g) continue;
    if (mode.kind === "hints" && !mode.genera.has(g)) continue;
    if (mode.kind === "signal_surplus" && matchedGenera.has(g)) continue;

    const entry = resolveEntryForCatalogRow(row, db);
    if (!entry || haveIds.has(entry.id)) continue;

    const strictOk = speciesMatchesCriteria(
      entry,
      mergedScan,
      planetTempBand,
      estimatedSurfaceRange,
      matchContext ?? null,
    );
    if (!strictOk.ok) continue;

    const list = rowsBySpeciesId.get(entry.id);
    if (list) list.push(row);
    else rowsBySpeciesId.set(entry.id, [row]);
  }

  for (const [speciesId, rawRows] of rowsBySpeciesId) {
    const entry = db.species.find((s) => s.id === speciesId);
    if (!entry) continue;
    if (options?.includeBacterium === false && isBacteriumSpeciesEntry(entry)) continue;

    const rows = dedupeFootRowsById(rawRows).sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
    const gFold = genusFold(entry.genus);

    haveIds.add(speciesId);
    matchedGenera.add(gFold);

    // The whole photo record, as the matcher's own rows carry it: without the variants and the
    // credit map a commander's own photograph was shown under the standing ED-DSN credit.
    const { photoUrl, photoNote, photoUrls, photoVariants, photoCreditByUrl } = resolveSpeciesPhoto(
      entry,
      projectRoot,
    );
    const priceCredits = lookupPrice(prices, entry.displayName, entry.id);

    const primary = rows[0]!;
    const disagreeRow = rows.find((r) => r.dbProbableDisagreed && r.dbProbableSpeciesId);

    const footScanMatch = buildFootScanMatchPayload(mergedScan, rows, entry);
    // Rows from the shared-exomastery folder say whose they are.
    const sharedBy = [...new Set(rows.flatMap((r) => r.sharedFrom ?? []))];
    const sharedNote = sharedBy.length
      ? ` Shared by ${sharedBy.map((n) => (n === "a commander" ? n : `CMDR ${n}`)).join(", ")}.`
      : "";

    const hasFile = hasExomasteryProfileFile(projectRoot, entry);
    const profile = loadExomasteryProfile(projectRoot, entry);
    const hq =
      profile && mergedScan
        ? exomasteryHabitatQualityPercent(
            profile,
            mergedScan,
            explorationRec ?? undefined,
            journalHost ?? null,
          )
        : null;

    out.push({
      entry,
      reasons: [
        {
          field: "Foot scan match",
          detail: `Prior on-foot confirmation(s) on ${rows.length} body record(s) match this profile (planet class + atmosphere exact; temperature midpoint and pressure within ±${Math.round(REL_TOLERANCE * 100)}% when known). Latest: ${primary.bodyName} (${primary.recordedAt.slice(0, 19)}).${sharedNote}`,
        },
        ...(disagreeRow?.dbProbableSpeciesId
          ? [
              {
                field: "DB disagreement",
                detail: `When that foot scan was recorded, the top strict database candidate for this genus was \`${disagreeRow.dbProbableSpeciesId}\`, not the journal-resolved row.`,
              },
            ]
          : []),
      ],
      photoUrl,
      photoNote,
      photoUrls,
      ...(photoVariants.length ? { photoVariants } : {}),
      ...(photoCreditByUrl ? { photoCreditByUrl } : {}),
      priceCredits,
      organicAnalysisComplete: isOrganicComplete(entry),
      learnedFromFootScan: true,
      footCatalogConfirmations: orderedConfirmations(rows),
      footScanMatch,
      ...(hasFile
        ? {
            exomasteryProfilePresent: true,
            exomasteryHabitatQuality: hq ?? null,
            exomasterySimilarityPercent: null,
            exomasteryGenusRelativePercent: null,
            exomasteryVarietyHints: profile ? buildExomasteryVarietyHints(profile) : null,
            exomasteryExportBasename: resolveExomasteryExportBasename(projectRoot, entry),
            exomasteryDetail:
              profile && mergedScan
                ? buildExomasteryDetail(profile, mergedScan, explorationRec, journalHost ?? null)
                : null,
          }
        : {}),
    });
  }

  return out;
}
