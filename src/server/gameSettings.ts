/**
 * The game's graphics beyond its own menu (shared/gameTweaks.ts): the commander's choices kept, and put into the game's
 * settings files; with the dated copies of those files (gameSettingsCopies.ts).
 *
 * - Off until switched on, and only these values: one the commander wrote into the override file himself stays, and is
 *   named. Off takes ours out again; the draw distance goes back to what the game had there.
 * - The override file is written at once, game running or not: the game reads it at its start and never writes it.
 * - The Custom preset is the game's own file and is written only while the game is closed. The game sets the draw distance
 *   back itself (the graphics menu applied, a new version's file), so it is looked at whenever EDEXO starts and whenever
 *   the game has closed.
 * - Before the first change there the files are copied; after that whenever the game has closed and they are others.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";
import { eliteIsRunning } from "./backupService.js";
import { hudColourBefore, hudColourPutBack, lastGameStart, overrideFile, overrideProblem } from "./gameHudColour.js";
import {
  copyGameSettings,
  gameSettingsCopies,
  putBackGameSettings,
  type CopiedFolder,
  type SettingsCopyDTO,
} from "./gameSettingsCopies.js";
import { hudDllGameFolders } from "./hudDllInstall.js";
import {
  lodText,
  newestCustom,
  NO_TWEAKS,
  overrideValues,
  readLod,
  readOverrideValue,
  readTweaks,
  withLod,
  withOverrideValue,
  type GameTweaks,
  type ValuePath,
} from "../shared/gameTweaks.js";

/** After the game has closed: how often to ask whether its process is gone too, and how long. */
const GONE_MS = 3_000;
const GONE_TRIES = 40;

/** What EDEXO wrote into the files. */
interface Ours {
  /** The override's values, by their place. */
  written: Record<string, string>;
  writtenAt: number | null;
  /** The draw distance EDEXO put in, and what stood there. */
  lod: string | null;
  lodBefore: string | null;
}
interface State extends Ours {
  tweaks: GameTweaks;
}
const NOTHING: Ours = { written: {}, writtenAt: null, lod: null, lodBefore: null };

export interface GameSettingsStatus {
  tweaks: GameTweaks;
  /** The game's settings folder is there. */
  found: boolean;
  /** null: could not be told. */
  running: boolean | null;
  /** The preset chosen in the game's graphics menu. The draw distance is read with "Custom" only. */
  preset: string | null;
  /** The draw distance: in the file, waiting for the game to close, or not possible (the preset's file is not there). */
  draw: "off" | "in" | "waiting" | "missing";
  /** The sky and the planets were changed after the running game had started: they show from its next start. */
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

  const copy = (): string | null => {
    const { tweaks: _tweaks, ...ours } = readState();
    return copyGameSettings(optionsDir(), copiesDir, now(), { settings: ours, hudColour: hudColourBefore() });
  };
  const copyFirst = () => {
    try {
      copy();
    } catch (e) {
      log(`[game settings] no copy made: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** The values the choices ask for that are the commander's own by now. */
  const keptOf = (s: State, xml: string): ValuePath[] =>
    [...overrideValues(s.tweaks)].flatMap(([p]) => (s.written[p] === undefined && readOverrideValue(xml, p) != null ? [p] : []));

  /** The override file as these choices ask for it, and the choices kept; or why nothing was changed. */
  const applyOverride = (tweaks = readState().tweaks): string | null => {
    const s = { ...readState(), tweaks };
    const some = tweaks.sky !== "off" || tweaks.planets !== "off";
    if (!some && !Object.keys(s.written).length) {
      writeState(s);
      return null;
    }
    const file = overrideFile(o.displaySettingsFile());
    const problem = overrideProblem(file);
    if (problem) return problem;
    const xml = readText(file);
    const want = overrideValues(s.tweaks, some ? ownGraphics() : null);
    let next = xml;
    const written: Record<string, string> = {};
    for (const [p, v] of Object.entries(s.written) as [ValuePath, string][])
      if (!want.has(p) && readOverrideValue(next, p) === v) next = withOverrideValue(next, p, null);
    for (const [p, v] of want) {
      const there = readOverrideValue(next, p);
      if (there != null && there !== s.written[p]) continue; // his own
      next = withOverrideValue(next, p, v);
      written[p] = v;
    }
    if (next !== xml) writeFileAtomic(file, next);
    writeState({ ...s, written, writtenAt: next !== xml ? now().getTime() : s.writtenAt });
    return null;
  };

  const custom = (): { file: string; text: string; value: string } | null => {
    let names: string[] = [];
    try {
      names = readdirSync(graphicsDir());
    } catch {
      return null;
    }
    const name = newestCustom(names);
    if (!name) return null;
    const file = path.join(graphicsDir(), name);
    const text = readText(file);
    const value = readLod(text);
    return value == null ? null : { file, text, value };
  };
  const equal = (a: string | null, b: string | null) => a != null && b != null && Number(a) === Number(b);

  /** Whether the preset's file is not as the choice asks for it. */
  const drawWaits = (s: State): boolean => {
    const c = custom();
    if (!c) return false;
    return s.tweaks.drawDistance ? !equal(c.value, lodText(s.tweaks.drawDistance)) : equal(c.value, s.lod);
  };

  /** The Custom preset; the game must be closed. */
  const applyDraw = (): void => {
    const s = readState();
    const c = custom();
    if (!c) return;
    const want = s.tweaks.drawDistance ? lodText(s.tweaks.drawDistance) : null;
    if (want ? equal(c.value, want) : !equal(c.value, s.lod)) {
      if (!want && s.lod) writeState({ ...s, lod: null, lodBefore: null }); // set back since, by the game or by hand
      return;
    }
    const before = equal(c.value, s.lod) ? s.lodBefore : c.value;
    writeFileAtomic(c.file, withLod(c.text, want ?? before ?? lodText(1)));
    writeState({ ...s, lod: want, lodBefore: want ? before : null });
    log(`[game settings] draw distance ${want ?? "back to the game's"} in ${path.basename(c.file)}`);
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  let offGame: (() => void) | null = null;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  /** Once the game is closed: a copy when something changed, and the draw distance. Asked again while it still closes. */
  const look = async (tries: number): Promise<void> => {
    clear();
    try {
      const running = await isGameRunning();
      if (running === false) {
        copyFirst();
        applyDraw();
      } else if (running && tries > 0) {
        timer = setTimeout(() => void look(tries - 1), GONE_MS);
        timer.unref?.();
      }
    } catch (e) {
      log(`[game settings] ${e instanceof Error ? e.message : String(e)}`);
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
      draw: drawWaits(s) ? "waiting" : !s.tweaks.drawDistance ? "off" : custom() ? "in" : "missing",
      nextStart: s.writtenAt != null && started != null && started < s.writtenAt,
      kept: keptOf(s, xml),
      copies: gameSettingsCopies(optionsDir(), copiesDir),
    };
  };
  const result = async (ok: boolean, message: string): Promise<GameSettingsResult> => ({ ok, message, ...(await status()) });
  const NO_FOLDER = "The game's settings folder was not found: start the game once on this PC.";

  return {
    copiesDir,
    start(onGameRunning) {
      offGame = onGameRunning((running) => (running ? clear() : void look(GONE_TRIES)));
      void look(0);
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
      if (!s.lod && !Object.keys(s.written).length) copyFirst(); // nothing of ours in them yet
      const problem = applyOverride(tweaks);
      if (problem) return result(false, problem);
      if ((await isGameRunning().catch(() => null)) === false) applyDraw();
      return result(true, "");
    },
    async copyNow() {
      if (!existsSync(graphicsDir())) return result(false, NO_FOLDER);
      return result(true, copy() ? "Copied." : "The newest copy is the same already.");
    },
    async putBack(id, folder) {
      const running = await isGameRunning().catch(() => null);
      if (running !== false)
        return result(false, running ? "Close the game first: it writes these files itself." : "EDEXO cannot tell whether the game is closed; nothing was changed.");
      copyFirst();
      const back = putBackGameSettings(optionsDir(), copiesDir, id, folder);
      if (!back) return result(false, "That copy is not there any more.");
      if (folder === "Graphics") {
        // The files are those of then, EDEXO's values of then in them; what is chosen now goes in again.
        const then = (back.edexo ?? {}) as { settings?: Partial<Ours>; hudColour?: unknown };
        writeState({ ...NOTHING, ...then.settings, tweaks: readState().tweaks });
        hudColourPutBack(o.displaySettingsFile(), o.journalDir(), then.hudColour);
        const problem = applyOverride();
        applyDraw();
        if (problem) return result(false, problem);
      }
      return result(true, `Put back: ${back.files} file${back.files === 1 ? "" : "s"}. As it was before is in a copy too.`);
    },
  };
}
