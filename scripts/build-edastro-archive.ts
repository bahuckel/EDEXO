/**
 * Builds EDEXO's EDAstro archive for the galaxy-index release (owner 2026-12-17; server/edastroArchive.ts): the points
 * of interest, stellar phenomena and galactic records, each fetched and written by the app's own module into a scratch
 * profile, then packed as `edastro-archive.json.gz` + `edastro-archive.meta.json`.
 *
 * Runs daily in .github/workflows/edastro-archive.yml (owner 2026-12-17: "it gets a daily update"). The release's
 * current archive is read first: a file EDAstro has not changed keeps its old entry and fetch time, so apps see it as
 * newer only when it is. With nothing changed the build says so (`changed=false` for the workflow) and nothing is
 * uploaded.
 *
 * usage: npx tsx scripts/build-edastro-archive.ts <out dir> [--codex <local codex-data.csv>] [--fresh]
 *   --codex: read EDAstro's codex file from disk instead of asking EDAstro for its ~900 MB a second time.
 *   --fresh: ignore the release's current archive (every file counts as changed).
 */
import { appendFileSync, createReadStream, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { gunzipSync, gzipSync } from "node:zlib";

const args = process.argv.slice(2);
const outDir = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--codex");
if (!outDir) throw new Error("usage: build-edastro-archive.ts <out dir> [--codex <codex-data.csv>] [--fresh]");
const codex = args.includes("--codex") ? args[args.indexOf("--codex") + 1] : null;
const fresh = args.includes("--fresh");

// The scratch profile, before any module reads where the profile is.
process.env.EDEXO_USER_DATA_DIR = mkdtempSync(path.join(tmpdir(), "edexo-edastro-archive-"));
const { fetchPoiData } = await import("../src/server/edastroPoi.ts");
const { startNspDownload, readNspStatus, NSP_URL } = await import("../src/server/edastroNsp.ts");
const { fetchGalacticRecords } = await import("../src/server/galacticRecords.ts");
const { packEdastroArchive, parseArchiveMeta, EDASTRO_ARCHIVE_META_REMOTE, EDASTRO_ARCHIVE_REMOTE } = await import(
  "../src/server/edastroArchive.ts"
);
const { GALAXY_INDEX_BASE_URL } = await import("../src/server/galaxyIndexFiles.ts");
type Archive = import("../src/server/edastroArchive.ts").EdastroArchive;

/** The release's current archive, checked against its own meta; null when there is none or it does not check out. */
async function releaseArchive(): Promise<Archive | null> {
  try {
    const m = await fetch(`${GALAXY_INDEX_BASE_URL}/${EDASTRO_ARCHIVE_META_REMOTE}`, { redirect: "follow" });
    const meta = m.ok ? parseArchiveMeta(await m.json()) : null;
    if (!meta) return null;
    const r = await fetch(`${GALAXY_INDEX_BASE_URL}/${EDASTRO_ARCHIVE_REMOTE}`, { redirect: "follow" });
    if (!r.ok) return null;
    const gz = Buffer.from(await r.arrayBuffer());
    if (createHash("sha256").update(gz).digest("hex") !== meta.sha256) return null;
    return JSON.parse(gunzipSync(gz).toString("utf8")) as Archive;
  } catch {
    return null;
  }
}

const t0 = Date.now();
const previous = fresh ? null : await releaseArchive();
console.log(previous ? `release archive: built ${previous.builtAt}` : "release archive: none used");

const poi = await fetchPoiData({ force: true });
if (!poi.ok) throw new Error(`points of interest: ${poi.error}`);
console.log(`points of interest: ${poi.status.rowCount} rows`);

const rec = await fetchGalacticRecords({ force: true });
console.log(`galactic records: ${rec.count} records`);

// The codex file from disk when given: a Response over the local file, for the module's own streaming parser.
const fromDisk: typeof fetch | undefined = codex
  ? (async (url: string | URL | Request) => {
      if (String(url) !== NSP_URL) return fetch(url as string);
      const size = statSync(codex).size;
      const body = Readable.toWeb(createReadStream(codex)) as unknown as ReadableStream<Uint8Array>;
      return new Response(body, { status: 200, headers: { "content-length": String(size), etag: `"local-${size}"` } });
    }) as typeof fetch
  : undefined;
startNspDownload({ force: true, ...(fromDisk ? { fetchImpl: fromDisk } : {}) });
while (readNspStatus().running) await new Promise((r) => setTimeout(r, 1000));
const nsp = readNspStatus();
if (nsp.error || !nsp.haveData) throw new Error(`stellar phenomena: ${nsp.error ?? "no file"}`);
console.log(`stellar phenomena: ${nsp.rowCount} entries in ${nsp.systemCount} systems, plants per region: ${nsp.plantRegions}`);

const builtAt = new Date().toISOString();
const { gz, meta, changed } = packEdastroArchive(builtAt, (b) => gzipSync(b, { level: 9 }), previous);
mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, "edastro-archive.json.gz"), gz);
writeFileSync(path.join(outDir, "edastro-archive.meta.json"), JSON.stringify(meta, null, 2) + "\n");
console.log(
  `archive ${gz.length} bytes, sha256 ${meta.sha256}, built ${builtAt}, changed: ${changed.join(", ") || "nothing"}, ` +
    `${Math.round((Date.now() - t0) / 1000)} s -> ${outDir}`,
);
const ghOutput = process.env.GITHUB_OUTPUT;
if (ghOutput) appendFileSync(ghOutput, `changed=${changed.length > 0}\nchanged_files=${changed.join(",")}\n`);
