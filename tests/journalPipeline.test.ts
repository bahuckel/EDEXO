/**
 * The journal pipeline over real files: which starts read every log again, and how the history read anew beside the app
 * after an update takes the old one's place without a live line lost or applied twice.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { serialize } from "node:v8";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { GameStateStore } from "../src/server/gameState.js";
import { unpackPayload, type JournalMergeMetaFile } from "../src/server/journalMergeCache.js";
import { encodeJournalMergeCache } from "../src/server/journalMergeCacheEncoding.js";
import { JOURNAL_MERGE_CACHE_FORMAT, OLDEST_FORMAT_TO_OPEN, type JournalMergeCachePayload } from "../src/server/journalMergePayload.js";
import { createJournalPipeline } from "../src/server/journalPipeline.js";
import type { JournalLine } from "../src/shared/types.js";

const built = mkdtempSync(path.join(tmpdir(), "edexo-rebuild-worker-"));
const worker = path.join(built, "journal-rebuild.cjs");
const brokenWorker = path.join(built, "broken.cjs");
/** The same worker, not beginning before the test says so. */
const waitingWorker = path.join(built, "waiting.cjs");
const go = path.join(built, "go");
beforeAll(async () => {
  // As the app has it (scripts/bundle.mjs).
  await build({ entryPoints: ["src/server/journalRebuildWorker.ts"], bundle: true, platform: "node", format: "cjs", outfile: worker });
  writeFileSync(brokenWorker, 'throw new Error("no such luck");');
  const wait = `const t = setInterval(() => { if (require("fs").existsSync(${JSON.stringify(go)})) { clearInterval(t); require("./journal-rebuild.cjs"); } }, 5);`;
  writeFileSync(waitingWorker, wait);
  return () => rmSync(built, { recursive: true, force: true });
});

let root: string;
let jdir: string;
const prevDir = process.env.EDEXO_USER_DATA_DIR;
const open: { close(): Promise<void> }[] = [];
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "edexo-pipeline-"));
  jdir = path.join(root, "journals");
  mkdirSync(jdir);
  mkdirSync(path.join(root, "project"));
  process.env.EDEXO_USER_DATA_DIR = path.join(root, "userdata");
});
afterEach(async () => {
  for (const p of open.splice(0)) await p.close();
  rmSync(go, { force: true });
  if (prevDir === undefined) delete process.env.EDEXO_USER_DATA_DIR;
  else process.env.EDEXO_USER_DATA_DIR = prevDir;
  rmSync(root, { recursive: true, force: true });
});

const log = (day: string) => path.join(jdir, `Journal.2026-09-${day}T010000.01.log`);
const line = (event: string, rest: string) => `{ "timestamp":"2026-09-01T02:00:00Z", "event":"${event}", ${rest} }\r\n`;
const jump = (n: number) => line("FSDJump", `"StarSystem":"Pipeline Test ${n}", "SystemAddress":${n}, "StarPos":[${n}.0,0.0,0.0]`);
/** A sale of system 1's data: applied twice, or not at all, the system's credits say so. */
const sale = (credits: number) => line("SellExplorationData", `"Systems":[ "Pipeline Test 1" ], "BaseValue":${credits}, "Bonus":0, "TotalEarnings":${credits}`);
const soldOf = (s: GameStateStore) => s.soldExplorationBySystem.get(1)?.credits ?? 0;

/** One start of the app over the folder: its store, the lines its live tail gave, and how the boot went. */
async function start(rebuildWorker: string | null = null) {
  const store = new GameStateStore();
  const live: JournalLine[] = [];
  let exchanged = 0;
  /** What the store held each time the records of the notices were forgotten. */
  const forgotten: number[] = [];
  const pipeline = createJournalPipeline({
    store,
    projectRoot: path.join(root, "project"),
    quietConsole: true,
    getJournalDir: () => jdir,
    getJournalListFilterOpts: () => ({ minFileStartUtcMs: null }),
    createLiveJournalLine: () => (l) => {
      live.push(l);
      store.applyLive(l);
    },
    notices: { invalidate: () => void forgotten.push(store.visitedSystems.size) },
    unknownExobio: { offer: () => {} },
    pushFlush: () => {},
    refreshLiveHudFromJournalDir: () => {},
    primeEddnFromNewestJournal: async () => {},
    onHistoryExchanged: () => void exchanged++,
    rebuildWorker,
  });
  open.push(pipeline);
  store.journalPollMs = 250;
  await pipeline.restart();
  const close = async () => {
    open.splice(open.indexOf(pipeline), 1);
    await pipeline.close();
  };
  return { store, live, pipeline, close, exchanged: () => exchanged, forgotten, path: () => pipeline.lastBoot()!.path };
}

const cacheFile = (name: string) => path.join(root, "userdata", ".edexo-cache", `journal-merge.${name}`);
const savedMeta = () => JSON.parse(readFileSync(cacheFile("meta.json"), "utf8")) as JournalMergeMetaFile;

/** The saved copy becomes an older version's, with `change` made to what it holds. */
async function makeOld(change: (p: JournalMergeCachePayload) => void, format = JOURNAL_MERGE_CACHE_FORMAT - 1) {
  const payload = (await unpackPayload(readFileSync(cacheFile("payload.v8gz"))))!;
  payload.format = format;
  change(payload);
  writeFileSync(cacheFile("payload.v8gz"), gzipSync(serialize(encodeJournalMergeCache(payload))));
  writeFileSync(cacheFile("meta.json"), JSON.stringify({ ...savedMeta(), payloadFormat: format }));
}

/** Two logs read once and saved, the copy then an older version's that lacks system 2. */
async function updatedApp() {
  writeFileSync(log("01"), jump(1) + sale(100));
  writeFileSync(log("02"), jump(2) + sale(1_000));
  await (await start()).close();
  await makeOld((p) => (p.visitedSystems = p.visitedSystems.filter(([a]) => a !== 2)));
}

const soon = { timeout: 15_000, interval: 5 };

describe("which starts read every log again", () => {
  it("only the first one, though an older log ends in a line the game never finished", async () => {
    writeFileSync(log("01"), jump(1) + '{ "timestamp":"2026-09-01T03:00:00Z", "event":"FSDJ');
    writeFileSync(log("02"), jump(2));
    expect((await start()).path()).toBe("full read");
    const second = await start();
    expect(second.path()).toBe("cache");
    expect([...second.store.visitedSystems.keys()]).toEqual([1, 2]);
  });

  it("and each reading, from the cache too, is a history of its own: what was worked out during it is forgotten", async () => {
    writeFileSync(log("01"), jump(1));
    writeFileSync(log("02"), jump(2));
    expect((await start()).forgotten).toEqual([0, 2]);
    const { store, pipeline, forgotten, path: how } = await start();
    const before = store.historyRevision;
    await pipeline.restart();
    expect(how()).toBe("cache");
    expect(store.historyRevision).toBe(before + 1);
    expect(forgotten).toEqual([0, 2, 0, 2]);
  });

  it("nor once such a log is no longer the newest", async () => {
    writeFileSync(log("01"), jump(1) + "\0\0\0\0");
    await start();
    writeFileSync(log("02"), jump(2) + jump(3).repeat(12_000));
    expect((await start()).path()).toBe("cache");
    appendFileSync(log("02"), jump(4));
    const third = await start();
    expect(third.path()).toBe("cache");
    expect([...third.store.visitedSystems.keys()]).toEqual([1, 2, 3, 4]);
  });

  it("the first after an update, where there is no worker to do it beside the app", async () => {
    await updatedApp();
    const app = await start(null);
    expect(app.path()).toBe("full read");
    expect([...app.store.visitedSystems.keys()]).toEqual([1, 2]);
  });

  it("and with a copy too old to open", async () => {
    await updatedApp();
    await makeOld(() => {}, OLDEST_FORMAT_TO_OPEN - 1);
    expect((await start(worker)).path()).toBe("full read");
  });
});

describe("a copy that does not fit the store", () => {
  it.each([null, "worker"])("is passed over for a full read (%s)", async (w) => {
    await updatedApp();
    await makeOld((p) => (p.fssBodySignalsBodyKeys = 5 as never));
    const app = await start(w && worker);
    expect(app.path()).toBe("full read");
    expect([...app.store.visitedSystems.keys()]).toEqual([1, 2]);
    expect(app.pipeline.rebuilding()).toBe(false);
    expect((await start(worker)).path()).toBe("cache");
  });
});

describe("after an update", () => {
  it("opens with the old copy, then holds what reading every log gives, and saves that", async () => {
    await updatedApp();
    const app = await start(worker);
    expect(app.path()).toBe("the last version's cache");
    expect([...app.store.visitedSystems.keys()]).toEqual([1]);
    expect(app.pipeline.rebuilding()).toBe(true);
    // Not yet read again, the old copy stays the saved one: a start now would do the same.
    expect(savedMeta().payloadFormat).toBe(JOURNAL_MERGE_CACHE_FORMAT - 1);
    await expect.poll(() => app.exchanged(), soon).toBe(1);
    expect([...app.store.visitedSystems.keys()]).toEqual([1, 2]);
    expect(soldOf(app.store)).toBe(1_100);
    expect(app.pipeline.rebuilding()).toBe(false);
    await expect.poll(() => savedMeta().payloadFormat, soon).toBe(JOURNAL_MERGE_CACHE_FORMAT);
    await app.close();
    const next = await start(worker);
    expect(next.path()).toBe("cache");
    expect(next.store.serializeJournalMergePayload()).toEqual(app.store.serializeJournalMergePayload());
  });

  it("counts each line written meanwhile once, in the history and in the live tail", async () => {
    await updatedApp();
    const app = await start(worker);
    let written = 0;
    let credits = 1_100;
    // Before, during and after the exchange, some in two pieces as the game's own writes can come.
    while (written < 40 || app.exchanged() === 0) {
      const l = sale(++written * 7);
      credits += written * 7;
      const cut = [l.length, 30, l.length - 2][written % 3]!;
      appendFileSync(log("02"), l.slice(0, cut));
      await new Promise((r) => setTimeout(r, 12));
      appendFileSync(log("02"), l.slice(cut));
    }
    await expect.poll(() => app.live.length, soon).toBe(written);
    expect(app.live.map((l) => l.TotalEarnings)).toEqual(Array.from({ length: written }, (_, i) => (i + 1) * 7));
    expect(soldOf(app.store)).toBe(credits);
    await app.close();
    const next = await start(worker);
    expect([next.path(), soldOf(next.store)]).toEqual(["cache", credits]);
  });

  it("keeps what the live tail applied before the exchange, and what it had only half of", async () => {
    await updatedApp();
    const app = await start(waitingWorker);
    const half = sale(30);
    appendFileSync(log("02"), sale(5) + jump(4) + half.slice(0, 40));
    await expect.poll(() => app.live.length, soon).toBe(2);
    expect(soldOf(app.store)).toBe(1_105);
    writeFileSync(go, "");
    await expect.poll(() => app.exchanged(), soon).toBe(1);
    expect([soldOf(app.store), [...app.store.visitedSystems.keys()]]).toEqual([1_105, [1, 2, 4]]);
    appendFileSync(log("02"), half.slice(40));
    await expect.poll(() => soldOf(app.store), soon).toBe(1_135);
    expect(app.live).toHaveLength(3);
  });

  it("goes on through a new session of the game", async () => {
    await updatedApp();
    const app = await start(waitingWorker);
    appendFileSync(log("02"), sale(5));
    writeFileSync(log("03"), jump(3) + sale(50));
    await expect.poll(() => app.store.visitedSystems.has(3), soon).toBe(true);
    expect(app.pipeline.rebuilding()).toBe(true);
    writeFileSync(go, "");
    await expect.poll(() => app.exchanged(), soon).toBe(1);
    appendFileSync(log("03"), sale(500));
    await expect.poll(() => soldOf(app.store), soon).toBe(1_655);
    expect([...app.store.visitedSystems.keys()]).toEqual([1, 2, 3]);
  });

  it("leaves what is on show and under way as it is", async () => {
    await updatedApp();
    const app = await start(worker);
    app.store.setViewingSystemAddress(1);
    app.store.uiSelectedBodyKey = "1:4";
    app.store.footSessionBodyKey = "1:4";
    app.store.edsmExplorationByKey.set("1:4", { bodyName: "Pipeline Test 1 4" } as never);
    app.store.applyStatusDestination({ systemAddress: 77, bodyId: 0, name: "Hypuae Aim XY-Z d1-5" });
    const boxels = app.store.boxelsRevision;
    await expect.poll(() => app.exchanged(), soon).toBe(1);
    expect([app.store.viewingSystemAddress, app.store.uiSelectedBodyKey, app.store.footSessionBodyKey]).toEqual([1, "1:4", "1:4"]);
    expect([...app.store.edsmExplorationByKey.keys()]).toEqual(["1:4"]);
    expect([...app.store.targetedSystems.keys()]).toEqual([77]);
    // An open Boxels screen reads its lists again.
    expect(app.store.boxelsRevision).toBeGreaterThan(boxels);
  });

  it("reads the logs itself when the worker fails", async () => {
    await updatedApp();
    const app = await start(brokenWorker);
    expect(app.path()).toBe("the last version's cache");
    await expect.poll(() => app.path(), soon).toBe("full read");
    // Told, so nothing of the history counts as news.
    expect(app.exchanged()).toBe(1);
    expect([...app.store.visitedSystems.keys()]).toEqual([1, 2]);
    appendFileSync(log("02"), sale(9));
    await expect.poll(() => soldOf(app.store), soon).toBe(1_109);
  });

  it("leaves the saved copy alone when every log was read here before the worker was done", async () => {
    await updatedApp();
    const app = await start(waitingWorker);
    // An older log is gone: the copy does not fit the logs any more.
    rmSync(log("01"));
    writeFileSync(log("03"), jump(3));
    await expect.poll(() => app.path(), soon).toBe("full read");
    const saved = savedMeta();
    expect(saved.files.map((f) => f.size)).toEqual([statSync(log("02")).size, statSync(log("03")).size]);
    writeFileSync(go, "");
    await new Promise((r) => setTimeout(r, 400));
    expect(savedMeta()).toEqual(saved);
    expect([...app.store.visitedSystems.keys()]).toEqual([2, 3]);
  });

  it("writes none of the app's files from the worker", async () => {
    const ship = (s: string) => line("Loadout", `"Ship":"${s}", "ShipID":1, "Modules":[]`);
    await updatedApp();
    const dir = path.join(root, "userdata");
    const app = await start(worker);
    const files = () =>
      readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && !f.parentPath.includes(".edexo-cache"))
        .map((f) => `${f.name} ${statSync(path.join(f.parentPath, f.name)).mtimeMs}`);
    const before = files();
    await expect.poll(() => app.exchanged(), soon).toBe(1);
    expect(files()).toEqual(before);
    appendFileSync(log("02"), ship("sidewinder"));
    await expect.poll(() => files().some((f) => f.startsWith("edexo-eye-height.json")), soon).toBe(true);
  });
});
