/**
 * The list of what a program folder ships, written into it as `resources/program-files.json`. An update moves the old
 * folder aside and deletes it at the next start; with this list `electron/updater.cjs` tells EDEXO's own files from the
 * ones the user put in there, which are carried over instead. Written last, once nothing is added to the folder any more.
 */
import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Kept in step with FILE_LIST in electron/updater.cjs (tests/updateKeepsFiles.test.ts). */
export const PROGRAM_FILES = "resources/program-files.json";

/** Every file under `dir`, relative, with forward slashes. */
function filesUnder(dir, rel = "") {
  return readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? filesUnder(dir, r) : [r];
  });
}

/** Write the list into the program folder `dir`; how many files it names. */
export function writeProgramFiles(dir) {
  const files = [...new Set([...filesUnder(dir), PROGRAM_FILES])].sort();
  writeFileSync(path.join(dir, ...PROGRAM_FILES.split("/")), JSON.stringify(files), "utf8");
  return files.length;
}
