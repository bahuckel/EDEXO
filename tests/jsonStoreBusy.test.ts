import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { writeJsonAtomic } from "../src/server/colonize/jsonFs.js";

const dir = mkdtempSync(path.join(tmpdir(), "edexo-json-"));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("saves a Colonize store another program has open for a moment", async () => {
  const file = path.join(dir, "store.json");
  writeFileSync(file, "{}");
  // Antivirus or the search indexer: Windows refuses the rename while they read it.
  const fd = openSync(file, "r");
  setTimeout(() => closeSync(fd), 60);
  await writeJsonAtomic(file, { saved: true });
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ saved: true });
  expect(readdirSync(dir)).toEqual(["store.json"]);
});
