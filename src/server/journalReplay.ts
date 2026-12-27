/**
 * Every journal into a store, oldest first: the reading of a whole history, by the app itself (journalPipeline.ts) or by
 * the thread that does it beside the running app (journalRebuildWorker.ts).
 */
import { promises as fs } from "node:fs";
import type { JournalLine } from "../shared/types.js";
import type { GameStateStore } from "./gameState.js";
import { applyJournalBytes } from "./journalWatcher.js";

/**
 * Journals asked of the disk ahead of the one being applied. A file asked for one at a time costs a hard disk, or a virus
 * scanner looking at each, its full wait every time.
 */
const READ_AHEAD = 4;

const packedBySystem = (store: GameStateStore) => [store.bodies, store.soldExplorationScans];

/** Applies the files' lines; `onFile` hears how far each was read. Afterwards {@link packAwayReplayed}. */
export async function replayJournals(
  store: GameStateStore,
  /** `until`: read no further than this byte. */
  files: readonly { path: string; until?: number }[],
  apply: (line: JournalLine) => void,
  onFile: (index: number, end: number) => void,
): Promise<void> {
  keepOpenForReplay(store);
  const ahead: Promise<Buffer>[] = [];
  const ask = (path: string): Promise<Buffer> => {
    const bytes = fs.readFile(path);
    // Heard where it is waited for: a failure further on must not end the process before its turn.
    bytes.catch(() => {});
    return bytes;
  };
  for (let i = 0; i < files.length; i++) {
    while (ahead.length < READ_AHEAD && i + ahead.length < files.length) ahead.push(ask(files[i + ahead.length]!.path));
    const bytes = await ahead.shift()!;
    onFile(i, await applyJournalBytes(bytes.subarray(0, files[i]!.until), 0, false, apply, true));
  }
}

/** A replay comes back to its systems again and again: none is packed away until {@link packAwayReplayed}. */
export function keepOpenForReplay(store: GameStateStore): void {
  for (const m of packedBySystem(store)) m.keepAllOpen();
}

/** Packs the systems away, a turn for everything else after every few. */
export async function packAwayReplayed(store: GameStateStore): Promise<void> {
  for (const m of packedBySystem(store)) while (m.packAway(50)) await new Promise((r) => setImmediate(r));
}
