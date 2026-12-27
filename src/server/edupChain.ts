/**
 * ED-UP (ED Unofficial Patch, formerly EDVR; characterecho-sean/ed-unofficial-patch, MIT) as the game's d3d11.dll, and
 * the one other d3d11 mod it loads behind itself (owner 2026-12-27: "Add the ED-UP support for the installer").
 *
 * ED-UP's launcher takes the d3d11.dll name, renames the mod it finds there (`d3d11_edhm.dll`, EDEXO's to
 * `d3d11_other.dll`) and names it in `[advanced] real_dll` of its settings. The rules here are ED-UP's own, read from
 * its source (config.cpp, real_dll_choice.h, mirror_location.h, probe.cpp), not copied:
 * - its DLL is told by its exports, whose names start with `edvr`;
 * - the shared settings file (edup.ini, edvr.ini before 0.23) is the first there is of: its folder under
 *   %LOCALAPPDATA%\EDUP, the game folder, the older %LOCALAPPDATA%\EDVR. The flat profile's (edup-flat.ini) is found
 *   the same way; a `real_dll` in it goes before the shared one, and `none` runs that profile without the other mod.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";

const SECTION = "advanced";
const KEY = "real_dll";

/** The names a DLL exports; empty for a file that is not a whole DLL. */
export function dllExportNames(dll: Buffer): string[] {
  try {
    if (dll.toString("latin1", 0, 2) !== "MZ") return [];
    const pe = dll.readUInt32LE(0x3c);
    if (dll.toString("latin1", pe, pe + 4) !== "PE\0\0") return [];
    const sections = dll.readUInt16LE(pe + 6);
    const optional = pe + 24;
    const directories = optional + (dll.readUInt16LE(optional) === 0x20b ? 112 : 96);
    const table = optional + dll.readUInt16LE(pe + 20);
    const at = (rva: number): number => {
      for (let i = 0; i < sections; i++) {
        const s = table + i * 40;
        const start = dll.readUInt32LE(s + 12);
        if (rva >= start && rva < start + dll.readUInt32LE(s + 16)) return rva - start + dll.readUInt32LE(s + 20);
      }
      throw new RangeError("outside every section");
    };
    const exportsRva = dll.readUInt32LE(directories);
    if (!exportsRva) return [];
    const dir = at(exportsRva);
    const count = Math.min(dll.readUInt32LE(dir + 24), 4096);
    const names = at(dll.readUInt32LE(dir + 32));
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      const from = at(dll.readUInt32LE(names + i * 4));
      out.push(dll.toString("latin1", from, dll.indexOf(0, from)));
    }
    return out;
  } catch {
    return []; // cut short or damaged
  }
}

export function isEdup(file: string): boolean {
  try {
    return dllExportNames(readFileSync(file)).some((n) => /^(edvr|edup)/.test(n));
  } catch {
    return false;
  }
}

/*
  Its settings files, read and written byte for byte (latin1): a comment in another encoding comes out as it was.
*/

/** One line's key, with its section, and value as ED-UP reads them; null for a comment, a header or an empty line. */
function iniLine(line: string, section: string): { key: string; value: string } | null {
  const l = line.trim();
  const eq = l.indexOf("=");
  if (!l || /^[#;[]/.test(l) || eq <= 0) return null;
  const key = l.slice(0, eq).trim();
  const value = l.slice(eq + 1).replace(/(?<=[ \t])[;#].*$/, "").trim();
  return { key: (section ? `${section}.${key}` : key).toLowerCase(), value };
}

/** The file's lines, each with the section it is in (a UTF-8 mark at the start is not part of the first). */
function* iniLines(text: string): Generator<{ i: number; line: string; section: string; header: boolean }> {
  let section = "";
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = i === 0 ? raw.replace(/^\u00ef\u00bb\u00bf/, "") : raw;
    const header = /^\s*\[([^\]]*)\]/.exec(line);
    if (header) section = header[1]!;
    yield { i, line, section, header: !!header };
  }
}

export function iniValue(text: string, section: string, key: string): string {
  let value = "";
  for (const { line, section: s } of iniLines(text)) {
    const l = iniLine(line, s);
    if (l?.key === `${section}.${key}`) value = l.value; // the last one counts
  }
  return value;
}

export function withIniValue(text: string, section: string, key: string, value: string): string {
  const nl = text.includes("\r\n") || !text ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  let last = -1;
  let head = -1;
  for (const { i, line, section: s, header } of iniLines(text)) {
    if (iniLine(line, s)?.key === `${section}.${key}`) last = i;
    if (header && head < 0 && s.toLowerCase() === section) head = i;
  }
  if (last >= 0) lines[last] = `${lines[last]!.slice(0, lines[last]!.indexOf("=") + 1)} ${value}`.trimEnd();
  else if (head >= 0) lines.splice(head + 1, 0, `${key} = ${value}`);
  else {
    while (lines.length && !lines.at(-1)!.trim()) lines.pop();
    lines.push(...(lines.length ? [""] : []), `[${section}]`, `${key} = ${value}`, "");
  }
  return lines.join(nl);
}

const readIni = (file: string): string => {
  try {
    return readFileSync(file, "latin1");
  } catch {
    return "";
  }
};

const isDir = (d: string): boolean => {
  try {
    return statSync(d).isDirectory();
  } catch {
    return false;
  }
};

/*
  ED-UP's own folder for one game folder, under %LOCALAPPDATA%\EDUP (EDVR before): the game folder's name and the store
  its launcher found it in.
*/
const CHOSEN = "Folder you chose";
const STORES = ["Steam", "Epic", "Frontier launcher", CHOSEN];

function storeIn(stateIni: string): string {
  const s = iniValue(readIni(stateIni), "edvr", "store_source").toLowerCase();
  return STORES.find((x) => x.toLowerCase() === s) ?? "";
}

function settingsDir(root: string, game: string): string | null {
  if (!isDir(root)) return null;
  const leaf = path.basename(game);
  const named = (store: string) => path.join(root, `${leaf}-${store.toLowerCase().replace(/ /g, "-")}`);
  const all = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.toLowerCase().startsWith(`${leaf.toLowerCase()}-`))
    .map((d) => path.join(root, d.name));
  const only = all.length === 1 ? all[0]! : null;
  const forStore = (store: string): string | null => {
    const exact = named(store);
    if (store !== CHOSEN && isDir(exact)) return exact;
    const chosen = named(CHOSEN);
    if (!isDir(chosen)) return null;
    const owner = storeIn(path.join(chosen, "state.ini"));
    if (owner && owner !== CHOSEN) return owner === store ? chosen : null;
    return store === CHOSEN || only?.toLowerCase() === chosen.toLowerCase() ? chosen : null;
  };
  const recorded = storeIn(path.join(game, "edup_install", "state.ini")) || storeIn(path.join(game, "edvr_install", "state.ini"));
  if (recorded) return forStore(recorded);
  const guess = /[\\/]steamapps[\\/]/i.test(game)
    ? "Steam"
    : /[\\/]epic games[\\/]/i.test(game)
      ? "Epic"
      : /frontier_developments[\\/]products/i.test(game)
        ? "Frontier launcher"
        : "";
  if (!guess) return only;
  const hinted = forStore(guess);
  if (hinted || !only) return hinted;
  const owner = storeIn(path.join(only, "state.ini"));
  return !owner || owner === CHOSEN || owner === guess ? only : null;
}

/** The settings files ED-UP reads for this game folder: the shared one (there or not) and the flat profile's own. */
export function edupSettings(game: string, env: NodeJS.ProcessEnv = process.env): { shared: string; flat: string | null } {
  const local = env.LOCALAPPDATA;
  const now = local ? settingsDir(path.join(local, "EDUP"), game) : null;
  const old = local ? settingsDir(path.join(local, "EDVR"), game) : null;
  const first = (files: (string | null)[]) => files.find((f): f is string => !!f && existsSync(f)) ?? null;
  const shared = first([now && path.join(now, "edup.ini"), path.join(game, "edup.ini"), path.join(game, "edvr.ini"), old && path.join(old, "edvr.ini")]);
  const flat = first([
    now && path.join(now, "edup-flat.ini"),
    path.join(game, "edup-flat.ini"),
    path.join(game, "edvr-flat.ini"),
    old && !(now && existsSync(path.join(now, "edup.ini"))) ? path.join(old, "edvr-flat.ini") : null,
  ]);
  return { shared: shared ?? path.join(now ?? game, "edup.ini"), flat };
}

export interface EdupChain {
  /** The DLLs its settings name that are there (one; two when the flat profile names another). */
  loads: string[];
  /** The settings file that says `none`; null when none does. */
  offIn: string | null;
}

const isNone = (v: string) => v.toLowerCase() === "none";

/** What ED-UP loads behind itself in this game folder; null when the d3d11.dll there is not ED-UP's. */
export function edupChain(game: string): EdupChain | null {
  if (!isEdup(path.join(game, "d3d11.dll"))) return null;
  const { shared, flat } = edupSettings(game);
  const loads = new Set<string>();
  let offIn: string | null = null;
  for (const file of [flat, shared]) {
    const v = file ? iniValue(readIni(file), SECTION, KEY) : "";
    if (isNone(v)) offIn ??= path.basename(file!);
    else if (v) {
      const name = Buffer.from(v, "latin1").toString("utf8"); // ED-UP reads the name as UTF-8
      const dll = /[:\\/]/.test(name) ? path.normalize(name) : path.join(game, name);
      if (existsSync(dll)) loads.add(dll);
    }
  }
  return { loads: [...loads], offIn };
}

/**
 * The settings files as they have to read for ED-UP to load `name` (null: `leaving` no longer), each with its new text;
 * empty when they already do. One value for both profiles, in the shared file. Only where the flat profile's is the one
 * file there is, it goes in that: every ED-UP reads it there, and its launcher moves it over.
 */
export function edupChainEdits(game: string, name: string | null, leaving: string | null = null): { file: string; text: Buffer }[] {
  const { shared, flat } = edupSettings(game);
  const target = flat && !existsSync(shared) ? flat : shared;
  const out: { file: string; text: Buffer }[] = [];
  for (const file of flat ? [shared, flat] : [shared]) {
    const text = readIni(file);
    const old = iniValue(text, SECTION, KEY);
    let value = old;
    if (name !== null) value = file === target ? name : "";
    else if (leaving && path.basename(old).toLowerCase() === leaving.toLowerCase()) value = "";
    if (value !== old) out.push({ file, text: Buffer.from(withIniValue(text, SECTION, KEY, value), "latin1") });
  }
  return out;
}

export function writeEdupEdits(edits: { file: string; text: Buffer }[]): void {
  for (const e of edits) writeFileAtomic(e.file, e.text);
}
