/**
 * The game's settings files as text to edit: read once, and written back with every byte as it was that was not meant to
 * change. The game writes UTF-8; a file saved by an old editor in another code page is taken byte for byte.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";
import { errorText } from "./errorText.js";

export interface GameText {
  text: string;
  encoding: "utf8" | "latin1";
}

/** Throws like `readFileSync` does. */
export function readGameText(file: string): GameText {
  const raw = readFileSync(file);
  const text = raw.toString("utf8");
  return Buffer.from(text, "utf8").equals(raw) ? { text, encoding: "utf8" } : { text: raw.toString("latin1"), encoding: "latin1" };
}

const HELD = new Set(["EPERM", "EACCES", "EBUSY", "EROFS"]);

/** Throws with words for the commander: the file's name and why, without the path to it. */
export function writeGameFile(file: string, data: string | Buffer, encoding: GameText["encoding"] = "utf8"): void {
  try {
    writeFileAtomic(file, data, encoding);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    const why = code === "ENOSPC" ? "the disk is full" : HELD.has(code) ? "it is read-only, or another program holds it" : code || errorText(e);
    throw new Error(`${path.basename(file)} cannot be written: ${why}.`);
  }
}
