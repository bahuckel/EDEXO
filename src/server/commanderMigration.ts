/*
  The commander for this run, and the move of the files from before 1.3.1 into a commander's folder (per-commander
  profiles; plan-25102026-commander-profiles).

  Before 1.3.1 every commander's data shared the app data folder. A start with a commander moves any per-commander
  file (paths.ts PER_COMMANDER_ENTRIES) still at the top of the app data folder into the folder of the commander that
  start picks — the newest journal's, normally the one who played last, which for a player with one account is simply
  theirs. Other commanders start empty and fill from their own journals.

  Not once only. A name found at the top later came from one of two places:
  - A whole restore of a backup made before 1.3.1 (a restore puts files back where they were; backup.ts names them in
    COMMANDER_MOVE_FILE). The restored file wins, and the commander's own stays beside it as `<name>.bak-<time>`
    (backups leave `.bak-` copies out).
  - A run whose journals named nobody: the folder was not there at that start (a drive not connected, a cloud folder
    still loading), and the app kept its few new notices and marks at the top. Those never replace what the commander
    has: they go into `no-commander-<time>/`, and bookmarks made meanwhile are added to the commander's list.
  Moved, not copied, so nothing is there twice.
*/
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BookmarkDTO } from "../shared/bookmarks.js";
import { activeCommander, chooseCommander, setActiveCommander } from "./activeCommander.js";
import { writeFileAtomic } from "./atomicWrite.js";
import { foldersWith, holdsSomething, NO_COMMANDER_PREFIX, readPendingMoves, writePendingMoves, type PendingMoves } from "./commanderFiles.js";
import { getHudBridge } from "./hudBridge.js";
import { listJournalCommanders, type CommanderSummary, type JournalCommander } from "./journalCommanders.js";
import { persistJournalDirPreference } from "./journalDirPreference.js";
import { listJournalFilesChronological } from "./journalWatcher.js";
import { commanderFolderName, PER_COMMANDER_ENTRIES, resolveUserSettingsJsonPath } from "./paths.js";

/** Add the bookmarks of `from` to the list in `to`, but none for a place that list already has. */
function addBookmarks(from: string, to: string): void {
  const read = (f: string) => JSON.parse(readFileSync(f, "utf8")) as { items: BookmarkDTO[] };
  const keys = (b: BookmarkDTO) => [b.id, `${b.systemAddress ?? "?"}|${b.bodyKey ?? ""}`, `${b.system.toLowerCase()}|${b.bodyKey ?? ""}`];
  const list = read(to);
  const have = new Set(list.items.flatMap(keys).filter((k) => !k.startsWith("?|")));
  const fresh = read(from).items.filter((b) => !keys(b).some((k) => have.has(k)));
  if (fresh.length) writeFileAtomic(to, `${JSON.stringify({ ...list, items: [...list.items, ...fresh] }, null, 1)}\n`);
}

/** Put what a run without a commander left under `name` out of the way; `own` is the commander's folder, `having` those with that name. */
function setAside(appDataDir: string, name: string, own: string, having: string[], stamp: string): void {
  const from = join(appDataDir, name);
  // Rebuilt from the journals, or a folder made and never used: nothing to keep.
  if (name === ".edexo-cache" || !holdsSomething(from)) {
    rmSync(from, { recursive: true, force: true });
    return;
  }
  const folder = `${NO_COMMANDER_PREFIX}${stamp}`;
  const aside = join(appDataDir, folder, name);
  mkdirSync(dirname(aside), { recursive: true });
  renameSync(from, aside);
  console.log(`commanders: ${name} from a run without a commander is in ${folder}`);
  // With a second commander's list there too, nobody can say whose the new ones are.
  if (name !== "edexo-bookmarks.json" || having.length !== 1 || having[0] !== own) return;
  try {
    addBookmarks(aside, join(appDataDir, "commanders", own, name));
  } catch (e) {
    console.warn("commanders: could not add the bookmarks made without a commander:", e);
  }
}

/**
 * Move the per-commander files at the top of the app data folder into `fid`'s folder; the names moved. `fidOf` finds
 * the commander a restored backup names, whose files go into their own folder whoever this start picked.
 */
export function migrateIntoCommanderFolder(
  appDataDir: string,
  fid: string,
  now = new Date(),
  fidOf: (commander: string) => string | null = () => null,
): string[] {
  const pending = readPendingMoves(appDataDir);
  const left: PendingMoves = {};
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const moved: string[] = [];
  for (const name of PER_COMMANDER_ENTRIES) {
    const from = join(appDataDir, name);
    if (!existsSync(from)) continue;
    const due = pending[name];
    const having = foldersWith(appDataDir, name);
    const owner = due?.fid ?? (due?.commander ? fidOf(due.commander) : null) ?? fid;
    const into = join(appDataDir, "commanders", commanderFolderName(owner));
    try {
      if (!due && having.length) {
        setAside(appDataDir, name, commanderFolderName(fid), having, stamp);
        continue;
      }
      mkdirSync(into, { recursive: true });
      const to = join(into, name);
      const bak = holdsSomething(to) ? `${to}.bak-${stamp}` : null;
      if (bak) renameSync(to, bak);
      else rmSync(to, { recursive: true, force: true });
      try {
        renameSync(from, to);
      } catch (e) {
        if (bak) renameSync(bak, to);
        throw e;
      }
      moved.push(name);
    } catch (e) {
      // Left where it was: that commander starts without it (a file can be locked by a sync tool or a scanner).
      console.warn(`commanders: could not move ${name}:`, e);
      // The next start must still know it is theirs: by then their folder may have a new one of that name.
      if (due || !having.length) left[name] = { fid: owner };
    }
  }
  try {
    if (Object.keys(pending).length || Object.keys(left).length) writePendingMoves(appDataDir, left);
  } catch (e) {
    console.warn("commanders: could not note what is still to move:", e);
  }
  return moved;
}

/**
 * A new journal folder, before anything of it is read. Null: this run may read it, since it has journals of this run's
 * commander, or nobody's. Else it is another commander's, or the first folder that names anybody, and a run is for one
 * commander from its start to its end (activeCommander.ts): the folder is saved and the server starts again for the one
 * who played last there. A server that cannot start itself again says so.
 */
export async function startAgainForFolder(
  journalDir: string,
): Promise<{ ok: boolean; error?: string; commander?: JournalCommander } | null> {
  const all = await listJournalFilesChronological(journalDir, { minFileStartUtcMs: null, allCommanders: true });
  const now = activeCommander();
  const c = chooseCommander(all, now?.fid);
  if (!c || c.fid === now?.fid) return null;
  const bridge = getHudBridge();
  if (typeof bridge?.switchCommander !== "function") {
    // Nobody yet and one commander only: nothing to mix, and the next start moves the files into their folder.
    if (!now && listJournalCommanders(all).length === 1) return null;
    persistJournalDirPreference(journalDir);
    return { ok: false, error: `Saved. This folder has CMDR ${c.name}'s journals: start the server again to show them.` };
  }
  persistJournalDirPreference(journalDir);
  const r = await bridge.switchCommander({ fid: c.fid });
  if (!r.ok) return { ok: false, error: r.error ?? "The server could not start again." };
  return { ok: true, commander: { fid: c.fid, name: c.name } };
}

/**
 * Pick this run's commander from every journal in `journalDir` (EDEXO_COMMANDER first, else the newest journal's),
 * make it active, and move the per-commander files still at the top of the app data folder (see the top).
 */
export async function pickCommanderForRun(journalDir: string): Promise<CommanderSummary | null> {
  const all = await listJournalFilesChronological(journalDir, { minFileStartUtcMs: null, allCommanders: true });
  const c = chooseCommander(all, process.env.EDEXO_COMMANDER);
  setActiveCommander(c ? { fid: c.fid, name: c.name } : null);
  if (c) {
    const fidOf = (name: string) => listJournalCommanders(all).find((x) => x.name.toLowerCase() === name.toLowerCase())?.fid ?? null;
    const moved = migrateIntoCommanderFolder(dirname(resolveUserSettingsJsonPath()), c.fid, new Date(), fidOf);
    if (moved.length) console.log(`commanders: moved ${moved.length} file(s) into a commander's folder`);
  }
  return c;
}
