/** The Browser tab opened again while its blocklists are being fetched: the saved engine serves at once. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { createBrowserBlocker, LISTS } = require("../electron/browserBlocker.cjs");

/** Stands in for the built engine: a worker that "parses", and an engine that reads any file. */
const BUNDLE = `
const { isMainThread, parentPort } = require("node:worker_threads");
if (!isMainThread) parentPort.postMessage({ ok: true, bytes: new Uint8Array([1]) });
module.exports = { FiltersEngine: { deserialize: () => ({}) }, hostOf: () => ({ hostname: null, domain: null }) };
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-reopen-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the browser opened again during the lists' refresh", () => {
  it("is ready from the engine it has, and stays so when the new lists are in", async () => {
    const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
    mkdirSync(path.join(dir, "browser", "lists"), { recursive: true });
    for (const l of LISTS) writeFileSync(path.join(dir, "browser", "lists", `${l.key}.txt`), "! a list\n");
    writeFileSync(path.join(dir, "browser", "engine.bin"), Buffer.from([1]));
    writeFileSync(path.join(dir, "browser", "lists.json"), JSON.stringify({ fetchedAt: at, fetched: Object.fromEntries(LISTS.map((l: { key: string }) => [l.key, at])), bytes: 9 }));
    const bundlePath = path.join(dir, "bundle.cjs");
    writeFileSync(bundlePath, BUNDLE);

    let asked = 0;
    let arrive = () => {};
    const arrived = new Promise<void>((r) => (arrive = r));
    const fetch = async () => (asked++, await arrived, new Response("! a newer list\n", { status: 200 }));
    const b = createBrowserBlocker({ dir, bundlePath, fetch, onChange: () => {} });
    expect(await b.ensure()).toBe(true);
    expect(b.status()).toMatchObject({ ready: true, busy: "refresh" });

    b.release();
    expect(b.status().ready).toBe(false);
    expect(await b.ensure()).toBe(true);
    expect(b.status()).toMatchObject({ ready: true, busy: "refresh" });
    expect(asked).toBe(1);

    arrive();
    while (b.status().busy) await new Promise((r) => setTimeout(r, 10));
    expect(b.status().ready).toBe(true);
  });
});
