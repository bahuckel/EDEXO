/**
 * The game's own HUD colour: its orange in another one, everything else moved with it (shared/gameHudColour.ts).
 *
 * Two ways at once:
 * - The game's GraphicsConfigurationOverride.xml, which it reads when it starts. Only the file's GUIColour block is ever
 *   touched; the rest stays as it is. The block the file had before EDEXO first wrote (the commander's own colour, or
 *   none) is kept in EDEXO's data folder with a copy of the whole file, and put back when the colour is taken off.
 * - EDEXO's DLL, when it is in the game (native/edexo-hud/src/guicolour.h): it follows game_colour.ini while the game
 *   runs, and tells in game_colour.seen, every ten seconds at least, whether it found the game's colour and which one is
 *   on the screen. Without it, or in a game where it finds none, the colour shows from the game's next start.
 *
 * EDHM active in a game folder (its 3DMigoto d3d11.dll and d3dx.ini, hudDllInstall.ts): nothing is written, and a block
 * of ours is taken out again; EDHM colours the HUD itself. Which of the two does is switched in edhmSwitch.ts.
 *
 * The screen readers undo the colour that is on the screen (effectiveHudMatrix): the one the DLL tells, else the file's,
 * or the one the running game started with (known by the newest journal's creation time).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";
import { errorText } from "./errorText.js";
import { readGameText, writeGameFile, type GameText } from "./gameTextFile.js";
import { filenameUtcMs } from "./journalWatcher.js";
import { edhmGameFolder, readEdhmThemeColour } from "./edhmColours.js";
import { edhmChoice, type HudColouredBy } from "./edhmSwitch.js";
import { dllSettingsFile, hudDllFolderStatus, hudDllGameFolders } from "./hudDllInstall.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { rgbToHex } from "../shared/appThemes.js";
import { overrideIsSound } from "../shared/gameTweaks.js";
import { colourSupport, guiColourBlock, matrixForColour, orangeDrawnWith, readGuiColourBlock, withGuiColour } from "../shared/gameHudColour.js";
import { isIdentityHudMatrix, parseHudColourMatrix, type HudColourMatrix, type HudColourSupport } from "../shared/hudColourMatrix.js";

interface State {
  /** The colour EDEXO set, or null (the game's orange or the commander's own). */
  hex: string | null;
  /** The GUIColour block EDEXO wrote last, as it stands in the file; null when none of ours is there. */
  written: string | null;
  /** While a new one is being written: the one before it. A run cut short there finds either of them in the file. */
  was?: string | null;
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
  /** The file has the colour set as an earlier EDEXO worked it out: to be set again. */
  old: boolean;
  /** EDHM's game folder when EDHM is active: the colour is left to it. */
  edhm: string | null;
  /** Who colours the HUD where EDHM is installed, active or set aside; null without EDHM. */
  by: HudColouredBy | null;
  /** Written after the game last started, and not on the screen: shows at its next start. */
  pending: boolean;
  /** EDEXO's DLL is in the running game and changes the colour there: a new one shows at once. */
  live: boolean;
  /** Whether EDEXO's screen readers can read the HUD in the colour set (hudColourMatrix.ts). */
  support: HudColourSupport;
}

const dataDir = () => path.dirname(resolveUserSettingsJsonPath());

export function overrideFile(displaySettingsFile: string): string {
  return path.join(path.dirname(displaySettingsFile), "GraphicsConfigurationOverride.xml");
}

function readState(): State {
  try {
    const s = JSON.parse(readFileSync(hudColourStateFile(), "utf8")) as Partial<State>;
    return { ...EMPTY, ...s };
  } catch {
    return { ...EMPTY };
  }
}

function writeState(s: State): void {
  writeFileAtomic(hudColourStateFile(), JSON.stringify(s, null, 2));
}

const readText = (f: string) => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return "";
  }
};

/** For a colour taken off: in the file it is the game's own again, or the commander's. */
const PLAIN: HudColourMatrix = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** The DLL writes its file again every ten seconds: an older one is from a game that has closed. */
const SEEN_MS = 30_000;

/**
 * The override file to be edited, read once: its text, and why it must not be written now (it is there and cannot be
 * read, or is damaged). Taken for an empty one, it would be replaced by a new one, and what the commander has in it would
 * be gone.
 */
export function readOverride(file: string): GameText & { problem: string | null } {
  const name = path.basename(file);
  try {
    const t = readGameText(file);
    const problem = `${name} is damaged (its <GraphicsConfig> is not closed), so nothing was changed. Repair it, or delete it for the game's own values.`;
    return { ...t, problem: overrideIsSound(t.text) ? null : problem };
  } catch (e) {
    const gone = (e as NodeJS.ErrnoException).code === "ENOENT";
    return { text: "", encoding: "utf8", problem: gone ? null : `${name} cannot be read right now, so nothing was changed.` };
  }
}

/** What the DLL in the running game tells of the colour; null without one. */
function readSeen(): { found: boolean; shown: HudColourMatrix | null } | null {
  const file = dllSettingsFile("game_colour.seen");
  if (!file) return null;
  try {
    if (Date.now() - statSync(file).mtimeMs > SEEN_MS) return null;
    const text = readFileSync(file, "utf8");
    const n = /^shown = (.*)$/m.exec(text)?.[1]?.trim().split(/\s+/).map(Number) ?? [];
    const shown = n.length === 9 && n.every(Number.isFinite) ? ([n.slice(0, 3), n.slice(3, 6), n.slice(6)] as unknown as HudColourMatrix) : null;
    return { found: /^found = 1\b/m.test(text) && !!shown, shown };
  } catch {
    return null;
  }
}

/** The DLL's file: the colour it draws, or (`on` false) the one a game running now should be back at. */
function tellDll(on: boolean, m: HudColourMatrix): void {
  const file = dllSettingsFile("game_colour.ini");
  if (!file || (!on && !existsSync(file))) return;
  const text = [
    "; edexo_hud.dll: the colour of the game's own HUD (EDEXO, Settings, Game). Followed while the game runs.",
    "; back: taken off, for a game that was running then.",
    `colour = ${on ? "1" : "back"}`,
    `matrix = ${m.flat().join(" ")}`,
    "",
  ].join("\r\n");
  if (readText(file) === text) return;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, text);
  } catch {
    /* the game's file has it: from the next start */
  }
}

/**
 * EDHM's game folder when EDHM is the active d3d11 mod there, of several the one EDHM-UI is set to; null otherwise, also
 * where EDHM is set aside in the folder the switch is about (edhmChoice) and still on in another one.
 */
export function edhmActiveFolder(folders: () => string[] = hudDllGameFolders, named: string | null = edhmGameFolder()): string | null {
  const dirs = folders();
  if (edhmChoice(() => dirs, named)?.by === "edexo") return null;
  const active = dirs.filter((d) => hudDllFolderStatus(d, null).way === "edhm");
  return active.find((d) => named && path.normalize(named) === path.normalize(d)) ?? active[0] ?? null;
}

/**
 * When the game last started: the newest journal's creation time (ms), or null without journals. The newest is found by
 * the time stamped in its name, so only that one file is stat'ed (the aim overlay asks each minute, and a folder holds
 * thousands of journals); names without the stamp (pre-2017) are all stat'ed, as before. Of a session's parts, which
 * share that stamp, the first counts: the later ones are made while the game goes on.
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
        if (stamp > newestStamp || (stamp === newestStamp && f < newest!)) {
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
  const { text: xml, encoding, problem } = readOverride(file);
  const cur = readGuiColourBlock(xml);
  return { file, s, xml, encoding, problem, cur, ours: !!cur && (cur === s.written || cur === s.was) };
}

export function gameHudColourStatus(displaySettingsFile: string, journalDir: string | null | undefined, edhm = edhmActiveFolder()): GameHudColourStatus {
  const { file, s, cur, ours } = current(displaySettingsFile);
  const m = cur ? parseHudColourMatrix(cur) : null;
  const hex = ours ? s.hex : null;
  const live = !edhm && !!readSeen()?.found;
  const now = hex ? matrixForColour(hex) : null;
  return {
    hex,
    file,
    own: !!cur && !ours && !!m && !isIdentityHudMatrix(m),
    old: !!now && String(now) !== String(m),
    edhm,
    by: edhmChoice()?.by ?? null,
    pending: !live && pendingOf(s, lastGameStart(journalDir)),
    live,
    support: hex ? colourSupport(hex) : "default",
  };
}

export interface GameHudColourResult extends GameHudColourStatus {
  ok: boolean;
  message: string;
}

/** `hex` in the running game only, through the DLL, while it is still being picked. */
export function previewGameHudColour(hex: string, edhm = edhmActiveFolder()): void {
  const m = matrixForColour(hex);
  if (m && !edhm) tellDll(true, m);
}

/** For a copy of the game's settings: what in them is EDEXO's (gameSettings.ts). */
export const hudColourBefore = (): unknown => readState();

/**
 * The override file of a copy was put back: what EDEXO knew then goes with it, and the colour set now in again. Throws when
 * that cannot be written.
 */
export function hudColourPutBack(displaySettingsFile: string, journalDir: string | null | undefined, then: unknown): void {
  const hex = readState().hex;
  writeState({ ...EMPTY, ...(then && typeof then === "object" ? (then as Partial<State>) : {}) });
  const r = setGameHudColour(displaySettingsFile, journalDir, hex);
  if (!r.ok && !r.edhm) throw new Error(r.message);
}

/** What {@link hudColourPutBack} changes beside the game's file. */
export const hudColourStateFile = (): string => path.join(dataDir(), "game-hud-colour.json");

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
  const { file, s, xml, encoding, problem, cur, ours } = current(displaySettingsFile);
  if (problem) {
    // One being picked is in the running game already (previewGameHudColour): back to the one that is set.
    if (/^colour = 1/m.test(readText(dllSettingsFile("game_colour.ini") ?? ""))) {
      const kept = cur ?? s.written;
      tellDll(!!s.hex && !edhm, (kept && parseHudColourMatrix(kept)) || PLAIN);
    }
    return { ok: false, message: problem, ...gameHudColourStatus(displaySettingsFile, journalDir, edhm) };
  }
  const started = lastGameStart(journalDir);
  // What the game shows now: kept while a write still waits for its next start.
  const loaded = pendingOf(s, started) ? s.before : cur;
  const done = (ok: boolean, message: string): GameHudColourResult => {
    // The DLL gets what is in the file now.
    const f = current(displaySettingsFile);
    tellDll(f.ours && !edhm, (f.cur && parseHudColourMatrix(f.cur)) || PLAIN);
    return { ok, message, ...gameHudColourStatus(displaySettingsFile, journalDir, edhm) };
  };
  /** When a change shows. */
  const shows = readSeen()?.found && !edhm ? "" : " It shows from the game's next start.";

  const restore = () => {
    if (ours) {
      writeGameFile(file, withGuiColour(xml, s.originalSet ? s.original : null), encoding);
      writeState({ ...EMPTY, writtenAt: now, before: loaded });
    } else if (s.written) {
      // The commander changed it since: theirs now, left alone. A write still waiting for the game's next start keeps
      // its time and what the game loaded, so the screen readers go on undoing what is on screen (effectiveHudMatrix).
      writeState({ ...EMPTY, writtenAt: s.writtenAt, before: s.before });
    }
  };

  const failed = (e: unknown) => done(false, `${errorText(e)} Nothing was changed.`);

  if (edhm || hex == null) {
    try {
      restore();
    } catch (e) {
      return failed(e);
    }
  }
  if (edhm) {
    return done(hex == null, hex == null ? "Back to the game's own colours." : `EDHM is active (${edhm}): it colours the HUD, so EDEXO leaves the game's colour alone.`);
  }
  if (hex == null) {
    return done(true, ours ? `Back to the game's own colours (or the one the file had before).${shows}` : "Nothing of EDEXO's to take out.");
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
  const then: State = {
    hex: hex.toLowerCase(),
    written: readGuiColourBlock(next),
    writtenAt: next !== xml ? now : s.writtenAt,
    original,
    originalSet: true,
    before: loaded,
  };
  if (next !== xml) {
    // Known before it is in the file: a run cut short between the two would take its own block for the commander's.
    writeState({ ...then, was: s.written });
    try {
      writeGameFile(file, next, encoding);
    } catch (e) {
      writeState(s);
      return failed(e);
    }
  }
  writeState(then);
  return done(true, next !== xml ? `Set.${shows}` : "Already set.");
}

/**
 * The matrix the game's HUD is drawn with right now, for the screen readers: the one the DLL tells; without it the
 * file's, except while a write of ours waits for the game's next start (then the one it started with). `managed`: EDEXO
 * knows it, so the readers undo it whatever the launcher's "HUD colours" choice says.
 */
export function effectiveHudMatrix(
  displaySettingsFile: string,
  journalDir: string | null | undefined,
  fileMatrix: HudColourMatrix | null,
): { matrix: HudColourMatrix | null; managed: boolean } {
  const seen = readSeen();
  if (seen?.found && seen.shown) return { matrix: isIdentityHudMatrix(seen.shown) ? null : seen.shown, managed: true };
  const s = readState();
  if (s.writtenAt == null) return { matrix: fileMatrix, managed: false };
  if (pendingOf(s, lastGameStart(journalDir))) return { matrix: s.before ? parseHudColourMatrix(s.before) : null, managed: true };
  return { matrix: fileMatrix, managed: current(displaySettingsFile).ours };
}

/** Every page that follows the game's colour asks every few seconds; the files are read for the first of them. */
const FOLLOW_MS = 2_000;
let followed: { at: number; hex: string | null } | null = null;

/**
 * The colour of the game's HUD ("#rrggbb"), for EDEXO's own colours set to "Same as the game"; null for its orange. EDHM's
 * theme with EDHM active, else the orange as the game's settings (or EDEXO's DLL) have it drawn. A game that is not
 * running shows at its next start what is in the file, so that counts. A file that cannot be read just now (one being
 * written) leaves the last answer.
 */
export function gameColourNow(
  displaySettingsFile: string,
  journalDir: string | null | undefined,
  running: boolean | null,
  now = Date.now(),
  edhm: () => string | null = edhmActiveFolder,
): string | null {
  if (followed && now >= followed.at && now - followed.at < FOLLOW_MS) return followed.hex;
  let hex = followed?.hex ?? null;
  try {
    const folder = edhm();
    const theme = folder ? readEdhmThemeColour(folder) : null;
    if (theme) hex = rgbToHex(theme.join(","));
    else {
      const { cur, problem } = current(displaySettingsFile);
      const inFile = cur ? parseHudColourMatrix(cur) : null;
      if (!problem) hex = orangeDrawnWith(running === false ? inFile : effectiveHudMatrix(displaySettingsFile, journalDir, inFile).matrix);
    }
  } catch {
    /* the last answer */
  }
  followed = { at: now, hex };
  return hex;
}

/** A colour was set just now: the next one to ask reads the files. */
export const forgetGameColour = (): void => void (followed = null);
