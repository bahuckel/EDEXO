/**
 * The small files a journal line keeps up to date (the ship last flown, the surface marks, the plants scanned on foot),
 * while the journals are read again: a whole history changes them hundreds of times, each time written through to the
 * disk, and only the last state counts. They wait until the reading is over, one write each.
 *
 * In the thread that reads the history anew beside the running app (journalRebuildWorker.ts) they wait for good: those
 * files are the running app's.
 */
let held = false;
const waiting = new Map<string, () => void>();

/** Runs `write` now, or once when the replay is over; `key` names the file, and a later write of it takes its place. */
export function writeUnlessReplaying(key: string, write: () => void): void {
  if (held) waiting.set(key, write);
  else write();
}

export function holdReplayWrites(): void {
  held = true;
}

/** The replay is over (or the app is closing): what waited is written. */
export function releaseReplayWrites(): void {
  held = false;
  const writes = [...waiting.values()];
  waiting.clear();
  for (const write of writes) write();
}
