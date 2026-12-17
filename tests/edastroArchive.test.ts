/**
 * EDEXO's EDAstro archive (owner 2026-12-17): the points of interest, stellar phenomena and galactic records in one
 * download from the release; installed only where newer than the files here; "due" (the header's icon) while a file
 * here is older than the archive's.
 */
import { gzipSync } from "node:zlib";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ARCHIVE_DUE_MARGIN_MS,
  edastroArchiveStatus,
  installEdastroArchive,
  localFetchTimes,
  newerInRelease,
  packEdastroArchive,
  parseArchiveMeta,
  resetEdastroArchive,
  sameEdastroContent,
  downloadEdastroArchive,
  type EdastroArchive,
} from "../src/server/edastroArchive.js";
import { createHash } from "node:crypto";
import { poiRecords, readPoiStatus, resetPoiMemo, resolvePoiCachePath, resolvePoiMetaPath } from "../src/server/edastroPoi.js";
import { readNspStatus, resetNspMemo } from "../src/server/edastroNsp.js";
import { readGalacticRecordsStatus } from "../src/server/galacticRecords.js";
import { gunzipSync } from "node:zlib";

const POI = JSON.stringify([
  { id: 254, source: "GEC", type: "Organic", name: "Black Sage Fields", galMapSearch: "Eoch Flyi AA-A g167", coordinates: [100, 0, 0] },
  { id: "77", source: "GMP", type: "organicPOI", name: "Brain Tree Forest", galMapSearch: "Far Out XY-Z d9", coordinates: [400, 0, 0] },
]);
const nspText = (at: number) =>
  JSON.stringify({ formatVersion: 1, filterVersion: 4, fetchedAtMs: at, etag: null, sourceBytes: null, rows: [["$Codex_Ent_Standard_Ammonia_Worlds_Name;", "Ammonia world", "Sol", 10477373803, 0, 0, 0]], bioRegionIds: [] });
const recordsText = (at: number) =>
  JSON.stringify({ formatVersion: 1, fetchedAtMs: at, records: [{ key: "star-mass-max", label: "Most massive star", subject: "star", value: 1, body: "X" }] });

const T_OLD = Date.UTC(2026, 8, 30);
const T_NEW = Date.UTC(2026, 11, 17);
const archive = (at: number): EdastroArchive => ({
  formatVersion: 1,
  builtAt: new Date(at).toISOString(),
  files: {
    poi: { fetchedAtMs: at, rows: 2, text: POI },
    nsp: { fetchedAtMs: at, rows: 1, text: nspText(at) },
    records: { fetchedAtMs: at, rows: 1, text: recordsText(at) },
  },
});

let dir: string;
const saved = process.env.EDEXO_USER_DATA_DIR;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-archive-"));
  process.env.EDEXO_USER_DATA_DIR = dir;
  resetEdastroArchive();
  resetPoiMemo();
  resetNspMemo();
});
afterEach(() => {
  if (saved === undefined) delete process.env.EDEXO_USER_DATA_DIR;
  else process.env.EDEXO_USER_DATA_DIR = saved;
  resetPoiMemo();
  resetNspMemo();
  rmSync(dir, { recursive: true, force: true });
});

describe("EDAstro archive", () => {
  it("installs every file into an empty profile, each readable by its own module", () => {
    expect(installEdastroArchive(archive(T_NEW))).toEqual(["poi", "nsp", "records"]);
    expect(readPoiStatus().fetchedAtMs).toBe(T_NEW);
    expect(poiRecords()).toHaveLength(2);
    expect(readNspStatus().haveData).toBe(true);
    expect(readNspStatus().fetchedAtMs).toBe(T_NEW);
    expect(readGalacticRecordsStatus().fetchedAtMs).toBe(T_NEW);
    expect(edastroArchiveStatus().installedBuiltAt).toBe(new Date(T_NEW).toISOString());
  });

  it("keeps a file here that is newer than the archive's", () => {
    writeFileSync(resolvePoiCachePath(), POI, "utf8");
    writeFileSync(resolvePoiMetaPath(), JSON.stringify({ fetchedAtMs: T_NEW + 5_000, rowCount: 2 }), "utf8");
    resetPoiMemo();
    expect(installEdastroArchive(archive(T_NEW))).toEqual(["nsp", "records"]);
    expect(readPoiStatus().fetchedAtMs).toBe(T_NEW + 5_000);
  });

  it("refuses a file its module cannot read, before writing it", () => {
    const bad = archive(T_NEW);
    bad.files.nsp = { fetchedAtMs: T_NEW, rows: 1, text: "<html>error</html>" };
    expect(() => installEdastroArchive(bad)).toThrow();
    expect(readNspStatus().haveData).toBe(false);
  });

  it("is due only for files here that the archive has newer, by more than an hour", () => {
    const meta = parseArchiveMeta({ formatVersion: 1, builtAt: "2026-12-17T00:00:00Z", bytes: 10, sha256: "a".repeat(64), files: { poi: { fetchedAtMs: T_NEW, rows: 2 }, nsp: { fetchedAtMs: T_NEW, rows: 1 }, records: { fetchedAtMs: T_NEW, rows: 1 } } });
    expect(meta).not.toBeNull();
    // the owner's PC on 2026-12-17: points of interest and phenomena from September, records from 12-12
    expect(newerInRelease(meta, { poi: T_OLD, nsp: T_OLD, records: T_NEW - 5 * 86_400_000 })).toEqual(["poi", "nsp", "records"]);
    expect(newerInRelease(meta, { poi: T_NEW - ARCHIVE_DUE_MARGIN_MS + 1, nsp: null, records: null })).toEqual([]);
    expect(newerInRelease(null, { poi: T_OLD, nsp: T_OLD, records: T_OLD })).toEqual([]);
  });

  it("rejects a meta that is not one", () => {
    expect(parseArchiveMeta(null)).toBeNull();
    expect(parseArchiveMeta({ formatVersion: 2, builtAt: "x", bytes: 1, sha256: "a".repeat(64), files: {} })).toBeNull();
    expect(parseArchiveMeta({ formatVersion: 1, builtAt: "x", bytes: 1, sha256: "nothex", files: {} })).toBeNull();
  });

  it("packs what this profile holds and the pack installs elsewhere (the builder's round trip)", () => {
    installEdastroArchive(archive(T_NEW));
    const { gz, meta } = packEdastroArchive("2026-12-17T05:00:00Z", (b) => gzipSync(b));
    expect(meta.bytes).toBe(gz.length);
    expect(meta.files.poi).toEqual({ fetchedAtMs: T_NEW, rows: 2 });
    const back = JSON.parse(gunzipSync(gz).toString("utf8")) as EdastroArchive;
    rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(path.join(tmpdir(), "edexo-archive-"));
    process.env.EDEXO_USER_DATA_DIR = dir;
    resetPoiMemo();
    resetNspMemo();
    expect(Object.values(localFetchTimes()).every((t) => t == null)).toBe(true);
    expect(installEdastroArchive(back)).toEqual(["poi", "nsp", "records"]);
  });
});

/** The daily build (owner 2026-12-17: "it gets a daily update"): only what EDAstro changed counts as newer. */
describe("EDAstro archive, daily", () => {
  it("compares the data, not the time it was fetched", () => {
    expect(sameEdastroContent("nsp", nspText(T_OLD), nspText(T_NEW))).toBe(true);
    expect(sameEdastroContent("records", recordsText(T_OLD), recordsText(T_NEW))).toBe(true);
    expect(sameEdastroContent("records", recordsText(T_OLD), recordsText(T_OLD).replace('"value":1', '"value":2'))).toBe(false);
    expect(sameEdastroContent("poi", POI, POI)).toBe(true);
    expect(sameEdastroContent("poi", POI, POI.replace("Brain Tree Forest", "Brain Tree Grove"))).toBe(false);
    expect(sameEdastroContent("nsp", "not json", nspText(T_NEW))).toBe(false);
  });

  it("keeps the previous entry, and its fetch time, for a file EDAstro did not change", () => {
    installEdastroArchive(archive(T_NEW));
    const previous = archive(T_OLD);
    previous.files.records = { fetchedAtMs: T_OLD, rows: 1, text: recordsText(T_OLD).replace('"value":1', '"value":0') };
    const { meta, changed } = packEdastroArchive("2026-12-18T09:23:00Z", (b) => gzipSync(b), previous);
    expect(changed).toEqual(["records"]);
    expect(meta.files.poi!.fetchedAtMs).toBe(T_OLD);
    expect(meta.files.nsp!.fetchedAtMs).toBe(T_OLD);
    expect(meta.files.records!.fetchedAtMs).toBe(T_NEW);
    // A user who has the old build is told about the records only.
    expect(newerInRelease(meta, { poi: T_OLD, nsp: T_OLD, records: T_OLD })).toEqual(["records"]);
    expect(packEdastroArchive("x", (b) => gzipSync(b), archive(T_OLD)).changed).toEqual([]);
    expect(packEdastroArchive("x", (b) => gzipSync(b), null).changed).toEqual(["poi", "nsp", "records"]);
  });

  it("tries once more when it catches the release between the archive and its meta", async () => {
    const oldGz = gzipSync(Buffer.from(JSON.stringify(archive(T_OLD))));
    const newGz = gzipSync(Buffer.from(JSON.stringify(archive(T_NEW))));
    const metaOf = (gz: Buffer, at: number) => ({
      formatVersion: 1,
      builtAt: new Date(at).toISOString(),
      bytes: gz.length,
      sha256: createHash("sha256").update(gz).digest("hex"),
      files: { poi: { fetchedAtMs: at, rows: 2 }, nsp: { fetchedAtMs: at, rows: 1 }, records: { fetchedAtMs: at, rows: 1 } },
    });
    let metaAsks = 0;
    const fake = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith(".meta.json")) return Response.json(metaAsks++ === 0 ? metaOf(oldGz, T_OLD) : metaOf(newGz, T_NEW));
      return new Response(newGz, { status: 200 });
    }) as typeof fetch;
    let done = 0;
    await downloadEdastroArchive(() => done++, fake, 0);
    expect(done).toBe(1);
    expect(edastroArchiveStatus().error).toBeNull();
    expect(readPoiStatus().fetchedAtMs).toBe(T_NEW);
  });

  it("reports a checksum that is still wrong after the second try", async () => {
    const gz = gzipSync(Buffer.from(JSON.stringify(archive(T_NEW))));
    const fake = (async (url: string | URL | Request) =>
      String(url).endsWith(".meta.json")
        ? Response.json({ formatVersion: 1, builtAt: "x", bytes: gz.length, sha256: "0".repeat(64), files: {} })
        : new Response(gz, { status: 200 })) as typeof fetch;
    await downloadEdastroArchive(() => undefined, fake, 0);
    expect(edastroArchiveStatus().error).toMatch(/checksum/);
    expect(readNspStatus().haveData).toBe(false);
  });
});
