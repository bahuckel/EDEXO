/**
 * The worker thread of journalRebuild.ts: every journal into a store of its own, handed over as a journal cache. It writes
 * no file: all of them are the running app's.
 */
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import type { JournalLine } from "../shared/types.js";
import { setActiveCommander } from "./activeCommander.js";
import { errorText } from "./errorText.js";
import { unknownExobioKey } from "./exobioUnknown.js";
import { handOverFootScans } from "./footScannedRecord.js";
import { GameStateStore } from "./gameState.js";
import { englishJournalLine, gameEnglishNames } from "./journalEnglish.js";
import { packJournalMergeCache } from "./journalMergeCache.js";
import type { RebuildAnswer, RebuildRequest, RebuiltHistory } from "./journalRebuild.js";
import { replayJournals } from "./journalReplay.js";
import { makeReplayLineApplier } from "./journalReplayGuards.js";
import { holdSampleSessionFileForReplay } from "./organicSampleSessionFile.js";
import { setProjectRoot } from "./paths.js";
import { holdReplayWrites } from "./replayWrites.js";

async function rebuild(q: RebuildRequest): Promise<RebuiltHistory> {
  setProjectRoot(q.projectRoot);
  setActiveCommander(q.commander);
  holdReplayWrites();
  const footScans = handOverFootScans();
  const store = new GameStateStore();
  holdSampleSessionFileForReplay(() => store.lastEventIso);
  const english = gameEnglishNames(q.projectRoot);
  const unknown = new Map<string, JournalLine>();
  const { apply } = makeReplayLineApplier((raw) => {
    const line = englishJournalLine(raw, english);
    store.apply(line);
    const key = unknownExobioKey(line);
    if (key && !unknown.has(key)) unknown.set(key, line);
  });
  const files = q.paths.map((path, i) => ({ path, until: q.manifest[i]!.size }));
  let newestEnd = 0;
  await replayJournals(store, files, apply, (_, end) => (newestEnd = end));
  if (newestEnd !== files.at(-1)?.until) throw new Error("the newest journal is not the one the app read");
  const made = await packJournalMergeCache(q.journalDir, q.manifest, store, q.journalHistoryPreset);
  if (!made) throw new Error("the journals gave no history");
  return { ...made, footScans, unknownExobio: [...unknown.values()] };
}

if (!isMainThread && parentPort) {
  const port = parentPort;
  rebuild(workerData as RebuildRequest).then(
    (history) => port.postMessage({ history } satisfies RebuildAnswer),
    (e: unknown) => port.postMessage({ error: errorText(e) } satisfies RebuildAnswer),
  );
}
