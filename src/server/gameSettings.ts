/**
 * The game's graphics beyond its own menu (shared/gameTweaks.ts): the commander's choices kept, and put into the game's
 * settings files; with the dated copies of those files (gameSettingsCopies.ts).
 *
 * - Off until switched on, and only these values: one the commander wrote into the override file himself stays, and is
 *   named. Off takes ours out again; the draw distance goes back to what the game had there.
 * - The override file is written at once, game running or not: the game reads it at its start and never writes it.
 * - What is about to be written is kept first, with what was there before: a run cut short between the two still tells its
 *   own values from the commander's.
 * - The Custom preset and Settings.xml are the game's own files and are written only while the game is closed. The game
 *   sets the draw distance and the screenshots' size back itself (the graphics menu applied, a new version's file), so
 *   they are looked at whenever EDEXO starts and whenever the game has closed.
 * - Before the first change there the files are copied; after that whenever the game has closed and they are others.
 * - A copy is put back whole or not at all, and only once how the files are now is in a copy of its own.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";
import { eliteIsRunning } from "./backupService.js";
import { errorText } from "./errorText.js";
import { hudColourBefore, hudColourPutBack, hudColourStateFile, lastGameStart, overrideFile, readOverride } from "./gameHudColour.js";
import { copyGameSettings, gameSettingsCopies, readGameSettingsCopy, type CopiedFolder, type Files, type SettingsCopyDTO } from "./gameSettingsCopies.js";
import { readGameText, writeGameFile, type GameText } from "./gameTextFile.js";
import { hudDllGameFolders } from "./hudDllInstall.js";
import {
  lodText,
  newestCustom,
  NO_TWEAKS,
  overrideValues,
  readLod,
  readOverrideValue,
  readShotScale,
  readTweaks,
  withLod,
  withOverrideValue,
  withShotScale,
  type GameTweaks,
  type ValuePath,
} from "../shared/gameTweaks.js";

/** After the game has closed: how often to ask whether its process is gone too, and how long. */
const GONE_MS = 3_000;
const GONE_TRIES = 40;

/** The values in the files the game writes itself: the draw distance, and the size of a high-resolution screenshot. */
const CLOSED = ["lod", "shot"] as const;
type Closed = (typeof CLOSED)[number];
/** Of each: what EDEXO put in, and what stood there; while another is being written (`Was`) the one before it. */
type ClosedValues = Record<Closed | `${Closed}Before`, string | null> & Partial<Record<`${Closed}Was`, string | null>>;

/** What EDEXO wrote into the files. */
interface Ours extends ClosedValues {
  /** The override's values, by their place. */
  written: Record<string, string>;
  /** While others are being written: the ones before them. */
  was?: Record<string, string>;
  writtenAt: number | null;
}
interface State extends Ours {
  tweaks: GameTweaks;
}
const NOTHING: Ours = { written: {}, writtenAt: null, lod: null, lodBefore: null, shot: null, shotBefore: null };
/** off: the game's own; in: in the file; waiting: for the game to close; missing: the file has no such value. */
export type ClosedState = "off" | "in" | "waiting" | "missing";

export interface GameSettingsStatus {
  tweaks: GameTweaks;
  /** The game's settings folder is there. */
  found: boolean;
  /** null: could not be told. */
  running: boolean | null;
  /** The preset chosen in the game's graphics menu. The draw distance is read with "Custom" only. */
  preset: string | null;
  /** The draw distance; missing without the preset's file. */
  draw: ClosedState;
  /** Why it could not be written the last time. */
  drawProblem: string | null;
  /** The size of a high-resolution screenshot. */
  shots: ClosedState;
  shotsProblem: string | null;
  /** What the game reads at its start was changed after the running one had started: it shows from the next. */
  nextStart: boolean;
  /** Values of the commander's own in the override file, where ours would go: left as they are. */
  kept: ValuePath[];
  copies: SettingsCopyDTO[];
}
export interface GameSettingsResult extends GameSettingsStatus {
  ok: boolean;
  message: string;
}

export interface GameSettings {
  /** Looks at once, then whenever the game has closed. */
  start(onGameRunning: (cb: (running: boolean) => void) => () => void): void;
  stop(): void;
  status(): Promise<GameSettingsStatus>;
  set(change: unknown): Promise<GameSettingsResult>;
  copyNow(): Promise<GameSettingsResult>;
  putBack(id: string, folder: CopiedFolder): Promise<GameSettingsResult>;
  /** Where the copies are. */
  copiesDir: string;
}

const readText = (f: string): string => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return "";
  }
};

/** The game's own GraphicsConfiguration.xml, where a game folder is found. */
function gameGraphics(): string | null {
  for (const d of hudDllGameFolders()) {
    const text = readText(path.join(d, "GraphicsConfiguration.xml"));
    if (text) return text;
  }
  return null;
}

export function createGameSettings(o: {
  /** The game's DisplaySettings.xml (eliteDisplayMode.ts): its folder's parent holds all the settings. */
  displaySettingsFile: () => string;
  journalDir: () => string | null;
  dataDir: string;
  isGameRunning?: () => Promise<boolean | null>;
  gameGraphics?: () => string | null;
  now?: () => Date;
  log?: (line: string) => void;
}): GameSettings {
  const isGameRunning = o.isGameRunning ?? eliteIsRunning;
  const ownGraphics = o.gameGraphics ?? gameGraphics;
  const now = o.now ?? (() => new Date());
  const log = o.log ?? ((line) => console.info(line));
  const stateFile = path.join(o.dataDir, "game-settings.json");
  const copiesDir = path.join(o.dataDir, "game-settings");
  const graphicsDir = () => path.dirname(o.displaySettingsFile());
  const optionsDir = () => path.dirname(graphicsDir());

  const readState = (): State => {
    try {
      const s = JSON.parse(readFileSync(stateFile, "utf8")) as Partial<State>;
      return { ...NOTHING, ...s, tweaks: readTweaks(s.tweaks) };
    } catch {
      return { ...NOTHING, tweaks: NO_TWEAKS };
    }
  };
  const writeState = (s: State) => writeFileAtomic(stateFile, JSON.stringify(s, null, 2));

  const copy = (whole = false): string | null => {
    const { tweaks: _tweaks, ...ours } = readState();
    return copyGameSettings(optionsDir(), copiesDir, now(), { settings: ours, hudColour: hudColourBefore() }, whole);
  };

  /** Whether a value in the override file is one EDEXO put there. */
  const isOurs = (s: Ours, p: ValuePath, there: string | null) => there != null && (there === s.written[p] || there === s.was?.[p]);
  /** The values the choices ask for that are the commander's own by now. */
  const keptOf = (s: State, xml: string): ValuePath[] =>
    [...overrideValues(s.tweaks)].flatMap(([p]) => (s.written[p] === undefined && readOverrideValue(xml, p) != null ? [p] : []));

  /** The override file as these choices ask for it, and the choices kept. Throws why nothing was changed. */
  const applyOverride = (tweaks = readState().tweaks): void => {
    const before = readState();
    const s = { ...before, tweaks };
    const some = overrideValues(tweaks).size > 0;
    const old = Object.keys({ ...s.was, ...s.written }) as ValuePath[];
    if (!some && !old.length) return writeState(s);
    const file = overrideFile(o.displaySettingsFile());
    const { text: xml, encoding, problem } = readOverride(file);
    if (problem) throw new Error(problem);
    const want = overrideValues(s.tweaks, some ? ownGraphics() : null);
    let next = xml;
    const written: Record<string, string> = {};
    for (const p of old) if (!want.has(p) && isOurs(s, p, readOverrideValue(next, p))) next = withOverrideValue(next, p, null);
    for (const [p, v] of want) {
      const there = readOverrideValue(next, p);
      if (there != null && !isOurs(s, p, there)) continue; // the commander's own
      next = withOverrideValue(next, p, v);
      written[p] = v;
    }
    const then: State = { ...s, written, was: undefined, writtenAt: next !== xml ? now().getTime() : s.writtenAt };
    if (next !== xml) {
      writeState({ ...then, was: s.written });
      try {
        writeGameFile(file, next, encoding);
      } catch (e) {
        writeState(before);
        throw new Error(`${errorText(e)} Nothing was changed.`);
      }
    }
    writeState(then);
  };

  /** Values an earlier EDEXO put in that this one has others for: changed at the start. */
  const renewOverride = (): void => {
    const { tweaks, written } = readState();
    if ([...overrideValues(tweaks)].some(([p, v]) => written[p] !== undefined && written[p] !== v)) applyOverride();
  };

  /** Where each is, how it is read and written, what the choices ask for, and the game's own when nothing else is known. */
  const PLACES: Record<Closed, { what: string; name: () => string | null; read: (text: string) => string | null; put: (text: string, v: string) => string; want: (t: GameTweaks) => string | null; own: string }> = {
    lod: {
      what: "draw distance",
      name() {
        try {
          return newestCustom(readdirSync(graphicsDir()));
        } catch {
          return null;
        }
      },
      read: readLod,
      put: withLod,
      want: (t) => (t.drawDistance ? lodText(t.drawDistance) : null),
      own: lodText(1),
    },
    shot: {
      what: "high-resolution screenshots' scale",
      name: () => "Settings.xml",
      read: readShotScale,
      put: withShotScale,
      want: (t) => (t.shotScale ? String(t.shotScale) : null),
      own: "4",
    },
  };
  /** The file one is in, and what it says; null without either. */
  const placed = (k: Closed): (GameText & { file: string; value: string }) | null => {
    const name = PLACES[k].name();
    if (!name) return null;
    const file = path.join(graphicsDir(), name);
    try {
      const t = readGameText(file);
      const value = PLACES[k].read(t.text);
      return value == null ? null : { ...t, file, value };
    } catch {
      return null;
    }
  };
  const equal = (a: string | null, b: string | null) => a != null && b != null && Number(a) === Number(b);

  const closedState = (s: State, k: Closed): ClosedState => {
    const c = placed(k);
    const want = PLACES[k].want(s.tweaks);
    if (c && (want ? !equal(c.value, want) : equal(c.value, s[k]))) return "waiting";
    return !want ? "off" : c ? "in" : "missing";
  };

  const problems: Record<Closed, string | null> = { lod: null, shot: null };
  /** One value in the game's own file; the game must be closed. */
  const applyOne = (k: Closed): void => {
    problems[k] = null;
    const s = readState();
    const c = placed(k);
    if (!c) return;
    const { what, put, own } = PLACES[k];
    const want = PLACES[k].want(s.tweaks);
    const before = s[`${k}Before`];
    const ours = equal(c.value, s[k]) || equal(c.value, s[`${k}Was`] ?? null);
    const then: State = { ...s, [k]: want, [`${k}Before`]: want ? (ours ? before : c.value) : null, [`${k}Was`]: undefined };
    if (want ? equal(c.value, want) : !ours) {
      if (!want && s[k]) writeState(then); // set back since, by the game or by hand
      return;
    }
    if (want) writeState({ ...then, [`${k}Was`]: s[k] });
    try {
      writeGameFile(c.file, put(c.text, want ?? before ?? own), c.encoding);
    } catch (e) {
      if (want) writeState(s);
      throw new Error((problems[k] = errorText(e)));
    }
    writeState(then);
    log(`[game settings] ${what} ${want ?? "back to the game's"} in ${path.basename(c.file)}`);
  };
  /** All of them, whatever becomes of one. */
  const applyClosed = (): void => {
    let failed: unknown = null;
    for (const k of CLOSED)
      try {
        applyOne(k);
      } catch (e) {
        failed ??= e;
      }
    if (failed) throw failed;
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  let offGame: (() => void) | null = null;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  /** Once the game is closed: a copy when something changed, and what goes into the game's own files. Asked again while it still closes. */
  const look = async (tries: number): Promise<void> => {
    clear();
    try {
      const running = await isGameRunning();
      if (running === false) {
        try {
          copy();
        } catch (e) {
          log(`[game settings] no copy made: ${errorText(e)}`);
        }
        applyClosed();
      } else if (tries > 0) {
        timer = setTimeout(() => void look(tries - 1), GONE_MS);
        timer.unref?.();
      }
    } catch (e) {
      log(`[game settings] ${errorText(e)}`);
    }
  };

  const status = async (): Promise<GameSettingsStatus> => {
    const running = await isGameRunning().catch(() => null);
    const s = readState();
    const xml = readText(overrideFile(o.displaySettingsFile()));
    const started = running === false ? null : lastGameStart(o.journalDir());
    return {
      tweaks: s.tweaks,
      found: existsSync(graphicsDir()),
      running,
      preset: /<PresetName>([^<]*)<\/PresetName>/i.exec(readText(path.join(graphicsDir(), "Settings.xml")))?.[1]?.trim() || null,
      draw: closedState(s, "lod"),
      drawProblem: problems.lod,
      shots: closedState(s, "shot"),
      shotsProblem: problems.shot,
      nextStart: s.writtenAt != null && started != null && started < s.writtenAt,
      kept: keptOf(s, xml),
      copies: gameSettingsCopies(optionsDir(), copiesDir),
    };
  };
  const putFiles = (folder: CopiedFolder, files: Files) => {
    mkdirSync(path.join(optionsDir(), folder), { recursive: true });
    for (const [name, body] of files) writeGameFile(path.join(optionsDir(), folder, name), body);
  };
  /** What else changes with the graphics put back: the files EDEXO's values go into again, and what it knows of them. */
  const graphicsToo = () => {
    return [overrideFile(o.displaySettingsFile()), ...CLOSED.flatMap((k) => placed(k)?.file ?? []), stateFile, hudColourStateFile()];
  };
  /** These files as they are now; the answer puts them back so, false when one could not be. */
  const remember = (files: string[]): (() => boolean) => {
    const were = [...new Set(files)].map((f) => ({ f, body: existsSync(f) ? readFileSync(f) : null }));
    return () => {
      let whole = true;
      for (const { f, body } of were)
        try {
          if (!body) rmSync(f, { force: true });
          else if (!existsSync(f) || !readFileSync(f).equals(body)) writeFileAtomic(f, body);
        } catch {
          whole = false;
        }
      return whole;
    };
  };
  /**
   * The graphics of a copy are in: with a file that was put back goes what EDEXO knew of its values then; the others are as
   * they were, and so is what is known of them. What is chosen now goes in again.
   */
  const graphicsBack = (back: { files: Files; edexo: unknown }) => {
    const then = (back.edexo ?? {}) as { settings?: Partial<Ours>; hudColour?: unknown };
    const ours: Ours = { ...NOTHING, ...then.settings };
    const { written, was, writtenAt } = ours;
    const backToo = CLOSED.filter((k) => back.files.has(path.basename(placed(k)?.file ?? "")));
    const override = back.files.has(path.basename(overrideFile(o.displaySettingsFile())));
    writeState({
      ...readState(),
      ...(override ? { written, was, writtenAt } : {}),
      ...Object.assign({}, ...backToo.map((k) => ({ [k]: ours[k], [`${k}Before`]: ours[`${k}Before`], [`${k}Was`]: ours[`${k}Was`] }))),
    });
    if (override) hudColourPutBack(o.displaySettingsFile(), o.journalDir(), then.hudColour);
    applyOverride();
    applyClosed();
  };
  const result = async (ok: boolean, message: string): Promise<GameSettingsResult> => ({ ok, message, ...(await status()) });
  const NO_FOLDER = "The game's settings folder was not found: start the game once on this PC.";

  return {
    copiesDir,
    start(onGameRunning) {
      offGame = onGameRunning((running) => (running ? clear() : void look(GONE_TRIES)));
      try {
        renewOverride();
      } catch {
        /* the values of before stay in; at the next start */
      }
      void look(3);
    },
    stop() {
      offGame?.();
      offGame = null;
      clear();
    },
    status,
    async set(change) {
      const s = readState();
      const tweaks = readTweaks(change, s.tweaks);
      if (!existsSync(graphicsDir())) return result(false, NO_FOLDER);
      try {
        if (CLOSED.every((k) => !s[k]) && !Object.keys(s.written).length) copy(); // nothing of ours in them yet
        applyOverride(tweaks);
        if ((await isGameRunning().catch(() => null)) === false) applyClosed();
      } catch (e) {
        return result(false, errorText(e));
      }
      return result(true, "");
    },
    async copyNow() {
      if (!existsSync(graphicsDir())) return result(false, NO_FOLDER);
      try {
        return await result(true, copy(true) ? "Copied." : "The newest copy is the same already.");
      } catch (e) {
        return result(false, `No copy was made: ${errorText(e)}.`);
      }
    },
    async putBack(id, folder) {
      const running = await isGameRunning().catch(() => null);
      if (running !== false)
        return result(false, running ? "Close the game first: it writes these files itself." : "EDEXO cannot tell whether the game is closed; nothing was changed.");
      let back: ReturnType<typeof readGameSettingsCopy>;
      try {
        back = readGameSettingsCopy(copiesDir, id, folder); // before the next copy, which may be one too many for it
        if (back) copy(true);
      } catch (e) {
        return result(false, `Not put back: ${errorText(e)}, so there would be no copy of how it is now.`);
      }
      if (!back) return result(false, "That copy is not there any more.");
      const undo = remember([...[...back.files.keys()].map((n) => path.join(optionsDir(), folder, n)), ...(folder === "Graphics" ? graphicsToo() : [])]);
      try {
        putFiles(folder, back.files);
        if (folder === "Graphics") graphicsBack(back);
      } catch (e) {
        const whole = undo();
        return result(false, `Not put back. ${errorText(e)}${whole ? "" : " Some files are the copy's by now; how they were is in the newest copy."}`);
      }
      const n = back.files.size;
      return result(true, `Put back: ${n} file${n === 1 ? "" : "s"}. As it was before is in a copy too.`);
    },
  };
}
