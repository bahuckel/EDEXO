/** The senders as the app wires them (communityUploads.ts): a session's second journal file, and the Legacy galaxy. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCommunityUploads } from "../src/server/communityUploads.js";
import type { GameStateStore } from "../src/server/gameState.js";
import type { JournalLine } from "../src/shared/types.js";

let dir: string;
let posts: { url: string; body: { message?: unknown; rawEvent?: unknown } }[];
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-uploads-"));
  posts = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") posts.push({ url: String(url), body: JSON.parse(String(init.body)) as (typeof posts)[number]["body"] });
    return new Response("[]", { status: 200 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

const uploads = (store: object, journal: string | null = null) =>
  createCommunityUploads({
    store: { commanderName: "Tester", recordEddnUploadResult() {}, recordCanonnUploadResult() {}, ...store } as unknown as GameStateStore,
    push: () => {},
    getJournalDir: () => dir,
    getJournalPath: () => journal,
    giants: { scans: { rows: () => new Map(), markSent: () => {} }, scanOf: () => null, verdictOf: () => null },
  });
const line = (event: string, rest = {}) => ({ timestamp: "2026-12-20T10:00:00Z", event, ...rest }) as unknown as JournalLine;
const write = (name: string, lines: JournalLine[]) => {
  const file = path.join(dir, name);
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return file;
};
const SCAN = line("Scan", { ScanType: "Detailed", StarSystem: "Test Reach AB-C d1-5", SystemAddress: 1234567, BodyName: "Test Reach AB-C d1-5 2", BodyID: 2 });

it("goes on sending when a long session goes on in a second journal", async () => {
  write("Journal.2026-12-20T090000.01.log", [
    line("Fileheader", { part: 1, gameversion: "4.3.0.1", build: "r1" }),
    line("Commander", { FID: "F1", Name: "Tester" }),
    line("LoadGame", { FID: "F1", Commander: "Tester", Odyssey: true, gameversion: "4.3.0.1", build: "r1" }),
    line("FSDJump", { StarSystem: "Test Reach AB-C d1-5", SystemAddress: 1234567, StarPos: [1, 2, 3] }),
    line("Continued", { Part: 2 }),
  ]);
  const second = write("Journal.2026-12-20T090000.02.log", [line("Fileheader", { part: 2, gameversion: "4.3.0.1", build: "r1" }), line("Music")]);
  const up = uploads({ eddnUploadEnabled: true }, second);
  await up.primeEddnFromNewestJournal();
  expect(up.inaraUploader.session).toMatchObject({ fid: "F1", commander: "Tester", system: "Test Reach AB-C d1-5" });
  up.eddnUploader.offer(SCAN);
  await up.eddnUploader.idle();
  expect(posts.map((p) => p.body.message)).toMatchObject([{ event: "Scan", StarPos: [1, 2, 3], odyssey: true }]);
});

it.each([
  ["the Legacy galaxy", "3.8.0.407", 0],
  ["a beta", "4.3.0.1 beta", 0],
  ["the live galaxy", "4.3.0.1", 1],
])("sends Canonn what is scanned in %s: %s, %i", async (_what, gameversion, sent) => {
  const up = uploads({ canonnUploadEnabled: true, currentSystem: "Test Reach AB-C d1-5", currentSystemAddress: null });
  up.eddnUploader.offer(line("Fileheader", { part: 1, gameversion, build: "r1" }));
  up.canonnUploader.offer(line("ScanOrganic", { ScanType: "Log" }));
  await up.canonnUploader.idle();
  expect(posts).toHaveLength(sent);
});
