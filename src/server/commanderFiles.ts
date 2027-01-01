/*
  The per-commander names (paths.ts PER_COMMANDER_ENTRIES) found at the top of the app data folder, where a run whose
  journals name nobody keeps them, and a backup from before the commander folders puts them back. What the move into a
  commander's folder (commanderMigration.ts) and a restore (backup.ts) both have to know about them.
*/
import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";
import { PER_COMMANDER_ENTRIES } from "./paths.js";

/** The folder a run without a commander's files go into when that commander has files of their own: never removed by the app. */
export const NO_COMMANDER_PREFIX = "no-commander-";

/** Names at the top that go over the commander's own at the next start with a commander, and whose they are if known. */
export const COMMANDER_MOVE_FILE = "edexo-commander-move.json";
export type PendingMoves = Record<string, { fid?: string; commander?: string }>;

const ENTRIES: ReadonlySet<string> = new Set(PER_COMMANDER_ENTRIES);

/** The per-commander name a path in the app data folder belongs to, when it lies at the top; else null. */
export function topCommanderEntry(rel: string): string | null {
  const top = rel.split("/")[0]!;
  return ENTRIES.has(top) ? top : null;
}

/** There and not just an empty folder: a start makes some of them before anything is kept in them. */
export function holdsSomething(file: string): boolean {
  const st = statSync(file, { throwIfNoEntry: false });
  return !!st && (!st.isDirectory() || readdirSync(file).length > 0);
}

/** The commander folders that have something of that name. */
export function foldersWith(appDataDir: string, name: string): string[] {
  let folders: string[];
  try {
    folders = readdirSync(join(appDataDir, "commanders"));
  } catch {
    return [];
  }
  return folders.filter((f) => {
    try {
      return holdsSomething(join(appDataDir, "commanders", f, name));
    } catch (e) {
      // One that cannot be looked at is there: taken as missing, another file would go over it.
      return (e as NodeJS.ErrnoException).code !== "ENOTDIR";
    }
  });
}

export function readPendingMoves(appDataDir: string): PendingMoves {
  try {
    const v = JSON.parse(readFileSync(join(appDataDir, COMMANDER_MOVE_FILE), "utf8")) as unknown;
    const out: PendingMoves = {};
    for (const [name, x] of Object.entries(v && typeof v === "object" ? v : {}) as [string, { fid?: unknown; commander?: unknown } | null][])
      out[name] = {
        ...(typeof x?.fid === "string" ? { fid: x.fid } : {}),
        ...(typeof x?.commander === "string" ? { commander: x.commander } : {}),
      };
    return out;
  } catch {
    return {};
  }
}

export function writePendingMoves(appDataDir: string, moves: PendingMoves): void {
  const file = join(appDataDir, COMMANDER_MOVE_FILE);
  if (Object.keys(moves).length) writeFileAtomic(file, JSON.stringify(moves));
  else rmSync(file, { force: true });
}
