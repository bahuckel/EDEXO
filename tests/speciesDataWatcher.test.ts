import { afterEach, expect, it, vi } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const { loadSpeciesDatabase } = vi.hoisted(() => ({ loadSpeciesDatabase: vi.fn() }));
vi.mock("../src/server/speciesDb.js", () => ({ loadSpeciesDatabase }));
vi.mock("../src/server/speciesCacheReload.js", () => ({ reloadSpeciesDerivedCaches: vi.fn() }));
import { markFolder } from "../src/server/fileMarks.js";
import { createSpeciesDataWatcher } from "../src/server/speciesDataWatcher.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let stop = () => {};
afterEach(() => stop());

it("a species file or photo that was only read reloads nothing; a changed, new or removed one does", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "edexo-species-watch-"));
  const photos = path.join(root, "data", "species", "aleoida", "aleoida_photos");
  mkdirSync(photos, { recursive: true });
  const days = (n: number) => new Date(Date.now() - n * 86_400_000);
  const file = (name: string, text: string, ageDays: number) => {
    const f = path.join(photos, name);
    writeFileSync(f, text);
    utimesSync(f, days(ageDays), days(ageDays));
    return f;
  };
  const photo = file("a.jpg", "photo", 3);
  const other = file("b.jpg", "another photo", 5);
  const watcher = createSpeciesDataWatcher({ projectRoot: root, push: () => {} });
  stop = () => {
    watcher.stop();
    rmSync(root, { recursive: true, force: true });
  };
  watcher.start();
  await sleep(400); // the marks are taken
  loadSpeciesDatabase.mockClear();
  const reloads = async (act: () => void) => {
    act();
    await sleep(700);
    const n = loadSpeciesDatabase.mock.calls.length;
    loadSpeciesDatabase.mockClear();
    return n;
  };
  // Windows notes the time of the read, and tells whoever watches the folder.
  expect(await reloads(() => (readFileSync(photo), readFileSync(other)))).toBe(0);
  expect(await reloads(() => writeFileSync(photo, "PHOTO"))).toBe(1);
  // A copy that keeps an old time of change.
  expect(await reloads(() => (copyFileSync(other, photo), utimesSync(photo, days(5), days(5))))).toBe(1);
  expect(await reloads(() => writeFileSync(path.join(photos, "c.jpg"), "new"))).toBe(1);
  expect(await reloads(() => unlinkSync(path.join(photos, "c.jpg")))).toBe(1);
}, 15_000);

it("more events at once than Windows can name: the whole folder is compared", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "edexo-file-marks-"));
  stop = () => rmSync(root, { recursive: true, force: true });
  mkdirSync(path.join(root, "sub"));
  for (let i = 0; i < 100; i++) writeFileSync(path.join(root, "sub", `${i}.txt`), "x");
  const marks = markFolder(root);
  expect(await marks.changed(null)).toBe(false);
  writeFileSync(path.join(root, "sub", "42.txt"), "xy");
  expect(await Promise.all([marks.changed(null), marks.changed(null)])).toEqual([true, true]);
  expect(await marks.changed(path.join("sub", "42.txt"))).toBe(false);
  unlinkSync(path.join(root, "sub", "7.txt"));
  expect(await marks.changed(null)).toBe(true);
  expect(await marks.changed(null)).toBe(false);
});
