/**
 * The game's own HUD colour, written into Elite's GraphicsConfigurationOverride.xml (owner 2026-12-20: "Only replacing
 * orange with red/blue/yellow/custom HEX color from a palette"; earlier the same day: an option so that changing our
 * HUD colour changes the game's, and "when EDHM is installed ours get less priority").
 *
 * - Only the file's GUIColour block is ever touched; the rest of the file stays as it is.
 * - The block the file had before EDEXO first wrote (the commander's own colour, or none) is kept in EDEXO's data folder
 *   with a copy of the whole file, and put back when the colour is set back to the game's orange.
 * - EDHM active in a game folder (its 3DMigoto d3d11.dll and d3dx.ini, hudDllInstall.ts): nothing is written, and a
 *   block of ours is taken out again; EDHM colours the HUD itself.
 * - The game reads the file when it starts: until its next start the HUD still shows the colour it started with, so the
 *   screen readers keep undoing that one (effectiveHudMatrix), told by the newest journal's creation time.
 */
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";
import { filenameUtcMs } from "./journalWatcher.js";
import { hudDllFolderStatus, hudDllGameFolders } from "./hudDllInstall.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { colourSupport, guiColourBlock, matrixForColour, readGuiColourBlock, withGuiColour } from "../shared/gameHudColour.js";
import { isIdentityHudMatrix, parseHudColourMatrix, type HudColourMatrix, type HudColourSupport } from "../shared/hudColourMatrix.js";

interface State {
  /** The colour EDEXO set, or null (the game's orange or the commander's own). */
  hex: string | null;
  /** The GUIColour block EDEXO wrote last, as it stands in the file; null when none of ours is there. */
  written: string | null;
  writtenAt: number | null;
  /** The block the file had before EDEXO's first write (null: none); put back on Off. */
  original: string | null;
  originalSet: boolean;
  /** The block the game loaded at its last start (null: none), while a write waits for the next start. */
  before: string | null;
}

const EMPTY: State = { hex: null, written: null, writtenAt: null, original: null, originalSet: false, before: null };

export interface GameHudColourStatus {
  hex: string | null;
  /** The game's settings file this writes. */
  file: string;
  /** A GUIColour block of the commander's own (not EDEXO's) is in the file: it is kept and put back on Off. */
  own: boolean;
  /** EDHM's game folder when EDHM is active: the colour is left to it. */
  edhm: string | null;
  /** Written after the game last started: shows at its next start. */
  pending: boolean;
  /** Whether EDEXO's screen readers can read the HUD in the colour set (hudColourMatrix.ts). */
  support: HudColourSupport;
}

const dataDir = () => path.dirname(resolveUserSettingsJsonPath());
const stateFile = () => path.join(dataDir(), "game-hud-colour.json");

export function overrideFile(displaySettingsFile: string): string {
  return path.join(path.dirname(displaySettingsFile), "GraphicsConfigurationOverride.xml");
}

function readState(): State {
  try {
    const s = JSON.parse(readFileSync(stateFile(), "utf8")) as Partial<State>;
    return { ...EMPTY, ...s };
  } catch {
    return { ...EMPTY };
  }
}

function writeState(s: State): void {
  writeFileAtomic(stateFile(), JSON.stringify(s, null, 2));
}

const readText = (f: string) => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return "";
  }
};

/** EDHM's game folder when EDHM is the active d3d11 mod there; null otherwise. */
export function edhmActiveFolder(folders: () => string[] = hudDllGameFolders): string | null {
  for (const d of folders()) if (hudDllFolderStatus(d, null).way === "edhm") return d;
  return null;
}

/**
 * When the game last started: the newest journal's creation time (ms), or null without journals. The newest is found by
 * the time stamped in its name, so only that one file is stat'ed (the aim overlay asks each minute, and a folder holds
 * thousands of journals); names without the stamp (pre-2017) are all stat'ed, as before.
 */
export function lastGameStart(journalDir: string | null | undefined): number | null {
  if (!journalDir) return null;
  try {
    const logs = readdirSync(journalDir).filter((f) => /^Journal\..*\.log$/i.test(f));
    const born = (f: string) => {
      const st = statSync(path.join(journalDir, f));
      return st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;
    };
    let newest: string | null = null;
    let newestStamp = 0;
    let best: number | null = null;
    for (const f of logs) {
      const stamp = filenameUtcMs(f);
      if (stamp > 0) {
        if (stamp > newestStamp || (stamp === newestStamp && f > newest!)) {
          newest = f;
          newestStamp = stamp;
        }
      } else {
        const t = born(f);
        if (best == null || t > best) best = t;
      }
    }
    if (newest) {
      const t = born(newest);
      if (best == null || t > best) best = t;
    }
    return best;
  } catch {
    return null;
  }
}

const pendingOf = (s: State, started: number | null) => s.writtenAt != null && started != null && started < s.writtenAt;

/** What every call starts from: the settings file and its GUIColour block, EDEXO's state, and whether the block is ours. */
function current(displaySettingsFile: string) {
  const file = overrideFile(displaySettingsFile);
  const s = readState();
  const xml = readText(file);
  const cur = readGuiColourBlock(xml);
  return { file, s, xml, cur, ours: !!cur && cur === s.written };
}

export function gameHudColourStatus(displaySettingsFile: string, journalDir: string | null | undefined, edhm = edhmActiveFolder()): GameHudColourStatus {
  const { file, s, cur, ours } = current(displaySettingsFile);
  const m = cur ? parseHudColourMatrix(cur) : null;
  const hex = ours ? s.hex : null;
  return {
    hex,
    file,
    own: !!cur && !ours && !!m && !isIdentityHudMatrix(m),
    edhm,
    pending: pendingOf(s, lastGameStart(journalDir)),
    support: hex ? colourSupport(hex) : "default",
  };
}

export interface GameHudColourResult extends GameHudColourStatus {
  ok: boolean;
  message: string;
}

/**
 * Sets the game's HUD colour to `hex`, or (null) back to what the file had before EDEXO. With EDHM active nothing is
 * written and a block of ours is taken out.
 */
export function setGameHudColour(
  displaySettingsFile: string,
  journalDir: string | null | undefined,
  hex: string | null,
  now = Date.now(),
  edhm = edhmActiveFolder(),
): GameHudColourResult {
  const { file, s, xml, cur, ours } = current(displaySettingsFile);
  const started = lastGameStart(journalDir);
  // What the game shows now: kept while a write still waits for its next start.
  const loaded = pendingOf(s, started) ? s.before : cur;
  const done = (ok: boolean, message: string): GameHudColourResult => ({ ok, message, ...gameHudColourStatus(displaySettingsFile, journalDir, edhm) });

  const restore = () => {
    if (ours) {
      writeFileAtomic(file, withGuiColour(xml, s.originalSet ? s.original : null));
      writeState({ ...EMPTY, writtenAt: now, before: loaded });
    } else if (s.written) {
      // The commander changed it since: theirs now, left alone. A write still waiting for the game's next start keeps
      // its time and what the game loaded, so the screen readers go on undoing what is on screen (effectiveHudMatrix).
      writeState({ ...EMPTY, writtenAt: s.writtenAt, before: s.before });
    }
  };

  if (edhm) {
    restore();
    return done(hex == null, hex == null ? "Back to the game's own colours." : `EDHM is active (${edhm}): it colours the HUD, so EDEXO leaves the game's colour alone.`);
  }
  if (hex == null) {
    restore();
    return done(true, ours ? "Back to the game's own colours (or the one the file had before): shows at the next game start." : "Nothing of EDEXO's to take out.");
  }
  const m = matrixForColour(hex);
  if (!m) return done(false, "Not a #RRGGBB colour.");
  const next = withGuiColour(xml, guiColourBlock(m));
  const original = ours ? s.original : cur;
  if (!ours && !s.originalSet && existsSync(file)) {
    try {
      copyFileSync(file, path.join(dataDir(), "GraphicsConfigurationOverride.before-edexo.xml"));
    } catch {
      /* the block itself is kept in the state file anyway */
    }
  }
  if (next !== xml) writeFileAtomic(file, next);
  writeState({
    hex: hex.toLowerCase(),
    written: readGuiColourBlock(next),
    writtenAt: next !== xml ? now : s.writtenAt,
    original,
    originalSet: true,
    before: loaded,
  });
  return done(true, next !== xml ? "Written: the game shows it from its next start." : "Already set.");
}

/**
 * The matrix the game's HUD is drawn with right now, for the screen readers: the file's, except while a write of ours
 * waits for the game's next start (then the one it started with). `managed`: EDEXO set it, so the readers undo it
 * whatever the launcher's "HUD colours" choice says.
 */
export function effectiveHudMatrix(
  displaySettingsFile: string,
  journalDir: string | null | undefined,
  fileMatrix: HudColourMatrix | null,
): { matrix: HudColourMatrix | null; managed: boolean } {
  const s = readState();
  if (s.writtenAt == null) return { matrix: fileMatrix, managed: false };
  if (pendingOf(s, lastGameStart(journalDir))) return { matrix: s.before ? parseHudColourMatrix(s.before) : null, managed: true };
  return { matrix: fileMatrix, managed: current(displaySettingsFile).ours };
}
