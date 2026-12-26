/**
 * Options → Download / update data (owner 2026-12-05; src/server/dataDownloads.ts): one row per optional download, what
 * is here against what the source has, and "Update all" taking only the rows that are downloaded, newer at the
 * source and not waiting out an EDAstro cooldown.
 */
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DATA_DOWNLOAD_KEYS, dayOf, fmtCount, rowsToFetch, rowsToUpdate, type DataDownloadDTO } from "../src/shared/dataDownloads.js";
import { checkDataAtLaunch, dataDownloadRows, dataDueNow, resetDataDownloads } from "../src/server/dataDownloads.js";

const prevDir = process.env.EDEXO_USER_DATA_DIR;
let root = "";
beforeAll(() => {
  process.env.EDEXO_USER_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "edexo-dl-"));
  // A root with no data/galaxy copies: every release file is missing, as in an installed app before any download.
  root = mkdtempSync(path.join(os.tmpdir(), "edexo-dl-root-"));
  resetDataDownloads();
});
afterAll(() => {
  if (prevDir == null) delete process.env.EDEXO_USER_DATA_DIR;
  else process.env.EDEXO_USER_DATA_DIR = prevDir;
});

describe("the rows", () => {
  it("lists every optional download, the records only where the notices can fetch them", () => {
    const without = dataDownloadRows({ root, broadcast: () => undefined });
    expect(without.map((r) => r.key)).toEqual(DATA_DOWNLOAD_KEYS.filter((k) => k !== "records"));
    const withRecords = dataDownloadRows({ root, broadcast: () => undefined, fetchRecords: async () => ({}) });
    expect(withRecords.map((r) => r.key)).toEqual([...DATA_DOWNLOAD_KEYS]);
  });

  it("says missing for what was never downloaded, with nothing on this PC", () => {
    // The galaxy index is read from the developer tree's own data/galaxy copy when nothing was downloaded.
    const rows = dataDownloadRows({ root, broadcast: () => undefined }).filter((r) => r.key !== "galaxyIndex");
    for (const r of rows) {
      expect(r.state, r.key).toBe("missing");
      expect(r.here, r.key).toBeNull();
      expect(r.present, r.key).toBe(false);
    }
    expect(rows.find((r) => r.key === "carriers")!.source).toBe("edastro");
    expect(rows.find((r) => r.key === "stations")!.source).toBe("release");
  });
});

describe("Update all", () => {
  const row = (key: DataDownloadDTO["key"], state: DataDownloadDTO["state"], extra: Partial<DataDownloadDTO> = {}): DataDownloadDTO => ({
    key,
    label: key,
    source: "release",
    what: "",
    present: state !== "missing",
    here: null,
    latest: null,
    bytes: null,
    state,
    downloading: null,
    error: null,
    ...extra,
  });

  it("takes the downloaded rows with something newer, not the missing, running or waiting ones", () => {
    const rows = [
      row("stations", "update"),
      row("neutrons", "current"),
      row("finder", "missing"),
      row("jumponium", "update", { downloading: { done: 1, total: 2 } }),
      row("carriers", "update", { source: "edastro", waitMs: 60_000 }),
      row("poi", "update", { source: "edastro", waitMs: 0 }),
      row("metal", "unknown"),
      row("boxelFacts", "update", { offered: false }),
    ];
    expect(rowsToUpdate(rows).map((r) => r.key)).toEqual(["stations", "poi"]);
  });
});

describe("the header's icon in an app left running", () => {
  it("never asks a source first, and after the launch check asks them again once an hour", async () => {
    const HOUR = 3_600_000;
    let asked = 0;
    const offline = (async () => {
      asked++;
      throw new Error("offline");
    }) as unknown as typeof fetch;
    const ctx = { root, broadcast: () => undefined };
    resetDataDownloads();
    const first = await dataDueNow(ctx, offline);
    expect(first.newer).toEqual([]);
    // Nothing was ever downloaded here: every one that can be is counted.
    expect(first.missing).toEqual(rowsToFetch(dataDownloadRows(ctx)).map((r) => r.label));
    expect(first.missing.length).toBeGreaterThan(5);
    expect(asked).toBe(0);
    await checkDataAtLaunch(offline);
    const atLaunch = asked;
    expect(atLaunch).toBeGreaterThan(0);
    const start = Date.now();
    await dataDueNow(ctx, offline, start + HOUR / 2);
    expect(asked).toBe(atLaunch);
    await dataDueNow(ctx, offline, start + HOUR + 1000);
    const anHourOn = asked;
    expect(anHourOn).toBeGreaterThan(atLaunch);
    await dataDueNow(ctx, offline, start + HOUR + 60_000);
    expect(asked).toBe(anHourOn);
    resetDataDownloads();
  });
});

describe("the words", () => {
  it("days and counts", () => {
    expect(dayOf("2026-11-29T10:00:00Z")).toBe("2026-11-29");
    expect(dayOf(Date.UTC(2026, 11, 5))).toBe("2026-12-05");
    expect(dayOf(null)).toBeNull();
    expect(dayOf("not a date")).toBeNull();
    expect(fmtCount(5_410_000)).toBe("5.4 million");
    expect(fmtCount(38_470_259)).toBe("38 million");
    expect(fmtCount(92_200)).toBe("92.2k");
    expect(fmtCount(870)).toBe("870");
  });
});
