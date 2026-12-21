/**
 * The owner's own extra module (his exe only): `owner-tools.mjs` beside `owner-tools.flag` (ownerTools.ts). Without the
 * flag, as in every release, nothing is looked for; without the file nothing happens. The module gets the small set of
 * calls below and nothing else of the app; one that fails to load or start is logged and left out.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ExplorationScanRecord, JournalLine } from "../shared/types.js";
import type { GameStateStore } from "./gameState.js";
import type { NoticesService, OwnerExtraNotice } from "./notices.js";
import { onLiveJournalLine } from "./journalTap.js";
import { ownerToolsOn } from "./ownerTools.js";

export const OWNER_EXTRA_FILE = "owner-tools.mjs";

export interface OwnerExtraApi {
  /** The folder of EDEXO's settings. */
  settingsDir: string;
  /** The scans of the system the commander is in. */
  currentSystemBodies(): Iterable<ExplorationScanRecord>;
  /** Every scan known. */
  allBodies(): Iterable<ExplorationScanRecord>;
  /** Follows the live journal lines (journalTap.ts). */
  onLine(fn: (line: JournalLine) => void): void;
  /** Puts a notice into the mail icon, once per id, ever; true when it was added (then it is sent to the windows). */
  notify(n: OwnerExtraNotice, at: string): boolean;
}

/** What the module exports: starts it, and may return what stops it. */
export type StartOwnerExtra = (api: OwnerExtraApi) => (() => void) | void;

export async function startOwnerExtra(d: {
  projectRoot: string;
  settingsDir: string;
  store: Pick<
    GameStateStore,
    "currentSystemAddress" | "liveScansInSystem" | "soldScansInSystem" | "explorationScans" | "soldExplorationScans"
  >;
  notices: Pick<NoticesService, "announceOwnerExtra">;
  push: () => void;
}): Promise<() => void> {
  const file = path.join(d.projectRoot, OWNER_EXTRA_FILE);
  if (!ownerToolsOn(d.projectRoot) || !existsSync(file)) return () => {};
  const { store } = d;
  const offs: (() => void)[] = [];
  const stop = () => {
    for (const off of offs.splice(0)) off();
  };
  try {
    const { start } = (await import(pathToFileURL(file).href)) as { start: StartOwnerExtra };
    const stopModule = start({
      settingsDir: d.settingsDir,
      currentSystemBodies: function* () {
        const a = store.currentSystemAddress;
        if (a == null) return;
        yield* store.liveScansInSystem(a);
        yield* store.soldScansInSystem(a);
      },
      allBodies: function* () {
        yield* store.explorationScans.values();
        yield* store.soldExplorationScans.values();
      },
      onLine: (fn) => offs.push(onLiveJournalLine((line) => fn(line))),
      notify: (n, at) => {
        const added = d.notices.announceOwnerExtra(n, at);
        if (added) d.push();
        return added;
      },
    });
    if (stopModule) offs.push(stopModule);
  } catch (e) {
    console.error("[ownerExtra] not started:", e);
    stop();
  }
  return stop;
}
