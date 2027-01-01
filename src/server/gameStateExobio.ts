/*
  The exobiology runs' reads and the achievements they count towards (gameState.ts), as functions over the store
  (1.4.4 class refactor: moved out of GameStateStore unchanged; the class keeps one-line methods that call these).
*/
import type { JournalLine, SpeciesEntry } from "../shared/types.js";
import { speciesKeyFromOrganicJournal, speciesEntryMatchesOrganicLabel } from "./organicTracking.js";
import { getProjectRoot } from "./paths.js";
import { regionJoinKey } from "../shared/regionMap.js";
import { codexEntryKey } from "../shared/codexLog.js";
import { isPlantKey } from "../shared/achievements.js";
import { regionForSystem } from "./regionMapData.js";
import { bodyKey } from "../shared/bodyKey.js";
import type { GameStateStore } from "./gameState.js";

/**
 * An `Analyse` put back on the body its run was taken on (plan 2.4, Fable S4).
 *
 * The game no longer makes the commander wait for the analysis: board and fly off, and `Analyse`
 * fires wherever the ship is by then, naming that body (owner, 2026-09-22). `Log` and `Sample` are
 * always written at the plant. So an `Analyse` for a species with no open run on its own body, while
 * exactly one run of that species elsewhere has both its samples, belongs to that run. Anything else — its own run
 * open, none open, two open — leaves the line as the game wrote it. On the owner's 395 runs (journals,
 * 2026-10-02) every `Analyse` followed `Log, Sample, Sample` on its own body, so this changes nothing
 * there. Call it before `apply()`, which closes the run.
 */
export function ownBodyForAnalyse(s: GameStateStore, line: JournalLine): JournalLine {
  if (line.event !== "ScanOrganic" || line.ScanType !== "Analyse") return line;
  const sa = line.SystemAddress;
  const body = line.Body;
  if (typeof sa !== "number" || typeof body !== "number") return line;
  const speciesKey = speciesKeyFromOrganicJournal(line);
  if (s.organicRunStartedAt.has(`${bodyKey(sa, body)}::${speciesKey}`)) return line;
  const suffix = `::${speciesKey}`;
  // A run ready for its analysis: both samples in. A plant logged and left elsewhere is not one.
  const open = [...s.organicRunStartedAt.keys()].filter(
    (k) => k.endsWith(suffix) && s.organicAnalyseByKey.get(k)?.count === 2,
  );
  if (open.length !== 1) return line;
  const [runSa, runBody] = open[0]!.slice(0, -suffix.length).split(":").map(Number);
  if (!Number.isFinite(runSa) || !Number.isFinite(runBody)) return line;
  return { ...line, SystemAddress: runSa, Body: runBody } as JournalLine;
}

/**
 * The unfinished runs are over: another plant was sampled (`except` is the run that goes on), or the ship left the
 * planet. The next one of that species there is a new one, with its own clock and count. A run with both its samples in
 * still waits for its `Analyse` (see {@link ownBodyForAnalyse}).
 */
export function endUnfinishedRuns(s: GameStateStore, except?: string): void {
  for (const key of s.organicRunStartedAt.keys()) {
    const count = s.organicAnalyseByKey.get(key)?.count ?? 0;
    if (key === except || count === 2) continue;
    s.organicRunStartedAt.delete(key);
    if (count < 2) s.organicAnalyseByKey.delete(key);
  }
}

/** True when journal shows three organic analyses for this database row on this body. */
export function isOrganicAnalysisCompleteForEntry(s: GameStateStore, bodyStateKey: string, entry: SpeciesEntry): boolean {
  const prefix = `${bodyStateKey}::`;
  for (const [k, v] of s.organicAnalyseByKey) {
    if (!k.startsWith(prefix)) continue;
    if (v.count < 3) continue;
    if (speciesEntryMatchesOrganicLabel(entry, v.label)) return true;
  }
  return false;
}

export function noteAchievementDone(s: GameStateStore, key: string, ts: string): void {
  const prev = s.achievementDone.get(key);
  if (prev === undefined || (ts && ts < prev)) s.achievementDone.set(key, ts);
}

/**
 * The third sample of a variant: it counts for the region it was taken in, with or without a codex line of its own
 * (gameStateEventsSignals.ts `onCodexEntry`, where nearly all have counted by then). `ScanOrganic` names no region, so
 * it is the one the system's codex line gave, or else where the commander is standing.
 */
export function noteSampledAchievement(s: GameStateStore, line: JournalLine, systemAddress: number, ts: string): void {
  const entry = codexEntryKey(typeof line.Variant === "string" ? line.Variant : "");
  if (!isPlantKey(entry)) return;
  let rk = s.codexRegionBySystem.get(systemAddress) ?? "";
  if (!rk && s.commanderPos && s.currentSystemAddress === systemAddress) {
    const p = s.commanderPos;
    rk = regionJoinKey(regionForSystem(getProjectRoot(), p.x, p.y, p.z));
  }
  if (rk) s.noteAchievementDone(`${rk}|${entry}`, ts);
}
