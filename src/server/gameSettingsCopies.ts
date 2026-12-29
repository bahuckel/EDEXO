/**
 * Dated copies of the game's own settings (key binds, graphics, options, audio), in EDEXO's data folder: one whenever they
 * have changed, and one before EDEXO changes them. A game update that resets the binds, or a graphics setting gone wrong,
 * is put back a folder at a time.
 *
 * A copy is a folder named by its time, `2026-12-18_004512`, with the game's folders in it and `copy.json` beside them;
 * it is made under another name and renamed, so half a copy is never taken for one.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";

export const COPIED_FOLDERS = ["Bindings", "Graphics", "Player", "Audio"] as const;
export type CopiedFolder = (typeof COPIED_FOLDERS)[number];

/** The first one, as it was before EDEXO, and the newest. */
export const COPIES_KEPT = 15;

/** The game writes these while it runs: no reason for another copy. */
const RESTLESS = /^DisplaySettings\.xml$|\.misc$/i;
const SKIPPED = /\.(log|tmp-\d+)$/i;
/** They are a few KB each; anything big in there is something else. */
const MOST_BYTES = 4 * 1024 * 1024;

const STAMP = /^\d{4}-\d{2}-\d{2}_\d{6}(-\d+)?$/;
const INFO = "copy.json";

interface CopyInfo {
  at: string;
  /** Of what was copied, without the restless files. */
  print: string;
  /** What EDEXO knew of its own values in these files, to tell them from the commander's when they are put back. */
  edexo?: unknown;
}

export interface SettingsCopyDTO {
  id: string;
  at: string;
  /** The folders that are not as they are now. */
  differs: CopiedFolder[];
}

export type Files = Map<string, Buffer>;

/** The folder's files, by name. One that cannot be read is left out, or (`whole`) an error. */
function read(dir: string, whole = false): Files {
  const out: Files = new Map();
  let names: string[] = [];
  try {
    names = readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile() && !SKIPPED.test(d.name))
      .map((d) => d.name)
      .sort();
  } catch {
    return out;
  }
  for (const n of names) {
    const f = path.join(dir, n);
    try {
      if (statSync(f).size <= MOST_BYTES) out.set(n, readFileSync(f));
    } catch (e) {
      if (whole && (e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`${n} cannot be read right now`);
      /* gone or held at this moment: not in this copy */
    }
  }
  return out;
}

const readAll = (root: string, whole = false) => new Map(COPIED_FOLDERS.map((f) => [f, read(path.join(root, f), whole)] as const));

function print(all: Map<CopiedFolder, Files>): string {
  const h = createHash("sha256");
  for (const [folder, files] of all)
    for (const [name, body] of files) if (!RESTLESS.test(name)) h.update(`${folder}/${name}\0${body.length}\0`).update(body);
  return h.digest("hex");
}

function info(dir: string): CopyInfo | null {
  try {
    const i = JSON.parse(readFileSync(path.join(dir, INFO), "utf8")) as Partial<CopyInfo>;
    return typeof i.at === "string" && typeof i.print === "string" ? (i as CopyInfo) : null;
  } catch {
    return null;
  }
}

/** Oldest first. */
function ids(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && STAMP.test(d.name) && existsSync(path.join(root, d.name, INFO)))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

function stampOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * A copy of `options` into `root`, unless the newest one is the same. Its id; null when there is nothing to copy or
 * nothing new. By itself the files the game writes all the time make no new copy; `whole`: they count too, and a file
 * that cannot be read is an error. For one asked for, and before files are replaced.
 */
export function copyGameSettings(options: string, root: string, now: Date, edexo?: unknown, whole = false): string | null {
  const all = readAll(options, whole);
  if (![...all.values()].some((f) => f.size)) return null;
  const mark = print(all);
  const there = ids(root);
  const last = there.length ? path.join(root, there.at(-1)!) : null;
  if (last && info(last)?.print === mark && (!whole || [...all].every(([f, files]) => same(files, read(path.join(last, f)))))) return null;
  const stamp = stampOf(now);
  let id = stamp;
  for (let n = 2; existsSync(path.join(root, id)); n++) id = `${stamp}-${n}`;
  const part = path.join(root, `${id}.part`);
  rmSync(part, { recursive: true, force: true });
  for (const [folder, files] of all) {
    if (!files.size) continue;
    mkdirSync(path.join(part, folder), { recursive: true });
    for (const [name, body] of files) writeFileAtomic(path.join(part, folder, name), body);
  }
  writeFileAtomic(path.join(part, INFO), JSON.stringify({ at: now.toISOString(), print: mark, edexo } satisfies CopyInfo, null, 2));
  renameSync(part, path.join(root, id));
  const list = ids(root);
  for (const old of list.slice(1, Math.max(1, list.length - (COPIES_KEPT - 1)))) {
    try {
      rmSync(path.join(root, old), { recursive: true, force: true });
    } catch {
      /* held open: the next copy tries again */
    }
  }
  return id;
}

const same = (a: Files, b: Files) => [...a].every(([name, body]) => b.get(name)?.equals(body));

/** Newest first, each with the folders that are not as they are now. */
export function gameSettingsCopies(options: string, root: string): SettingsCopyDTO[] {
  const now = readAll(options);
  return ids(root)
    .reverse()
    .flatMap((id) => {
      const dir = path.join(root, id);
      const i = info(dir);
      return i ? [{ id, at: i.at, differs: COPIED_FOLDERS.filter((f) => !same(read(path.join(dir, f)), now.get(f)!)) }] : [];
    });
}

/**
 * One folder of a copy, to be put back over the game's: the files it holds; others that are there now stay. With what
 * EDEXO knew then; null when there is no such copy.
 */
export function readGameSettingsCopy(root: string, id: string, folder: CopiedFolder): { files: Files; edexo: unknown } | null {
  const dir = path.join(root, id);
  const i = STAMP.test(id) ? info(dir) : null;
  return i && { files: read(path.join(dir, folder), true), edexo: i.edexo };
}
