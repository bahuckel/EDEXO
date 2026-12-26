/**
 * Every optional download in one list, for Options → Download / update data (owner 2026-12-05; shared/dataDownloads.ts):
 * what is on this PC, what the source has now, and one start each. The downloads themselves stay where they were
 * (galaxyIndexFiles.ts, stationsFile.ts, neutronIndex.ts, jumponiumIndex.ts, finderIndex.ts, predictedNeutrons.ts,
 * boxelMetalFile.ts, edastroCarriers.ts, edastroPoi.ts, edastroNsp.ts, galacticRecords.ts); this only asks them.
 *
 * "Latest" for the app's own release: each file's meta where it has one (counts, the dump's date), and GitHub's own
 * listing of the release (each asset's size and upload time), so a file without a meta (the boxel facts) can still say
 * whether the one here predates the upload. EDAstro's files come from EDAstro directly (owner 2026-12-17, plan-1.4.8
 * item 16: "direct links to EDAstro's CSVs"; the 1.4.8 dev archive on the release is gone): the carriers and the codex
 * file by a HEAD against the validators kept with the file (edastroFreshness.ts); the points of interest and the
 * records send none, so one fetched more than a day ago is due. Cooldowns are kept (Update never forces EDAstro).
 * Every source is asked once at launch (checkDataAtLaunch) and again whenever the panel opens; the header's data icon
 * shows how many there are to download (dataDue).
 */
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import {
  dayOf,
  fmtCount,
  rowsToFetch,
  rowsToUpdate,
  type DataDownloadDTO,
  type DataDownloadKey,
  type DataDownloadsDTO,
  type DataDownloadState,
} from "../shared/dataDownloads.js";
import { APP_VERSION } from "./appVersion.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { errorText } from "./errorText.js";
import {
  downloadGalaxyIndex,
  galaxyIndexFilePath,
  galaxyIndexStatus,
  probeGalaxyIndexSize,
} from "./galaxyIndexFiles.js";
import { PROBE_TIMEOUT_MS, releaseAssets } from "./releaseFile.js";
import { downloadStations, probeStationsRelease, stationsFilePath, stationsReleaseIsNewer, stationsStatus } from "./stationsFile.js";
import { downloadNeutrons, neutronsFilePath, neutronsStatus, probeNeutronsRelease, NEUTRONS_REMOTE } from "./neutronIndex.js";
import { downloadJumponium, jumponiumFilePath, jumponiumIndexStatus, probeJumponiumRelease, JUMPONIUM_REMOTE } from "./jumponiumIndex.js";
import { downloadFinder, finderFilePath, finderStatus, probeFinderRelease } from "./finderIndex.js";
import { boxelFactsFilePath, boxelFactsStatus, downloadBoxelFacts, FACTS_REMOTE } from "./predictedNeutrons.js";
import { downloadMetalFile, metalFileStatus, metalFullFilePath, probeMetalFileRelease, METAL_FULL_REMOTE } from "./boxelMetalFile.js";
import { downloadSpeciesTables, probeSpeciesTablesRelease, speciesTablesStatus } from "./speciesTables.js";
import { reloadSpeciesDerivedCaches } from "./speciesCacheReload.js";
import { edastroFileIsNewer, edastroSourceFile, probeEdastroFiles } from "./edastroFreshness.js";
import { carrierSourceValidators, fetchCarrierData, readCarrierStatus } from "./edastroCarriers.js";
import { fetchPoiData, readPoiStatus } from "./edastroPoi.js";
import { nspSourceValidators, readNspStatus, startNspDownload } from "./edastroNsp.js";
import { readGalacticRecordsStatus } from "./galacticRecords.js";
import { clearBioIndexCache } from "./bioIndex.js";
import { clearSystemTraits } from "./galaxyTraits.js";
import { clearGalaxyPoints } from "./galaxyPoints.js";
import { clearTileIndex } from "./galaxyTiles.js";
import { clearGalaxyCatalogueCache, clearGalaxySystemValues } from "./galaxyValueSearch.js";
import { clearMetalTable } from "./boxelMetal.js";
import { clearOwnMetalSums } from "./ownMetal.js";

/** What a finished galaxy index download lets go of (the map's caches read the new files from then on). */
export function galaxyIndexDone(): void {
  clearBioIndexCache();
  clearSystemTraits();
  clearGalaxyPoints();
  clearTileIndex();
  clearGalaxyCatalogueCache();
  clearGalaxySystemValues();
}

/** What a finished metallicity download lets go of. */
export function metalFileDone(): void {
  clearMetalTable();
  clearOwnMetalSums();
}

export interface DataDownloadContext {
  root: string;
  /** Tell the screens something changed. */
  broadcast: () => void;
  /** The records fetch as the notices know it (it refreshes their list too); absent: the plain fetch is not offered. */
  fetchRecords?: (force: boolean) => Promise<unknown>;
}

/** The galaxy-index release as GitHub lists it: each asset's size and upload time. */
let assets: { at: number; map: Map<string, { size: number; updatedAt: string }> } | null = null;

async function listedAssets(fetchImpl: typeof fetch, now: number): Promise<Map<string, { size: number; updatedAt: string }>> {
  if (assets && now - assets.at < 600_000) return assets.map;
  const map = new Map<string, { size: number; updatedAt: string }>();
  try {
    for (const a of await releaseAssets(fetchImpl, AbortSignal.timeout(PROBE_TIMEOUT_MS)))
      if (a.size != null && a.updatedAt != null) map.set(a.name, { size: a.size, updatedAt: a.updatedAt });
  } catch {
    /* no listing: the metas still say what they can */
  }
  assets = { at: now, map };
  return map;
}

/** Tests: forget the release listing, the runs and the launch check. */
export function resetDataDownloads(): void {
  assets = null;
  busy.clear();
  lastError.clear();
  allRunning = false;
  launchCheck = null;
  probedAt = null;
  indexProbedAt = 0;
}

/** When the file was downloaded: its time when it sits beside the settings (a developer tree's own copy has none). */
function downloadedAt(file: string): number | null {
  try {
    const own = path.dirname(resolveUserSettingsJsonPath());
    if (!file.startsWith(own) || !existsSync(file)) return null;
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

const join = (...parts: (string | number | null | undefined | false)[]) => parts.filter(Boolean).join(" · ") || null;
const onPc = (file: string) => {
  const at = downloadedAt(file);
  return at != null ? `downloaded ${dayOf(at)}` : "in the app folder";
};

/** A file whose release asset was uploaded after the one here was downloaded is due. */
function newerUpload(file: string, asset: { updatedAt: string } | undefined): boolean | null {
  const at = downloadedAt(file);
  if (!asset || at == null) return null;
  return Date.parse(asset.updatedAt) > at + 60_000;
}

const stateOf = (present: boolean, newer: boolean | null): DataDownloadState => (!present ? "missing" : newer == null ? "unknown" : newer ? "update" : "current");

/** Downloads not tracked by their own module (the EDAstro fetches, the records): running, and their last error. */
const busy = new Set<DataDownloadKey>();
const lastError = new Map<DataDownloadKey, string>();
let allRunning = false;

const DAY_MS = 86_400_000;

function edastroState(have: boolean, fetchedAtMs: number | null, now: number, newer: boolean | null = null): DataDownloadState {
  if (!have) return "missing";
  if (newer != null) return newer ? "update" : "current";
  return fetchedAtMs != null && now - fetchedAtMs > DAY_MS ? "update" : "current";
}

/** "EDAstro's file of 2026-12-16" from its last HEAD, else the fallback line. */
function edastroLatest(key: "carriers" | "nsp", fallback: string): string {
  const src = edastroSourceFile(key);
  return src?.lastModified ? `EDAstro's file of ${dayOf(src.lastModified) ?? src.lastModified}` : fallback;
}

const running = (key: DataDownloadKey) => (busy.has(key) ? { done: 0, total: null } : null);

/**
 * Every row, from what each module knows now (no network: `probeDataDownloads` asks the sources).
 * Every row. `counts` false: no "here" line where it would count a file's rows (the carriers' 21 MB CSV and the POI
 * file are parsed for it and kept; the header icon needs the states only, review 2026-12-18).
 */
export function dataDownloadRows(ctx: DataDownloadContext, now = Date.now(), counts = true): DataDownloadDTO[] {
  const a = assets?.map ?? new Map<string, { size: number; updatedAt: string }>();
  const up = (name: string) => (a.get(name) ? `uploaded ${dayOf(a.get(name)!.updatedAt)}` : null);
  const rows: DataDownloadDTO[] = [];

  const gi = galaxyIndexStatus();
  const giFile = galaxyIndexFilePath("bio-index.bin", ctx.root);
  rows.push({
    key: "galaxyIndex",
    label: "Galaxy index",
    source: "release",
    what: "The galaxy map's systems with biology, their stars and planets",
    present: gi.present,
    here: gi.present ? join(gi.systemsHere != null && `${fmtCount(gi.systemsHere)} systems`, onPc(giFile)) : null,
    latest: join(gi.systemsOnRelease != null && `${fmtCount(gi.systemsOnRelease)} systems`, up("bio-index.bin")),
    bytes: gi.downloadBytes,
    state: !gi.present ? "missing" : gi.updateAvailable == null ? stateOf(true, newerUpload(giFile, a.get("bio-index.bin"))) : gi.updateAvailable ? "update" : "current",
    downloading: gi.downloading ? { done: gi.downloading.done, total: gi.downloading.total } : null,
    error: gi.error,
  });

  const st = stationsStatus();
  rows.push({
    key: "stations",
    label: "Stations",
    source: "release",
    what: "Every station and its services, for Carriers & Stations and Colonize",
    present: st.present,
    here: st.present ? join(st.stations != null && `${fmtCount(st.stations)} stations`, st.dump && `dump ${dayOf(st.dump)}`, onPc(stationsFilePath(ctx.root))) : null,
    latest: st.release ? join(`${fmtCount(st.release.stations)} stations`, st.release.dump && `dump ${dayOf(st.release.dump)}`) : null,
    bytes: st.release?.bytes ?? null,
    state: !st.present ? "missing" : st.release ? (stationsReleaseIsNewer(st) ? "update" : "current") : "unknown",
    downloading: st.downloading,
    error: st.error,
  });

  const nt = neutronsStatus();
  rows.push({
    key: "neutrons",
    label: "Neutron stars",
    source: "release",
    what: "Every main-star neutron star, for the neutron route planner",
    present: nt.present,
    here: nt.present ? join(nt.neutrons != null && `${fmtCount(nt.neutrons)} neutron stars`, nt.dump && `dump ${dayOf(nt.dump)}`, onPc(neutronsFilePath(ctx.root))) : null,
    latest: nt.release ? join(`${fmtCount(nt.release.neutrons)} neutron stars`, nt.release.dump && `dump ${dayOf(nt.release.dump)}`) : up(NEUTRONS_REMOTE),
    bytes: nt.release?.bytes ?? a.get(NEUTRONS_REMOTE)?.size ?? null,
    state: !nt.present ? "missing" : nt.release ? (nt.release.neutrons !== nt.neutrons || (nt.release.dump != null && nt.release.dump !== nt.dump) ? "update" : "current") : "unknown",
    downloading: nt.downloading,
    error: nt.error,
  });

  const jp = jumponiumIndexStatus();
  rows.push({
    key: "jumponium",
    label: "Laboratory (jumponium)",
    source: "release",
    what: "Landable bodies with the FSD injection materials, for the Laboratory",
    present: jp.present,
    here: jp.present ? join(jp.bodies != null && `${fmtCount(jp.bodies)} bodies`, jp.dump && `dump ${dayOf(jp.dump)}`, onPc(jumponiumFilePath(ctx.root))) : null,
    latest: jp.release ? join(`${fmtCount(jp.release.bodies)} bodies`, jp.release.dump && `dump ${dayOf(jp.release.dump)}`) : up(JUMPONIUM_REMOTE),
    bytes: jp.release?.bytes ?? a.get(JUMPONIUM_REMOTE)?.size ?? null,
    // The file's own header carries no dump date (only its meta does): the date is compared only when both have one,
    // else the row never read "current" and "Update all" fetched it every time (review 2026-12-05 night).
    state: !jp.present
      ? "missing"
      : jp.release
        ? jp.release.bodies !== jp.bodies || (jp.release.dump != null && jp.dump != null && jp.release.dump !== jp.dump)
          ? "update"
          : "current"
        : "unknown",
    downloading: jp.downloading,
    error: jp.error,
  });

  const fd = finderStatus();
  rows.push({
    key: "finder",
    label: "Finder index",
    source: "release",
    what: "Every system's notable bodies, for the galaxy map's Finder",
    present: fd.present,
    here: fd.present ? join(fd.systems != null && `${fmtCount(fd.systems)} systems`, fd.dump && `dump ${dayOf(fd.dump)}`, onPc(finderFilePath(ctx.root))) : null,
    latest: fd.release ? join(`${fmtCount(fd.release.systems)} systems`, fd.release.dump && `dump ${dayOf(fd.release.dump)}`) : null,
    bytes: fd.release?.bytes ?? null,
    state: !fd.present ? "missing" : fd.release ? (fd.release.systems !== fd.systems || (fd.release.dump != null && fd.release.dump !== fd.dump) ? "update" : "current") : "unknown",
    downloading: fd.downloading,
    error: fd.error,
  });

  const bf = boxelFactsStatus(ctx.root);
  const bfFile = boxelFactsFilePath(ctx.root);
  rows.push({
    key: "boxelFacts",
    label: "Boxel facts",
    source: "release",
    what: "Mass code d and e boxels' known stars, for predicted neutron stars",
    present: bf.present,
    here: bf.present ? join(bf.boxels != null && `${fmtCount(bf.boxels)} boxels`, bf.builtAt && `built ${dayOf(bf.builtAt)}`, onPc(bfFile)) : null,
    latest: up(FACTS_REMOTE),
    bytes: a.get(FACTS_REMOTE)?.size ?? null,
    state: stateOf(bf.present, newerUpload(bfFile, a.get(FACTS_REMOTE))),
    downloading: bf.downloading,
    error: bf.error,
  });

  const mt = metalFileStatus();
  const mtFile = metalFullFilePath();
  rows.push({
    key: "metal",
    label: "Boxel metallicity (full)",
    source: "release",
    what: "Every boxel's metallicity from Spansh's main stars, for the metallicity chip and Boxels",
    present: mt.present,
    here: mt.present ? join(mt.boxels != null && `${fmtCount(mt.boxels)} boxels`, onPc(mtFile)) : null,
    latest: mt.release ? join(`${fmtCount(mt.release.boxels)} boxels`, up(METAL_FULL_REMOTE)) : "not on the release yet",
    bytes: mt.release?.bytes ?? null,
    state: !mt.present ? "missing" : mt.release ? (mt.update || newerUpload(mtFile, a.get(METAL_FULL_REMOTE)) === true ? "update" : "current") : "unknown",
    downloading: mt.downloading,
    error: mt.error,
    offered: mt.release != null || mt.present,
  });

  const sp = speciesTablesStatus();
  const spBytes = sp.release ? Object.values(sp.release.files).reduce((t, f) => t + (f?.bytes ?? 0), 0) : null;
  rows.push({
    key: "speciesTables",
    label: "Species tables (weekly)",
    source: "release",
    what: "The species chances' tables rebuilt from EDEXO-API's newest sightings, checked before each upload",
    present: sp.used,
    here: sp.used && sp.manifest ? join(`built ${sp.manifest.built}`, sp.manifest.note) : (sp.why ?? null),
    latest: sp.release
      ? join(`built ${sp.release.built}`, sp.release.forApp !== APP_VERSION && `for ${sp.release.forApp}`)
      : "the app's own (none newer on the release yet)",
    bytes: spBytes,
    state: !sp.used ? "missing" : sp.release && sp.release.forApp === APP_VERSION && sp.manifest?.built !== sp.release.built ? "update" : "current",
    downloading: sp.downloading,
    error: sp.error,
    offered: (sp.release != null && sp.release.forApp === APP_VERSION) || sp.used,
  });

  const cr = readCarrierStatus(now);
  rows.push({
    key: "carriers",
    label: "Fleet carriers",
    source: "edastro",
    what: "Carriers' last sightings, for Carriers & Stations",
    present: cr.haveData,
    here: counts && cr.haveData ? join(`${fmtCount(cr.rowCount)} carriers`, cr.fetchedAtMs != null && `fetched ${dayOf(cr.fetchedAtMs)}`, cr.sourceLastModified && `EDAstro's file of ${dayOf(cr.sourceLastModified)}`) : null,
    latest: edastroLatest("carriers", "EDAstro rebuilds it about daily"),
    bytes: edastroSourceFile("carriers")?.bytes ?? null,
    state: edastroState(cr.haveData, cr.fetchedAtMs, now, cr.haveData ? edastroFileIsNewer("carriers", carrierSourceValidators()) : null),
    downloading: running("carriers"),
    error: lastError.get("carriers") ?? null,
    waitMs: cr.cooldownMsRemaining,
  });

  const poi = readPoiStatus(now);
  rows.push({
    key: "poi",
    label: "Points of interest",
    source: "edastro",
    what: "The Galactic Mapping Project's and EDAstro's catalogue, for Points of interest",
    present: poi.haveData,
    here: counts && poi.haveData ? join(`${fmtCount(poi.rowCount)} points`, poi.fetchedAtMs != null && `fetched ${dayOf(poi.fetchedAtMs)}`) : null,
    latest: "EDAstro rebuilds it about daily",
    bytes: null,
    state: edastroState(poi.haveData, poi.fetchedAtMs, now),
    downloading: running("poi"),
    error: lastError.get("poi") ?? null,
    waitMs: poi.cooldownMsRemaining,
  });

  const nsp = readNspStatus(now);
  rows.push({
    key: "nsp",
    label: "Stellar phenomena (codex)",
    source: "edastro",
    what: `EDAstro's codex file (${nsp.sizeLabel}), for notable stellar phenomena and plants per region`,
    present: nsp.haveData,
    here: nsp.haveData ? join(`${fmtCount(nsp.rowCount)} entries in ${fmtCount(nsp.systemCount)} systems`, nsp.fetchedAtMs != null && `fetched ${dayOf(nsp.fetchedAtMs)}`) : null,
    latest: nsp.haveData && !nsp.plantRegions ? "a newer format with plants per region" : edastroLatest("nsp", "EDAstro rebuilds it about daily"),
    bytes: edastroSourceFile("nsp")?.bytes ?? null,
    state:
      nsp.haveData && !nsp.plantRegions
        ? "update"
        : edastroState(nsp.haveData, nsp.fetchedAtMs, now, nsp.haveData ? edastroFileIsNewer("nsp", nspSourceValidators()) : null),
    downloading: nsp.running ? { done: nsp.bytesDone, total: nsp.bytesTotal } : null,
    error: nsp.error,
    waitMs: nsp.haveData && !nsp.plantRegions ? 0 : nsp.cooldownMsRemaining,
  });

  if (ctx.fetchRecords) {
    const rc = readGalacticRecordsStatus(now);
    rows.push({
      key: "records",
      label: "Galactic records",
      source: "edastro",
      what: `EDAstro's records pages (${rc.sizeLabel}), for the record notices`,
      present: rc.haveData,
      here: rc.haveData ? join(`${fmtCount(rc.count)} records`, rc.fetchedAtMs != null && `fetched ${dayOf(rc.fetchedAtMs)}`) : null,
      latest: "EDAstro updates them as records fall",
      bytes: null,
      state: edastroState(rc.haveData, rc.fetchedAtMs, now),
      downloading: running("records"),
      error: lastError.get("records") ?? null,
      waitMs: rc.cooldownMsRemaining,
    });
  }
  return rows;
}

/**
 * The galaxy index's size probe has no throttle of its own (its route keeps one): the same here, every ten minutes
 * while unknown and every hour after, so the panel's polling does not ask GitHub three times a second.
 */
let indexProbedAt = 0;
async function probeIndexThrottled(fetchImpl: typeof fetch, now: number): Promise<void> {
  const st = galaxyIndexStatus();
  const since = now - indexProbedAt;
  if (((st.downloadBytes == null || st.updateAvailable == null) && since > 600_000) || since > 3_600_000) {
    indexProbedAt = now;
    await probeGalaxyIndexSize(fetchImpl);
  }
}

/** When every source was last asked; null before the launch check. */
let probedAt: number | null = null;
/** How long that stands for the header's icon in an app left running. */
const ASK_AGAIN_MS = 3_600_000;

/** Ask every source what it has now (each module throttles its own asking). */
export async function probeDataDownloads(fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<void> {
  probedAt = now;
  await Promise.all([
    listedAssets(fetchImpl, now),
    probeIndexThrottled(fetchImpl, now),
    probeStationsRelease(fetchImpl),
    probeNeutronsRelease(fetchImpl),
    probeJumponiumRelease(fetchImpl),
    probeFinderRelease(fetchImpl),
    probeMetalFileRelease(fetchImpl),
    probeSpeciesTablesRelease(fetchImpl),
    probeEdastroFiles(fetchImpl, now),
  ]);
}

/** The launch check (owner 2026-12-17: "also done automatically at every app launch"): every source asked once per run. */
let launchCheck: Promise<void> | null = null;
const launchWaiters: Array<() => void> = [];
export function checkDataAtLaunch(fetchImpl: typeof fetch = fetch): Promise<void> {
  launchCheck ??= probeDataDownloads(fetchImpl)
    .catch(() => undefined)
    .finally(() => {
      for (const w of launchWaiters.splice(0)) w();
    });
  return launchCheck;
}

/**
 * The launch check's end, without starting it (review 2026-12-18: the header icon's first ask started it the moment the
 * window opened, ten probes during the journal merge, which the boot's 20 s delay is there to avoid). Gives up after
 * `timeoutMs` (a run without the boot's check, the tests), and the icon answers from what is known.
 */
export function launchCheckDone(timeoutMs = 90_000): Promise<void> {
  if (launchCheck) return launchCheck;
  return new Promise<void>((resolve) => {
    launchWaiters.push(resolve);
    setTimeout(resolve, timeoutMs).unref?.();
  });
}

/** What the header's data icon counts: the labels of what has a newer version, and of what is not on this PC. */
export interface DataDue {
  newer: string[];
  missing: string[];
}
export function dataDue(ctx: DataDownloadContext, now = Date.now()): DataDue {
  const rows = dataDownloadRows(ctx, now, false);
  return { newer: rowsToUpdate(rows).map((r) => r.label), missing: rowsToFetch(rows).map((r) => r.label) };
}

/**
 * {@link dataDue}, the sources asked again when the last time is an hour ago: an app left running for days hears of a
 * new galaxy index too. Never the first to ask: that is the launch check's, after the boot.
 */
export async function dataDueNow(ctx: DataDownloadContext, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<DataDue> {
  if (probedAt != null && now - probedAt >= ASK_AGAIN_MS) await probeDataDownloads(fetchImpl, now).catch(() => undefined);
  return dataDue(ctx, now);
}

/** Download one; resolves when it has finished (or failed: the row shows the error). */
export async function startDataDownload(key: DataDownloadKey, ctx: DataDownloadContext): Promise<void> {
  const tracked = async (fn: () => Promise<unknown>) => {
    if (busy.has(key)) return;
    busy.add(key);
    lastError.delete(key);
    try {
      const r = (await fn()) as { ok?: boolean; error?: string } | undefined;
      if (r && r.ok === false) lastError.set(key, r.error ?? "Failed");
    } catch (e) {
      lastError.set(key, errorText(e));
    } finally {
      busy.delete(key);
      ctx.broadcast();
    }
  };
  switch (key) {
    case "galaxyIndex":
      return downloadGalaxyIndex(galaxyIndexDone);
    case "stations":
      return downloadStations(ctx.broadcast);
    case "neutrons":
      return downloadNeutrons(ctx.broadcast);
    case "jumponium":
      return downloadJumponium(ctx.broadcast);
    case "finder":
      return downloadFinder(ctx.broadcast);
    case "boxelFacts":
      return downloadBoxelFacts(ctx.broadcast);
    case "metal":
      return downloadMetalFile(() => {
        metalFileDone();
        ctx.broadcast();
      });
    case "speciesTables":
      return downloadSpeciesTables(() => {
        reloadSpeciesDerivedCaches();
        ctx.broadcast();
      });
    case "carriers":
      return tracked(() => fetchCarrierData());
    case "poi":
      return tracked(() => fetchPoiData());
    case "nsp": {
      startNspDownload();
      // It runs on its own (an 855 MB file): wait for it so "Update all" takes one at a time.
      while (readNspStatus().running) await new Promise((r) => setTimeout(r, 1000));
      ctx.broadcast();
      return;
    }
    case "records":
      if (ctx.fetchRecords) return tracked(() => ctx.fetchRecords!(false));
      return;
  }
}

/** "Update all": the due rows, one after the other. A second press while it runs does nothing. */
export async function updateAllData(ctx: DataDownloadContext): Promise<void> {
  if (allRunning) return;
  allRunning = true;
  try {
    for (const r of rowsToUpdate(dataDownloadRows(ctx))) await startDataDownload(r.key, ctx);
  } finally {
    allRunning = false;
    ctx.broadcast();
  }
}

export function dataDownloadsSnapshot(ctx: DataDownloadContext): DataDownloadsDTO {
  return { ok: true, rows: dataDownloadRows(ctx), allRunning };
}
