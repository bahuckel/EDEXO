/**
 * Plants the owner has photographed and not put into the app yet (the owner's build only, server/ownerTools.ts): ticked
 * in the list of plants to photograph, kept in the app data folder. A ticked plant loses its [PHOTO] mark; it leaves the
 * list by itself once its photo is in (server/photoWanted.ts), and its tick goes with the next one set.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";
import { resolveUserSettingsJsonPath } from "./paths.js";

const filePath = (): string => path.join(path.dirname(resolveUserSettingsJsonPath()), "edexo-photos-taken.json");

let held: { file: string; ids: ReadonlySet<string> } | null = null;

/** The species ids ticked; none when the file is missing or cannot be read. */
export function photosTaken(): ReadonlySet<string> {
  const file = filePath();
  if (held?.file === file) return held.ids;
  let ids: string[] = [];
  try {
    const j = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { ids?: unknown }) : null;
    if (Array.isArray(j?.ids)) ids = j.ids.filter((x): x is string => typeof x === "string");
  } catch {
    /* a broken file is written anew with the next tick */
  }
  held = { file, ids: new Set(ids) };
  return held.ids;
}

/** Ticks or unticks a plant. `wanted`: the ids still without a photo of their own; ticks of others are dropped. */
export function setPhotoTaken(id: string, on: boolean, wanted: ReadonlySet<string>): ReadonlySet<string> {
  const ids = new Set([...photosTaken()].filter((x) => x !== id && wanted.has(x)));
  if (on) ids.add(id);
  const file = filePath();
  writeFileAtomic(file, `${JSON.stringify({ formatVersion: 1, ids: [...ids].sort() }, null, 1)}\n`, "utf8");
  held = { file, ids };
  return ids;
}

/** Tests: read the file again. */
export function resetPhotosTaken(): void {
  held = null;
}
