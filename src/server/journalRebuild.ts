/**
 * The history read anew beside the running app.
 *
 * An update that adds to what the store keeps of the journals makes the saved copy (journalMergeCache.ts) an old one, and
 * reading every journal again took a long history most of a minute behind a loading screen. The app opens with the old
 * copy instead; a worker thread (journalRebuildWorker.ts) reads the journals into a store of its own, exactly as far as
 * the app had read them, and hands that over as a new copy. The pipeline (journalPipeline.ts) takes it over between two
 * live lines, with the lines that came meanwhile, and saves it.
 */
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import type { JournalHistoryPreset } from "../shared/journalHistoryPreset.js";
import type { JournalLine } from "../shared/types.js";
import { activeCommander } from "./activeCommander.js";
import type { FootScan } from "./footScannedRecord.js";
import type { GameStateStore } from "./gameState.js";
import { keepLive } from "./gameStateReset.js";
import { knowDestination } from "./gameStateSurface.js";
import type { JournalCommander } from "./journalCommanders.js";
import type { JournalFileFingerprint, JournalMergeMetaFile } from "./journalMergeCache.js";
import type { JournalMergeCachePayload } from "./journalMergePayload.js";
import { workerFile } from "./workerFile.js";

export interface RebuildRequest {
  journalDir: string;
  /** Every journal, oldest first, and beside it how far it is read. */
  paths: string[];
  manifest: JournalFileFingerprint[];
  journalHistoryPreset: JournalHistoryPreset;
  projectRoot: string;
  /** Whose files the store reads (the surface marks). */
  commander: JournalCommander | null;
}

export interface RebuiltHistory {
  meta: JournalMergeMetaFile;
  packed: Uint8Array;
  /** What reading the journals also puts in the app's own files: the plants scanned on foot, exobiology lines not known. */
  footScans: FootScan[];
  unknownExobio: JournalLine[];
}

export type RebuildAnswer = { history: RebuiltHistory } | { error: string };

export interface HistoryRebuild {
  /** Null when it was stopped; rejects when the worker failed. */
  done: Promise<RebuiltHistory | null>;
  stop(): void;
}

/** The worker's file; null in a build or a test run without one, which reads the journals itself. */
export const rebuildWorkerFile = (): string | null => workerFile("journal-rebuild.cjs", "journalRebuildWorker.ts");

/** From source the thread needs tsx of its own: the one the server runs under does not reach into it. */
function startWorker(file: string, workerData: RebuildRequest): Worker {
  if (!file.endsWith(".ts")) return new Worker(file, { workerData });
  const start = `import("tsx/esm/api").then((t) => (t.register(), import(${JSON.stringify(pathToFileURL(file).href)})))`;
  return new Worker(start, { eval: true, workerData });
}

export function startHistoryRebuild(file: string, request: Omit<RebuildRequest, "commander">): HistoryRebuild {
  const worker = startWorker(file, { ...request, commander: activeCommander() });
  // Closing the app does not wait for it: the old copy is still there, and the next start does this again.
  worker.unref();
  let stopped = false;
  const done = new Promise<RebuiltHistory | null>((resolve, reject) => {
    worker.once("message", (a: RebuildAnswer) => ("history" in a ? resolve(a.history) : reject(new Error(a.error))));
    worker.once("error", reject);
    worker.once("exit", () => (stopped ? resolve(null) : reject(new Error("the worker ended without an answer"))));
  });
  return {
    done,
    stop() {
      stopped = true;
      void worker.terminate();
    },
  };
}

/**
 * The store's history exchanged for `payload` and the `lines` that came after it, in one go: nothing that reads the store
 * runs in between. What is about this moment stays (gameStateReset.ts {@link keepLive}). False, and nothing changed, when
 * the payload does not read.
 */
export function exchangeHistory(
  store: GameStateStore,
  payload: JournalMergeCachePayload,
  lines: readonly JournalLine[],
  apply: (line: JournalLine) => void,
): boolean {
  const putBack = keepLive(store);
  if (!store.hydrateJournalMergePayload(payload)) return false;
  for (const line of lines) apply(line);
  putBack();
  knowDestination(store);
  store.historyRevision += 1;
  store.engineeringRev += 1;
  store.boxelsRevision += 1;
  return true;
}
