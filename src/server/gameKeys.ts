/**
 * Which keys the commander's own key binds in Elite use (shared/gameKeys.ts), for the launcher's Key binds: the presets
 * named in Options/Bindings/StartPreset.4.start, each from its newest file there or, for one that comes with the game,
 * from the game folder's ControlSchemes. Only read; nothing found is an empty answer.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { decidedBy, gameActionName, gameKeysOf, PRESET_LINES } from "../shared/gameKeys.js";
import { eliteDisplaySettingsPath } from "./eliteDisplayMode.js";
import { hudDllGameFolders } from "./hudDllInstall.js";

/** The game's Options folder. */
const optionsFolder = (): string => path.dirname(path.dirname(eliteDisplaySettingsPath()));

const text = (file: string): string | null => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** The file of the highest version, `<name>.4.2<ext>` before `<name>.4.1<ext>`, one without a version last. */
function newest(names: string[], name: string, ext: string): string | undefined {
  const version = (f: string): number[] | null => {
    if (!f.startsWith(name) || !f.endsWith(ext) || f.length < name.length + ext.length) return null;
    const middle = f.slice(name.length, f.length - ext.length);
    return middle === "" ? [] : /^(\.\d+)+$/.test(middle) ? middle.slice(1).split(".").map(Number) : null;
  };
  const byVersion = (a: number[], b: number[]) => (b[0] ?? -1) - (a[0] ?? -1) || (b[1] ?? -1) - (a[1] ?? -1);
  return names
    .map((f) => ({ f, v: version(f) }))
    .filter((x): x is { f: string; v: number[] } => x.v !== null)
    .sort((a, b) => byVersion(a.v, b.v))[0]?.f;
}

/** Combination → the game's actions on it, by name. */
export function readGameKeys(options: string = optionsFolder(), gameFolders: () => string[] = hudDllGameFolders): Record<string, string[]> {
  const dir = path.join(options, "Bindings");
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return {};
  }
  const start = newest(files, "StartPreset", ".start");
  const lines = (start && text(path.join(dir, start))?.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) || [];
  if (!lines.length) return {};
  // Before Odyssey one preset was for everything.
  const presets = Array.from({ length: PRESET_LINES }, (_, i) => lines[i] ?? lines[lines.length - 1]!);
  const schemes = new Map<string, string | null>();
  const scheme = (name: string): string | null => {
    if (schemes.has(name)) return schemes.get(name)!;
    const own = newest(files, name, ".binds");
    let xml = own ? text(path.join(dir, own)) : null;
    // A preset's name is a file's name and nothing more.
    if (xml === null && path.basename(name) === name) for (const g of gameFolders()) xml ??= text(path.join(g, "ControlSchemes", `${name}.binds`));
    schemes.set(name, xml);
    return xml;
  };
  const out: Record<string, string[]> = {};
  presets.forEach((name, line) => {
    const xml = scheme(name);
    if (!xml) return;
    for (const [combination, actions] of gameKeysOf(xml, (a) => decidedBy(line, a)))
      out[combination] = [...new Set([...(out[combination] ?? []), ...actions.map(gameActionName)])];
  });
  return out;
}
