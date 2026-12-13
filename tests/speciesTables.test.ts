/**
 * Weekly species tables (src/server/speciesTables.ts, 2026-12-13): a set from the galaxy-index release replaces the
 * shipped tables only while it was built for this app version, every file checked against its checksum, the folder
 * swapped whole; a bad download changes nothing.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { APP_VERSION } from "../src/server/appVersion.js";
import {
  clearSpeciesTablesCache,
  downloadSpeciesTables,
  parseSpeciesTablesManifest,
  resetSpeciesTablesRelease,
  speciesTablePath,
  speciesTablesDir,
  speciesTablesStatus,
} from "../src/server/speciesTables.js";
import { dataDownloadRows } from "../src/server/dataDownloads.js";

const ROOT = path.resolve(__dirname, "..");
const prevDir = process.env.EDEXO_USER_DATA_DIR;
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "edexo-speciestables-"));
  process.env.EDEXO_USER_DATA_DIR = dir;
});
afterAll(() => {
  if (prevDir == null) delete process.env.EDEXO_USER_DATA_DIR;
  else process.env.EDEXO_USER_DATA_DIR = prevDir;
  clearSpeciesTablesCache();
});
beforeEach(() => {
  resetSpeciesTablesRelease();
  clearSpeciesTablesCache();
});

const table = Buffer.from(JSON.stringify({ built: "2026-12-20", species: { x: { factor: 0.5 } } }));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const manifest = (over: Record<string, unknown> = {}) => ({
  format: 1,
  built: "2026-12-20",
  forApp: APP_VERSION,
  files: { "observed-temperature.json": { sha256: sha(table), bytes: table.length } },
  note: "11 ranges wider",
  ...over,
});

function fakeFetch(m: unknown, body: Buffer, digest: string | null = sha(body)): typeof fetch {
  return (async (url: string | URL) => {
    const u = String(url);
    if (u.endsWith("species-tables-manifest.json")) return new Response(JSON.stringify(m), { status: 200 });
    if (u.includes("api.github.com")) return new Response(JSON.stringify({ assets: digest ? [{ name: "species-tables-observed-temperature.json", digest: `sha256:${digest}` }] : [] }), { status: 200 });
    if (u.endsWith("species-tables-observed-temperature.json")) return new Response(new Uint8Array(body), { status: 200 });
    return new Response("", { status: 404 });
  }) as typeof fetch;
}

describe("weekly species tables", () => {
  it("reads the shipped tables while nothing is downloaded", () => {
    expect(speciesTablePath(ROOT, "observed-temperature.json")).toBe(path.join(ROOT, "data", "exomastery", "observed-temperature.json"));
    expect(speciesTablesStatus()).toMatchObject({ used: false, manifest: null, why: null });
  });

  it("checks a manifest: known tables only, each with its checksum", () => {
    expect(typeof parseSpeciesTablesManifest(manifest())).toBe("object");
    expect(parseSpeciesTablesManifest(manifest({ format: 2 }))).toBe("an unknown manifest format");
    expect(parseSpeciesTablesManifest(manifest({ files: { "genus-prior.json": { sha256: sha(table), bytes: 1 } } }))).toBe("an unknown table: genus-prior.json");
    expect(parseSpeciesTablesManifest(manifest({ files: { "species-split.json": { bytes: 1 } } }))).toBe("no checksum for species-split.json");
  });

  it("downloads a set built for this version, checked, and reads it instead of the shipped table", async () => {
    let done = 0;
    await downloadSpeciesTables(() => done++, fakeFetch(manifest(), table));
    expect(speciesTablesStatus().error).toBeNull();
    expect(done).toBe(1);
    expect(speciesTablePath(ROOT, "observed-temperature.json")).toBe(path.join(speciesTablesDir(), "observed-temperature.json"));
    // A table the set does not carry stays the shipped one.
    expect(speciesTablePath(ROOT, "species-split.json")).toBe(path.join(ROOT, "data", "exomastery", "species-split.json"));
    expect(readFileSync(path.join(speciesTablesDir(), "observed-temperature.json")).equals(table)).toBe(true);
    const row = dataDownloadRows({ root: ROOT, broadcast: () => undefined }).find((r) => r.key === "speciesTables")!;
    expect(row).toMatchObject({ present: true, state: "current", offered: true });
    expect(row.here).toContain("built 2026-12-20");
  });

  it("refuses a file that does not match its checksum, and a set for another version; the set here stays", async () => {
    await downloadSpeciesTables(() => undefined, fakeFetch(manifest({ built: "2026-12-27" }), Buffer.from("{}")));
    expect(speciesTablesStatus().error).toMatch(/checksum/);
    await downloadSpeciesTables(() => undefined, fakeFetch(manifest({ built: "2026-12-27", forApp: "9.9.9" }), table));
    expect(speciesTablesStatus().error).toMatch(/for 9\.9\.9/);
    expect(speciesTablesStatus()).toMatchObject({ used: true, manifest: { built: "2026-12-20" } });
    expect(existsSync(`${speciesTablesDir()}.new`)).toBe(false);
  });

  it("leaves a set built for another app version unused (the app's own tables are newer)", () => {
    const d = speciesTablesDir();
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, "manifest.json"), JSON.stringify(manifest({ forApp: "1.4.6" })));
    clearSpeciesTablesCache();
    const st = speciesTablesStatus();
    expect(st.used).toBe(false);
    expect(st.why).toContain("built for 1.4.6");
    expect(speciesTablePath(ROOT, "observed-temperature.json")).toBe(path.join(ROOT, "data", "exomastery", "observed-temperature.json"));
  });
});
