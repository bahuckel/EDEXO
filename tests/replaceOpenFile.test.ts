/**
 * A finished download put in place of a file the app still holds open (owner 2026-12-18: "Boxel facts - Update
 * available · failed - retry failed too"; Windows: EPERM renaming boxel-neutron-facts.bin.part over the open table).
 */
import fs, { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { replaceOpenFile } from "../src/server/atomicWrite.js";

const realRename = fs.renameSync;
let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "edexo-replace-open-"));
});
afterEach(() => {
  fs.renameSync = realRename;
  syncBuiltinESMExports();
  rmSync(dir, { recursive: true, force: true });
});

describe("replaceOpenFile", () => {
  it("replaces a file this process holds open; the old handle still reads the old file", () => {
    const target = join(dir, "facts.bin");
    const part = join(dir, "facts.bin.part");
    writeFileSync(target, "old");
    writeFileSync(part, "new");
    const fd = openSync(target, "r");
    try {
      replaceOpenFile(part, target);
      expect(readFileSync(target, "utf8")).toBe("new");
      expect(existsSync(part)).toBe(false);
      const b = Buffer.alloc(3);
      readSync(fd, b, 0, 3, 0);
      expect(b.toString()).toBe("old");
    } finally {
      closeSync(fd);
    }
    expect(readdirSync(dir).filter((f) => f.includes(".old-"))).toEqual([]);
  });

  it("moves the old file aside when the plain rename is refused, and clears an earlier run's leftovers", () => {
    const target = join(dir, "stations.bin");
    const part = join(dir, "stations.bin.part");
    writeFileSync(target, "old");
    writeFileSync(part, "new");
    writeFileSync(join(dir, "stations.bin.old-1"), "leftover");
    // Windows' answer for a target that is open: the first two tries (renameWithRetry's 2) are refused.
    let calls = 0;
    fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
      if (++calls <= 2) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
      return realRename(from, to);
    }) as typeof fs.renameSync;
    syncBuiltinESMExports();
    replaceOpenFile(part, target);
    expect(readFileSync(target, "utf8")).toBe("new");
    expect(readdirSync(dir).sort()).toEqual(["stations.bin"]);
  });

  it("throws what is not a busy file (a missing download)", () => {
    const target = join(dir, "x.bin");
    writeFileSync(target, "old");
    expect(() => replaceOpenFile(join(dir, "x.bin.part"), target)).toThrow(/ENOENT/);
    expect(readFileSync(target, "utf8")).toBe("old");
  });
});
