/**
 * The radar's marks besides the samples (split out of server/exoOrganicIngest.ts): composition
 * scans placed where the plant is, the SRV's spot, and the codex marks kept per body.
 */
import type { FootTravelFix } from "./footTravelStatus.js";
import { withCodexScan, type SurfaceMark } from "./surfaceMarksFile.js";
import { eyeAboveM, learnEyeHeight } from "./eyeHeight.js";
import type { JournalLine } from "../shared/types.js";
import { normStatusBodyName } from "./organicSampleSessionFile.js";
import { bodyKey } from "../shared/bodyKey.js";
import { ExoOrganicJournalStore, ExoOrganicOverlayHost } from "./exoOrganicIngest.js";

/**
 * A biological `CodexEntry` with a position (the ship's composition scanner, or one on foot): a radar waypoint for
 * that plant until the species is logged on the body. `CodexEntry` carries Latitude, Longitude and BodyID (97 of 97
 * biological ones in the owner's October journals), so `Status.json` is needed only for the body's name.
 */
export function addCodexScanMark(store: ExoOrganicJournalStore, line: JournalLine, statusFix: FootTravelFix | null): void {
  if (line.Category !== "$Codex_Category_Biology;") return;
  const { SystemAddress: sa, BodyID: bodyId, Latitude: lat, Longitude: lon, Name: name } = line;
  if (typeof sa !== "number" || typeof bodyId !== "number" || typeof lat !== "number" || typeof lon !== "number") return;
  if (typeof name !== "string" || !name.trim()) return;
  const bk = bodyKey(sa, bodyId);
  const label =
    typeof line.Name_Localised === "string" && line.Name_Localised.trim() ? line.Name_Localised.trim() : name;
  const bodyName = store.explorationScans.get(bk)?.bodyName ?? statusFix?.bodyName ?? null;
  const atIso = typeof line.timestamp === "string" ? line.timestamp : new Date().toISOString();
  /*
    How the scanner was pointed, from Status.json at that moment (the line has no heading): only in the ship, where
    Status.json reports an altitude. On foot the line's position is the plant itself, and a heading there would draw a
    line through it that crosses nothing real.
  */
  const inShip = statusFix?.altitudeM != null;
  const radiusM = statusFix?.planetRadiusM ?? store.explorationScans.get(bk)?.radius ?? 0;
  setCodexMarks(
    store,
    withCodexScan(
      store.surfaceCodexMarks ?? [],
      { bodyKey: bk, bodyNameNorm: normStatusBodyName(bodyName) ?? "", label, atIso, codexName: name },
      {
        latDeg: lat,
        lonDeg: lon,
        headingDeg: inShip ? (statusFix?.headingDeg ?? null) : null,
        altitudeM: inShip ? (statusFix?.altitudeM ?? null) : null,
        pitchDeg: inShip ? (statusFix?.pitchDeg ?? null) : null,
        atIso,
        ...(inShip && statusFix?.pitchFromHud ? { pitchFromHud: true } : {}),
        ...(inShip ? { eyeAboveM: eyeAboveM() } : {}),
      },
      radiusM,
    ),
  );
  // A plant two scans placed teaches the ship's eye height (eyeHeight.ts).
  for (const m of store.surfaceCodexMarks ?? [])
    if (m.bodyKey === bk && m.codexName === name && m.located === "crossing" && m.scans) learnEyeHeight(m, m.scans, radiusM);
}

/**
 * The SRV left on the surface (plan 1.3.6 S-2, owner 2026-11-02): stepping out of it (`Disembark`, `SRV: true`) marks
 * where it stands, from `Status.json` at that moment (the line has no position); boarding it again, docking it in the
 * ship, launching another or losing it clears the mark. True when the line was one of these.
 */
export function srvMarkLine(store: ExoOrganicJournalStore, line: JournalLine, statusFix: FootTravelFix | null): boolean {
  const e = line.event;
  if (e === "Disembark" && line.SRV === true) {
    const sa = line.SystemAddress;
    const bodyId = line.BodyID;
    if (!statusFix || typeof sa !== "number" || typeof bodyId !== "number") return true;
    const bk = bodyKey(sa, bodyId);
    const bodyName = (typeof line.Body === "string" && line.Body.trim()) || store.explorationScans.get(bk)?.bodyName || statusFix.bodyName;
    store.surfaceSrvMark = {
      bodyKey: bk,
      bodyNameNorm: normStatusBodyName(bodyName ?? null) ?? "",
      latDeg: statusFix.latDeg,
      lonDeg: statusFix.lonDeg,
      label: "Your SRV",
      atIso: typeof line.timestamp === "string" ? line.timestamp : new Date().toISOString(),
    };
    store.persistSurfaceMarks?.();
    return true;
  }
  // Flying the ship off (not a dismissed ship lifting off on its own) leaves no SRV behind: the game recalls it.
  const flownOff = (e === "Liftoff" && line.PlayerControlled === true) || e === "SupercruiseEntry" || e === "FSDJump";
  if ((e === "Embark" && line.SRV === true) || e === "DockSRV" || e === "LaunchSRV" || e === "LaunchVessel" || e === "SRVDestroyed" || flownOff) {
    if (store.surfaceSrvMark) {
      store.surfaceSrvMark = null;
      store.persistSurfaceMarks?.();
    }
    return true;
  }
  return false;
}

/** The waypoints changed (the helpers hand back the same list when nothing did): keep and write them. */
export function setCodexMarks(store: ExoOrganicOverlayHost, next: SurfaceMark[]): void {
  if (next === store.surfaceCodexMarks || (!next.length && !store.surfaceCodexMarks?.length)) return;
  store.surfaceCodexMarks = next;
  store.persistSurfaceMarks?.();
}
