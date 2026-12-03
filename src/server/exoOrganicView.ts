/**
 * What the organic tracker shows: the minimap, clearing the marks here, the overlay (split out of
 * exoOrganicTracker.ts, 1.4.4 §4: moves only).
 */
import type { FootTravelFix } from "./footTravelStatus.js";
import { keepClearedMarks, type SurfaceMark } from "./surfaceMarksFile.js";
import { eyeAboveM } from "./eyeHeight.js";
import { greatCircleDistanceMeters } from "./footTravelStatus.js";
import type { ExoOrganicOverlayDTO, ExoMinimapDTO, ExoMinimapMarkDTO } from "../shared/types.js";
import { lookupPrice, type PriceIndex } from "./priceList.js";
import { normStatusBodyName } from "./organicSampleSessionFile.js";
import { getProjectRoot } from "./paths.js";
import { bodyKey } from "../shared/bodyKey.js";
import {
  type ExoOrganicAnchors,
  type ExoOrganicJournalStore,
  type ExoOrganicOverlayHost,
  anchorForScan,
  effectiveSampleCount,
  expireCelebrationIfNeeded,
  minimapRadiusFor,
  sampleDistanceForSpeciesLabel,
} from "./exoOrganicIngest.js";

/**
 * Where things are around you on this body, in metres.
 *
 * **Not tied to a sample session.** It was, and that was wrong: the overlay only built a payload
 * while a species was being tracked, so a commander standing on a planet having just landed saw no
 * map at all — the owner reported exactly that. A radar answers "what is around me here", which is
 * a question about the rock, not about whichever plant is half-sampled. So it is built from the
 * live surface fix alone, and the distance rows above it keep their own gate.
 *
 * Done here rather than in the overlay because the overlay is a transparent HUD ticking every
 * 320 ms and should not be running spherical trigonometry; and because the latitudes are here.
 *
 * The flat-earth approximation is fine and worth saying out loud: over a few hundred metres on a
 * body thousands of kilometres across, treating a degree of latitude as a fixed number of metres is
 * wrong by far less than a marker is wide. The longitude term keeps its cos(lat) factor because
 * that one is not negligible — near a pole it is the difference between a map and a lie.
 */
export function buildExoMinimapDto(
  store: ExoOrganicOverlayHost,
  bodyKeyOnFoot: string | null,
  minSampleDistanceM: number,
): ExoMinimapDTO | null {
  const fix = store.exoOrganicLastFix;
  if (!fix) return null;
  // No body underfoot (no touchdown, no sample run): a radar of the planet flown over (`near`), which the HUD shows with
  // "Radar always on" or when the planet has composition scans. Owner, 2026-11-04: "always on while near a planet, as
  // long as we have the coordinates and heading in the status.json" — so whatever the flight mode, while Status.json
  // gives a position, a heading and the body's name; it closes when they go.
  const near = !bodyKeyOnFoot;
  if (near && (fix.headingDeg == null || !normStatusBodyName(fix.bodyName))) return null;
  // Matches no mark's key: flying over, a mark is placed by the body's name alone.
  const footKey = bodyKeyOnFoot ?? "\u0000near";
  const R = fix.planetRadiusM;
  if (!(R > 0)) return null;

  const torad = Math.PI / 180;
  const mPerDegLat = (Math.PI * R) / 180;
  const mPerDegLon = mPerDegLat * Math.cos(fix.latDeg * torad);
  const marks: ExoMinimapMarkDTO[] = [];

  const push = (
    latDeg: number,
    lonDeg: number,
    kind: "sample" | "ship" | "codex" | "srv",
    markLabel: string,
    active = false,
    ringM = 0,
    extra: Partial<ExoMinimapMarkDTO> = {},
  ) => {
    // Longitude wraps; without this a plant just across the antimeridian reads as half a planet away.
    let dLon = lonDeg - fix.lonDeg;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;
    marks.push({
      kind,
      northM: (latDeg - fix.latDeg) * mPerDegLat,
      eastM: dLon * mPerDegLon,
      distanceM: greatCircleDistanceMeters(fix.latDeg, fix.lonDeg, latDeg, lonDeg, R),
      label: markLabel,
      active,
      ...(ringM > 0 ? { ringM } : {}),
      ...extra,
    });
  };

  /*
    Which body's marks to show — and it is decided by `Status.json`, not by the journal.

    The owner's rule: "if I enter supercruise they get dropped until I go down on that planet
    again". Nothing is deleted when he leaves; the marks are filed under their body and stop
    matching while he is elsewhere. `Status.json` names the body he is actually on, second by
    second, which is the only source that knows he has left — the journal's last Touchdown still
    says "that planet" long after he has flown away.

    The body key is the fallback for the case where the live fix has no name, which happens on some
    surfaces; a key from the session or the last landing is better than refusing to draw.
  */
  const belongsHere = belongsHereFor(fix, footKey);

  /*
    The species the commander is sampling right now, if the run is on this body.

    `ScanOrganic` tracks one species per planet, so the tracker names the only run that can be in
    progress here. Everything else on this rock is a leftover — worth keeping on the map, worth not
    mistaking for the thing being collected.
  */
  const tracker = store.exoOrganicTracker;
  const { activeSpecies, isRunSample } = runOn(store, belongsHere);
  for (const m of store.surfaceSampleMarks) {
    if (!belongsHere(m)) continue;
    const isActive = isRunSample(m);
    // The run's own distance for its marks; a leftover species' from its genus. An abandoned sample of the species
    // being sampled has none: sampling another genus destroyed it and the game no longer measures from it (owner,
    // 2026-11-06: Stratum, Bacterium, Stratum, Stratum read as Stratum scanned three times).
    const abandoned = !isActive && activeSpecies != null && m.label.trim().toLowerCase() === activeSpecies;
    const ringM = isActive ? minSampleDistanceM : abandoned ? 0 : sampleDistanceForSpeciesLabel(m.label);
    // Which of the run's scans it is (review P15): the slot of the anchor standing where the mark is.
    const k = isActive && tracker ? tracker.anchors.findIndex((a) => samePlace(a, m)) : -1;
    const scanNo = k >= 0 ? (tracker!.anchorSlots?.[k] ?? k) + 1 : undefined;
    push(m.latDeg, m.lonDeg, "sample", m.label, isActive, ringM, { name: m.label, ...(scanNo ? { scanNo } : {}) });
  }
  /*
    The next plant to sample (owner, 2026-11-04: comp scan from the ship, then drive round them): a composition scan of
    the species being sampled whose spot is outside the clonal range of every sample of this run, nearest first.
  */
  const run = tracker && activeSpecies != null && tracker.phase === "tracking" ? tracker : null;
  const outsideRange = (m: { latDeg: number; lonDeg: number }) =>
    !!run && run.anchors.every((a) => greatCircleDistanceMeters(a.latDeg, a.lonDeg, m.latDeg, m.lonDeg, R) >= minSampleDistanceM);
  const isRunPlant = (m: SurfaceMark) => !!run && !!m.codexName && run.speciesKey.toLowerCase().includes(m.codexName.toLowerCase());
  let target: SurfaceMark | null = null;
  let targetM = Infinity;
  for (const m of store.surfaceCodexMarks ?? []) {
    if (!belongsHere(m) || !isRunPlant(m) || !outsideRange(m)) continue;
    const d = greatCircleDistanceMeters(fix.latDeg, fix.lonDeg, m.latDeg, m.lonDeg, R);
    if (d < targetM) {
      target = m;
      targetM = d;
    }
  }
  const NOTE: Record<NonNullable<SurfaceMark["located"]>, string> = {
    crossing: "located from 2 scans",
    ahead: "ahead of where it was scanned",
    "scanned-from": "scanned from here",
  };
  for (const m of store.surfaceCodexMarks ?? []) {
    if (!belongsHere(m)) continue;
    const how = m.located ?? "scanned-from";
    // Active: a plant of the species being sampled (green on the radar); the others are drawn yellow (review P14).
    push(m.latDeg, m.lonDeg, "codex", `${m.label} (${m === target ? "next to sample, " : ""}${NOTE[how]})`, isRunPlant(m), 0, {
      name: m.label,
      located: how,
      ...(how === "scanned-from" && m.headingDeg != null ? { scanHeadingDeg: m.headingDeg } : {}),
      ...(m === target ? { target: true } : {}),
    });
  }
  const ship = store.surfaceShipMark;
  if (ship && belongsHere(ship)) push(ship.latDeg, ship.lonDeg, "ship", "Your ship");
  const srv = store.surfaceSrvMark;
  if (srv && belongsHere(srv)) push(srv.latDeg, srv.lonDeg, "srv", "Your SRV");

  return {
    radiusM: minimapRadiusFor(store),
    headingDeg: fix.headingDeg,
    minSampleDistanceM,
    marks,
    ...(near ? { near: true } : {}),
    altitudeM: fix.altitudeM ?? null,
    pitchDeg: fix.pitchDeg ?? null,
    eyeAboveM: eyeAboveM(),
    ...(fix.pitchFromHud ? { pitchFromHud: true, rollDeg: fix.rollDeg ?? null } : {}),
    ...(clearArm && clearArm.untilMs > Date.now() ? { clearArmed: clearArm.count } : {}),
  };
}

/** Whether a mark is on the body `Status.json` names (see buildExoMinimapDto), else the one with key `footKey`. */
function belongsHereFor(fix: FootTravelFix, footKey: string): (m: { bodyKey: string; bodyNameNorm?: string }) => boolean {
  const onBodyNorm = normStatusBodyName(fix.bodyName);
  // A mark from an older store may have no name; its key is then the only thing to go on, and
  // refusing to draw it would lose a ship that is genuinely parked here.
  return (m) => (onBodyNorm && m.bodyNameNorm ? m.bodyNameNorm === onBodyNorm : m.bodyKey === footKey);
}

/** A mark standing where a scan was taken (sessions keep exact coordinates). */
const samePlace = (a: { latDeg: number; lonDeg: number }, m: { latDeg: number; lonDeg: number }) =>
  Math.abs(a.latDeg - m.latDeg) < 1e-5 && Math.abs(a.lonDeg - m.lonDeg) < 1e-5;

/**
 * The species being sampled on this body (lower case; null: no run here), and whether a sample mark is one of its own:
 * where its own scans stand, so an earlier, abandoned run of the same species here is a leftover (review 2026-11-05:
 * its marks were green and ringed, and the walk-away arc pointed from them).
 */
function runOn(
  store: ExoOrganicOverlayHost,
  belongsHere: (m: { bodyKey: string; bodyNameNorm?: string }) => boolean,
): { activeSpecies: string | null; isRunSample: (m: SurfaceMark) => boolean } {
  const tracker = store.exoOrganicTracker;
  const activeSpecies =
    tracker && belongsHere({ bodyKey: tracker.bodyKey, bodyNameNorm: tracker.bodyNameNorm })
      ? tracker.speciesDisplay.trim().toLowerCase()
      : null;
  const ofThisRun = (m: { latDeg: number; lonDeg: number }) => !tracker?.anchors.length || tracker.anchors.some((a) => samePlace(a, m));
  return {
    activeSpecies,
    isRunSample: (m) => activeSpecies != null && m.label.trim().toLowerCase() === activeSpecies && ofThisRun(m),
  };
}

/** How long the clear key waits for its second press. */
export const CLEAR_ARM_MS = 3000;
/** The clear key's first press: on which body, until when, and how many marks would go. */
let clearArm: { untilMs: number; count: number; body: string } | null = null;

/**
 * The clear key (owner, 2026-11-04: "a key bind to do the delete of current planet scans"): the first press arms it
 * and the radar asks for a second; a second press on the same body within {@link CLEAR_ARM_MS} moves this planet's
 * sample and composition-scan marks to the file's `cleared` list (surfaceMarksFile.ts keepClearedMarks), off the radar, the screen marker and everything that
 * reads the marks ("keep in memory file but just remove them from the screen and the calculations"). The ship and the
 * SRV stay, and so do the samples of the run in progress (owner, 2026-11-05: "do not end the current sample run, just
 * remove the comp scan things from the screen"): the game still measures from them. Null when there is nothing to clear.
 */
export function pressClearMarksHere(
  store: ExoOrganicOverlayHost,
  bodyKeyOnFoot: string | null,
  nowMs: number,
  /** Sends the radar again: now, and when the wait for the second press runs out (its "press again" goes). */
  changed?: () => void,
): { armed: number } | { cleared: number } | null {
  const fix = store.exoOrganicLastFix;
  if (!fix) return null;
  const onBody = belongsHereFor(fix, bodyKeyOnFoot ?? "\u0000near");
  const { isRunSample } = runOn(store, onBody);
  const here = (m: SurfaceMark) => onBody(m) && !isRunSample(m);
  const body = normStatusBodyName(fix.bodyName) ?? bodyKeyOnFoot ?? "";
  const gone = [...store.surfaceSampleMarks.filter(here), ...(store.surfaceCodexMarks ?? []).filter(onBody)];
  if (!clearArm || clearArm.untilMs <= nowMs || clearArm.body !== body) {
    clearArm = gone.length ? { untilMs: nowMs + CLEAR_ARM_MS, count: gone.length, body } : null;
    if (!gone.length) return null;
    if (changed) {
      changed();
      setTimeout(changed, CLEAR_ARM_MS + 50).unref?.();
    }
    return { armed: gone.length };
  }
  clearArm = null;
  if (!gone.length) return null;
  keepClearedMarks(gone, new Date(nowMs).toISOString());
  store.surfaceSampleMarks = store.surfaceSampleMarks.filter((m) => !here(m));
  if (store.surfaceCodexMarks) store.surfaceCodexMarks = store.surfaceCodexMarks.filter((m) => !onBody(m));
  store.persistSurfaceMarks?.();
  changed?.();
  return { cleared: gone.length };
}

export function buildExoOrganicOverlayDto(
  store: ExoOrganicOverlayHost,
  prices: PriceIndex,
): ExoOrganicOverlayDTO | null {
  expireCelebrationIfNeeded(store as ExoOrganicJournalStore, getProjectRoot());
  const t = store.exoOrganicTracker;
  if (!t) return null;

  const fix = store.exoOrganicLastFix;
  const anchors = t.anchors;
  // By scan number, not list position: a scan that could not be placed keeps its row empty.
  const byScan = [anchorForScan(t, 0), anchorForScan(t, 1), anchorForScan(t, 2)];
  const minG = Math.max(0, Math.round(t.minSampleDistanceM));

  const avgR = (a: ExoOrganicAnchors): number =>
    typeof a?.planetRadiusM === "number" && a.planetRadiusM > 0 ? a.planetRadiusM : (fix?.planetRadiusM ?? 0);

  let distFirstM: number | null = null;
  let distSecondM: number | null = null;
  let distThirdM: number | null = null;
  let spacingBetweenSamplesM: number | null = null;

  const distTo = (a: ExoOrganicAnchors | undefined): number | null =>
    fix && a && avgR(a) > 0
      ? greatCircleDistanceMeters(fix.latDeg, fix.lonDeg, a.latDeg, a.lonDeg, avgR(a))
      : null;
  distFirstM = distTo(byScan[0]);
  distSecondM = distTo(byScan[1]);
  distThirdM = distTo(byScan[2]);
  if (byScan[0] && byScan[1]) {
    const ra = avgR(byScan[0]);
    if (ra > 0) {
      spacingBetweenSamplesM = greatCircleDistanceMeters(
        byScan[0].latDeg,
        byScan[0].lonDeg,
        byScan[1].latDeg,
        byScan[1].lonDeg,
        ra,
      );
    }
  }

  const spacingMeetsMin = spacingBetweenSamplesM != null && minG > 0 ? spacingBetweenSamplesM >= minG : null;

  const separationForSecondSampleM = effectiveSampleCount(t) === 1 ? distFirstM : null;
  const separationMeetsMin =
    separationForSecondSampleM != null && minG > 0 ? separationForSecondSampleM >= minG : null;

  let distToNearestSampleM: number | null = null;
  if (fix && anchors.length > 0) {
    let best: number | null = null;
    for (const a of anchors) {
      const R = avgR(a);
      if (R <= 0) continue;
      const d = greatCircleDistanceMeters(fix.latDeg, fix.lonDeg, a.latDeg, a.lonDeg, R);
      if (best === null || d < best) best = d;
    }
    distToNearestSampleM = best != null ? Math.round(best) : null;
  }
  const nearestSampleMeetsMin =
    distToNearestSampleM != null && minG > 0 ? distToNearestSampleM >= minG : null;

  const label = t.speciesDisplay;
  const baseCredits = lookupPrice(prices, label, label);
  const ff: 1 | 5 = store.firstFootfallBodies.has(t.bodyKey) ? 5 : 1;

  /*
    The list price × 5 on a first-footfall body, else × 1: the bonus is the first footfall's, never a new codex entry's
    (owner 2026-11-06: a commander's HUD said "5,000,000 CR (new codex 5×)" where the app, rightly, said 1.00 M with the
    footfall "other CMDR"). The same as the unsold value (organicValue.ts).
  */
  const payEstimate = baseCredits != null ? Math.round(baseCredits * ff) : null;

  let finalCredits: number | null = null;
  let analyseWasLogged: boolean | null = null;
  if (t.phase === "celebrate") {
    analyseWasLogged = t.analyseWasLogged === true;
    finalCredits = payEstimate;
  }

  const celebrationRemainSec =
    t.phase === "celebrate" ? Math.max(0, Math.ceil((t.celebrationUntil - Date.now()) / 1000)) : 0;

  const runStartedMs =
    typeof store.organicRunStartedAtMs === "function"
      ? store.organicRunStartedAtMs(t.bodyKey, t.speciesKey)
      : undefined;

  return {
    visible: true,
    phase: t.phase,
    celebrationRemainSec,
    runStartedIso:
      runStartedMs != null && Number.isFinite(runStartedMs) ? new Date(runStartedMs).toISOString() : null,
    speciesDisplay: label,
    minSampleDistanceM: minG,
    distToFirstM: distFirstM != null ? Math.round(distFirstM) : null,
    distToSecondM: distSecondM != null ? Math.round(distSecondM) : null,
    distToThirdM: distThirdM != null ? Math.round(distThirdM) : null,
    spacingBetweenSamplesM: spacingBetweenSamplesM != null ? Math.round(spacingBetweenSamplesM) : null,
    spacingMeetsMin,
    separationForSecondSampleM:
      separationForSecondSampleM != null ? Math.round(separationForSecondSampleM) : null,
    separationMeetsMin,
    baseCredits,
    payEstimate,
    finalCredits,
    analyseWasLogged,
    footfallMult: ff,
    sampleCount: effectiveSampleCount(t),
    trackingBodyKey: t.bodyKey,
    distToNearestSampleM,
    nearestSampleMeetsMin,
  };
}
