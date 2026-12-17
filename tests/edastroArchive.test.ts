/**
 * EDAstro's files straight from EDAstro (plan-1.4.8 item 16, owner 2026-12-17: "Instead of hosting the galaxy file on
 * github ... direct links to EDAstro's CSVs"; this file tested the 1.4.8 dev archive that replaced, now gone). The
 * carriers and the codex file are checked by a HEAD against the validators kept with the file here; every source is
 * asked once at launch, and the header's data icon counts what is due.
 */
import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DATA_DOWNLOAD_KEYS } from "../src/shared/dataDownloads.js";
import { checkDataAtLaunch, dataDownloadRows, dataDue, resetDataDownloads } from "../src/server/dataDownloads.js";
import {
  EDASTRO_HEAD_EVERY_MS,
  EDASTRO_HEAD_URLS,
  edastroFileIsNewer,
  edastroSourceFile,
  probeEdastroFiles,
  resetEdastroFreshness,
} from "../src/server/edastroFreshness.js";
import { resetNspMemo, resolveNspCachePath } from "../src/server/edastroNsp.js";

const prevDir = process.env.EDEXO_USER_DATA_DIR;
let root = "";
beforeAll(() => {
  process.env.EDEXO_USER_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), "edexo-edastro-direct-"));
  root = mkdtempSync(path.join(os.tmpdir(), "edexo-edastro-direct-root-"));
});
afterAll(() => {
  if (prevDir == null) delete process.env.EDEXO_USER_DATA_DIR;
  else process.env.EDEXO_USER_DATA_DIR = prevDir;
});
beforeEach(() => {
  resetEdastroFreshness();
  resetDataDownloads();
  resetNspMemo();
});

const LM = "Wed, 16 Dec 2026 06:07:30 GMT";

/** A fetch that answers EDAstro's HEADs with the given validators and everything else with 404; it counts the asks. */
function fakeFetch(heads: Partial<Record<keyof typeof EDASTRO_HEAD_URLS, { etag?: string; lastModified?: string; bytes?: number }>>) {
  const asked: { url: string; method: string; ua: string | null }[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    asked.push({ url, method, ua: new Headers(init?.headers).get("User-Agent") });
    const key = (Object.keys(EDASTRO_HEAD_URLS) as (keyof typeof EDASTRO_HEAD_URLS)[]).find((k) => EDASTRO_HEAD_URLS[k] === url);
    const h = key ? heads[key] : undefined;
    if (!h || method !== "HEAD") return new Response("no", { status: 404 });
    const headers = new Headers();
    if (h.etag) headers.set("etag", h.etag);
    if (h.lastModified) headers.set("last-modified", h.lastModified);
    if (h.bytes) headers.set("content-length", String(h.bytes));
    return new Response(null, { status: 200, headers });
  }) as typeof fetch;
  return { impl, asked };
}

/** A stellar phenomena file here (the codex download's output), fetched three days ago with this ETag. */
function nspHere(etag: string | null): void {
  const fetchedAtMs = Date.now() - 3 * 86_400_000;
  const file = {
    formatVersion: 1,
    filterVersion: 4,
    fetchedAtMs,
    etag,
    sourceBytes: null,
    rows: [["$Codex_Ent_Standard_Ammonia_Worlds_Name;", "Ammonia world", "Sol", 10477373803, 0, 0, 0]],
    bioRegionIds: [],
  };
  const p = resolveNspCachePath();
  writeFileSync(p, JSON.stringify(file));
  const t = new Date(Date.now() - 1000 * Math.random() - 5000); // a fresh mtime each write, so the memo reads it again
  utimesSync(p, t, t);
  resetNspMemo();
}

describe("no archive: EDAstro's files come from EDAstro", () => {
  it("has no archive row, and the EDAstro rows say EDAstro is their source", () => {
    expect((DATA_DOWNLOAD_KEYS as readonly string[]).includes("edastroArchive")).toBe(false);
    const rows = dataDownloadRows({ root, broadcast: () => undefined, fetchRecords: async () => ({}) });
    expect(rows.filter((r) => r.source === "edastro").map((r) => r.key)).toEqual(["carriers", "poi", "nsp", "records"]);
  });
});

describe("EDAstro's validators", () => {
  it("asks each file once per half hour, by HEAD with the app's User-Agent", async () => {
    const f = fakeFetch({ carriers: { etag: '"a1"', lastModified: LM, bytes: 21_750_771 }, nsp: { etag: '"n1"', lastModified: LM } });
    const now = Date.now();
    await probeEdastroFiles(f.impl, now);
    expect(f.asked.map((a) => a.method)).toEqual(["HEAD", "HEAD"]);
    expect(f.asked.every((a) => a.ua?.startsWith("ED-Exo-Compare/"))).toBe(true);
    expect(edastroSourceFile("carriers")).toMatchObject({ etag: '"a1"', lastModified: LM, bytes: 21_750_771 });
    await probeEdastroFiles(f.impl, now + EDASTRO_HEAD_EVERY_MS - 1);
    expect(f.asked).toHaveLength(2);
    await probeEdastroFiles(f.impl, now + EDASTRO_HEAD_EVERY_MS);
    expect(f.asked).toHaveLength(4);
  });

  it("keeps the last answer when EDAstro cannot be reached", async () => {
    await probeEdastroFiles(fakeFetch({ nsp: { etag: '"n1"' } }).impl, 0);
    await probeEdastroFiles(fakeFetch({}).impl, EDASTRO_HEAD_EVERY_MS);
    expect(edastroSourceFile("nsp")?.etag).toBe('"n1"');
  });

  it("compares by ETag first (weak and strong alike), else by Last-Modified, else by the fetch time", async () => {
    expect(edastroFileIsNewer("nsp", { etag: '"n1"' })).toBeNull(); // nothing asked yet
    await probeEdastroFiles(fakeFetch({ nsp: { etag: 'W/"n1"', lastModified: LM } }).impl, 0);
    expect(edastroFileIsNewer("nsp", { etag: '"n1"' })).toBe(false);
    expect(edastroFileIsNewer("nsp", { etag: '"n0"' })).toBe(true);
    expect(edastroFileIsNewer("nsp", { lastModified: "Tue, 15 Dec 2026 06:00:00 GMT" })).toBe(true);
    expect(edastroFileIsNewer("nsp", { lastModified: LM })).toBe(false);
    expect(edastroFileIsNewer("nsp", { fetchedAtMs: Date.parse(LM) + 60_000 })).toBe(false);
    expect(edastroFileIsNewer("nsp", { fetchedAtMs: Date.parse(LM) - 60_000 })).toBe(true);
    expect(edastroFileIsNewer("nsp", {})).toBeNull();
  });
});

describe("the stellar phenomena row against EDAstro's codex file", () => {
  it("is current while EDAstro's ETag is the one here, and due (with its date) once EDAstro's changes", async () => {
    nspHere('"n1"');
    await probeEdastroFiles(fakeFetch({ nsp: { etag: '"n1"', lastModified: LM, bytes: 895_707_337 } }).impl, 0);
    let nsp = dataDownloadRows({ root, broadcast: () => undefined }).find((r) => r.key === "nsp")!;
    expect(nsp.state).toBe("current");
    expect(nsp.latest).toBe("EDAstro's file of 2026-12-16");
    expect(nsp.bytes).toBe(895_707_337);
    expect(dataDue({ root, broadcast: () => undefined }).due).toBe(0);

    resetEdastroFreshness();
    await probeEdastroFiles(fakeFetch({ nsp: { etag: '"n2"', lastModified: LM } }).impl, 0);
    nsp = dataDownloadRows({ root, broadcast: () => undefined }).find((r) => r.key === "nsp")!;
    expect(nsp.state).toBe("update");
    expect(dataDue({ root, broadcast: () => undefined })).toEqual({ due: 1, labels: ["Stellar phenomena (codex)"] });
  });

  it("falls back on the file's age when EDAstro was not asked (more than a day: due)", () => {
    nspHere('"n1"');
    const nsp = dataDownloadRows({ root, broadcast: () => undefined }).find((r) => r.key === "nsp")!;
    expect(nsp.state).toBe("update");
    expect(nsp.latest).toBe("EDAstro rebuilds it about daily");
  });
});

describe("the launch check", () => {
  it("asks every source once per run, however often the icon asks", async () => {
    const f = fakeFetch({ nsp: { etag: '"n1"' }, carriers: { etag: '"c1"' } });
    await Promise.all([checkDataAtLaunch(f.impl), checkDataAtLaunch(f.impl)]);
    const edastro = Object.values(EDASTRO_HEAD_URLS) as string[];
    const heads = f.asked.filter((a) => a.method === "HEAD" && edastro.includes(a.url)).length;
    const all = f.asked.length;
    expect(heads).toBe(2);
    await checkDataAtLaunch(f.impl);
    expect(f.asked).toHaveLength(all);
  });
});
