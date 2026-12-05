/**
 * Every discovery scan in his journals, for the owner's body count tracker (docs/plan-1.4.5.md §4l). The store drops a
 * system's honk once its data is sold (gameStateSales.ts clearExplorationDataForSystems), so the store alone knew 191
 * of his 4,650 honked systems. The journals keep them all: each file's FSSDiscoveryScan lines are read once (387 MB of
 * journals, a file at a time with the event loop free between files) and kept by file name, size and time, so a later
 * report re-reads only the file the game is writing.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

const perFile = new Map<string, { size: number; mtimeMs: number; honks: [number, number][] }>();

/** The FSSDiscoveryScan lines of one journal's text: [SystemAddress, BodyCount], in order. */
export function honksInJournal(text: string): [number, number][] {
  const out: [number, number][] = [];
  let at = text.indexOf('"FSSDiscoveryScan"');
  while (at >= 0) {
    const start = text.lastIndexOf("\n", at) + 1;
    let end = text.indexOf("\n", at);
    if (end < 0) end = text.length;
    try {
      const e = JSON.parse(text.slice(start, end)) as { event?: unknown; SystemAddress?: unknown; BodyCount?: unknown };
      if (e.event === "FSSDiscoveryScan" && typeof e.SystemAddress === "number" && typeof e.BodyCount === "number" && e.BodyCount > 0)
        out.push([e.SystemAddress, e.BodyCount]);
    } catch {
      /* a cut line */
    }
    at = text.indexOf('"FSSDiscoveryScan"', end);
  }
  return out;
}

/** System address → its body count by the last discovery scan in his journals (oldest file first). */
export async function journalHonks(dir: string): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => /^Journal\..*\.log$/i.test(n)).sort();
  } catch {
    return out;
  }
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const st = await stat(file);
      let got = perFile.get(file);
      if (!got || got.size !== st.size || got.mtimeMs !== st.mtimeMs) {
        got = { size: st.size, mtimeMs: st.mtimeMs, honks: honksInJournal(await readFile(file, "utf8")) };
        perFile.set(file, got);
      }
      for (const [a, n] of got.honks) out.set(a, n);
    } catch {
      /* a file the game holds or that went: the next report reads it */
    }
  }
  return out;
}
