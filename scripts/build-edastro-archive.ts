/**
 * Builds EDEXO's EDAstro archive for the galaxy-index release (owner 2026-12-17; server/edastroArchive.ts): the points
 * of interest, stellar phenomena and galactic records, each fetched and written by the app's own module into a scratch
 * profile, then packed as `edastro-archive.json.gz` + `edastro-archive.meta.json`.
 *
 * usage: npx tsx scripts/build-edastro-archive.ts <out dir> [--codex <local codex-data.csv>]
 *   --codex: read EDAstro's codex file from disk (already downloaded for the research set) instead of asking EDAstro
 *   for its 855 MB a second time.
 * Upload both files to the galaxy-index release (gh release upload galaxy-index … --clobber) on the owner's word.
 */
import { createReadStream, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";

const args = process.argv.slice(2);
const outDir = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--codex");
if (!outDir) throw new Error("usage: build-edastro-archive.ts <out dir> [--codex <codex-data.csv>]");
const codex = args.includes("--codex") ? args[args.indexOf("--codex") + 1] : null;

// The scratch profile, before any module reads where the profile is.
process.env.EDEXO_USER_DATA_DIR = mkdtempSync(path.join(tmpdir(), "edexo-edastro-archive-"));
const { fetchPoiData } = await import("../src/server/edastroPoi.ts");
const { startNspDownload, readNspStatus, NSP_URL } = await import("../src/server/edastroNsp.ts");
const { fetchGalacticRecords } = await import("../src/server/galacticRecords.ts");
const { packEdastroArchive } = await import("../src/server/edastroArchive.ts");

const t0 = Date.now();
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
const { gz, meta } = packEdastroArchive(builtAt, (b) => gzipSync(b, { level: 9 }));
mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, "edastro-archive.json.gz"), gz);
writeFileSync(path.join(outDir, "edastro-archive.meta.json"), JSON.stringify(meta, null, 2) + "\n");
console.log(`archive ${gz.length} bytes, sha256 ${meta.sha256}, built ${builtAt}, ${Math.round((Date.now() - t0) / 1000)} s -> ${outDir}`);
