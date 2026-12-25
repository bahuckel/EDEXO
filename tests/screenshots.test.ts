/**
 * Screenshots (plan-1.4.8 item 14): the BMP writer and file names (client/screenshotEncode.ts), the server's files
 * and journal matching (screenshotFiles.ts), and the key -> game shot -> launcher hand-over (electron/screenshots.cjs).
 */
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bmpBytes, cleanFormat, outputName, sizeText } from "../src/client/screenshotEncode.js";
import { createShotIndex, freeName, journalStartFromName, listImages, pictureFile, saveImage, shotEventsIn } from "../src/server/screenshotFiles.js";

const require = createRequire(import.meta.url);
type Shots = {
  take: (done: (r: { ok: boolean; error?: string }) => void) => void;
  setPrefs: (p: { highRes?: boolean; convertF10?: boolean; gameDir?: string }) => unknown;
  dispose: () => void;
};
const { createScreenshots, SHOT } = require("../electron/screenshots.cjs") as {
  createScreenshots: (deps: Record<string, unknown>) => Shots;
  SHOT: RegExp;
};

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-shots-"));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe("the BMP writer", () => {
  it("writes 24-bit bottom-up rows padded to 4 bytes, blue-green-red", () => {
    // 3 x 2: top row red, green, blue; bottom row white, black, grey
    const px = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255, 128, 128, 128, 255];
    const b = bmpBytes({ width: 3, height: 2, data: new Uint8Array(px) });
    const v = new DataView(b.buffer);
    expect(String.fromCharCode(b[0]!, b[1]!)).toBe("BM");
    expect(v.getUint32(2, true)).toBe(54 + 12 * 2);
    expect(b.length).toBe(78);
    expect(v.getInt32(18, true)).toBe(3);
    expect(v.getInt32(22, true)).toBe(2);
    expect(v.getUint16(28, true)).toBe(24);
    // first row in the file = the bottom row: white, black, grey, then 3 bytes of padding
    expect([...b.slice(54, 66)]).toEqual([255, 255, 255, 0, 0, 0, 128, 128, 128, 0, 0, 0]);
    // then the top row: red, green, blue as B G R
    expect([...b.slice(66, 75)]).toEqual([0, 0, 255, 0, 255, 0, 255, 0, 0]);
  });
});

describe("file names", () => {
  const at = new Date(2026, 11, 17, 0, 52, 7).getTime();
  it("fills the pattern, the body without its system's name in front", () => {
    expect(outputName("{system} {body} {date} {time}", { orig: "Screenshot_0106.bmp", mtimeMs: at, system: "Leamuae BA-A f389", body: "Leamuae BA-A f389 A" }, "jpg")).toBe(
      "Leamuae BA-A f389 A 2026-12-17 00-52-07.jpg",
    );
    expect(outputName("{orig}-{n}", { orig: "Screenshot_0106.bmp", mtimeMs: at }, "webp-lossless")).toBe("Screenshot_0106-0106.webp");
    // the main star of a one-star system is named as the system: said once
    expect(outputName("{system} {body}", { orig: "s.bmp", mtimeMs: at, system: "Leamuae BA-A f2298", body: "Leamuae BA-A f2298" }, "jpg")).toBe("Leamuae BA-A f2298.jpg");
  });
  it("drops a token with nothing in it and its separators; never a name Windows refuses", () => {
    expect(outputName("{system} - {body} - {date}", { orig: "Screenshot_0001.bmp", mtimeMs: at }, "png")).toBe("2026-12-17.png");
    expect(outputName("{system}", { orig: "Screenshot_0001.bmp", mtimeMs: at }, "png")).toBe("Screenshot_0001.png");
    expect(outputName("{system}", { orig: "x.bmp", mtimeMs: at, system: 'A:B/C*?"<>|' }, "bmp")).toBe("A_B_C.bmp");
  });
  it("knows its formats and sizes", () => {
    expect(cleanFormat("webp")).toBe("webp");
    expect(cleanFormat("gif")).toBe("jpg");
    expect(sizeText(5_100_000)).toBe("5.1 MB");
    expect(sizeText(1_830_000_000)).toBe("1.83 GB");
  });
});

describe("the server's files", () => {
  it("lists pictures newest first, saves beside a file of the same name, dated as the source", () => {
    writeFileSync(path.join(dir, "a.bmp"), "aa");
    writeFileSync(path.join(dir, "notes.txt"), "no");
    writeFileSync(path.join(dir, "b.png"), "bbb");
    const l = listImages(dir);
    expect(l.ok && l.files.map((f) => f.name).sort()).toEqual(["a.bmp", "b.png"]);
    expect(listImages("relative")).toMatchObject({ ok: false });

    const when = new Date(2026, 0, 2, 3, 4, 5).getTime();
    const first = saveImage(path.join(dir, "out", "shot.jpg"), Buffer.from("one"), when, false);
    const second = saveImage(path.join(dir, "out", "shot.jpg"), Buffer.from("two"), when, false);
    expect(path.basename(first)).toBe("shot.jpg");
    expect(path.basename(second)).toBe("shot (2).jpg");
    expect(readFileSync(first, "utf8")).toBe("one");
    expect(Math.abs(statSync(second).mtimeMs - when)).toBeLessThan(1000);
    expect(freeName(path.join(dir, "x.jpg"), (f) => !f.endsWith("(4).jpg"))).toBe(path.join(dir, "x (4).jpg"));
  });

  it("takes only absolute picture paths", () => {
    expect(pictureFile(path.join(dir, "a.webp"))).toBe(path.join(dir, "a.webp"));
    expect(pictureFile("a.jpg")).toBeNull();
    expect(pictureFile(path.join(dir, "a.exe"))).toBeNull();
    expect(pictureFile(42)).toBeNull();
  });

  it("matches a journal Screenshot to a file by name and time, not by a re-used name", () => {
    const line = (t: string, f: string, sys: string) =>
      JSON.stringify({ timestamp: t, event: "Screenshot", Filename: `\\ED_Pictures\\${f}`, Width: 3440, Height: 1440, System: sys, Body: `${sys} A` });
    writeFileSync(
      path.join(dir, "Journal.2026-12-01T000000.01.log"),
      [line("2026-12-01T10:00:00Z", "Screenshot_0001.bmp", "Old System"), '{"event":"Scan"}', ""].join("\n"),
    );
    writeFileSync(path.join(dir, "Journal.2026-12-17T000000.01.log"), line("2026-12-17T00:52:07Z", "Screenshot_0001.bmp", "New System") + "\n");
    expect(shotEventsIn(readFileSync(path.join(dir, "Journal.2026-12-17T000000.01.log"), "utf8"))).toHaveLength(1);
    const idx = createShotIndex();
    expect(idx.find(dir, "Screenshot_0001.bmp", Date.parse("2026-12-17T00:52:09Z"))?.system).toBe("New System");
    expect(idx.find(dir, "Screenshot_0001.bmp", Date.parse("2026-12-01T10:01:00Z"))?.system).toBe("Old System");
    expect(idx.find(dir, "Screenshot_0001.bmp", Date.parse("2026-12-10T10:00:00Z"))).toBeNull();
  });

  it("reads only the journals that can hold a shot of that time (review 2026-12-18)", () => {
    expect(journalStartFromName("Journal.2026-12-17T005207.01.log")).toBe(Date.parse("2026-12-17T00:52:07Z"));
    expect(journalStartFromName("Journal.190101120000.01.log")).toBe(Date.parse("2019-01-01T12:00:00Z"));
    expect(journalStartFromName("Journal.weird.log")).toBeNaN();
    // A journal last written before the shot cannot hold it: not read for a shot weeks later.
    const old = path.join(dir, "Journal.2026-11-01T000000.01.log");
    const shot = { timestamp: "2026-11-01T10:00:00Z", event: "Screenshot", Filename: "\\ED_Pictures\\Screenshot_0002.bmp", System: "Gone" };
    writeFileSync(old, JSON.stringify(shot) + "\n");
    utimesSync(old, new Date("2026-11-01T11:00:00Z"), new Date("2026-11-01T11:00:00Z"));
    const idx = createShotIndex();
    expect(idx.find(dir, "Screenshot_0002.bmp", Date.parse("2026-12-05T10:00:00Z"))).toBeNull();
    expect(idx.find(dir, "Screenshot_0002.bmp", Date.parse("2026-11-01T10:00:30Z"))?.system).toBe("Gone");
  });
});

describe("the key's shot (electron/screenshots.cjs)", () => {
  function fakeFs(files: Map<string, { size: number; mtimeMs: number }>) {
    const watchers: ((ev: string, name: string) => void)[] = [];
    return {
      watchers,
      fs: {
        watch: (_d: string, cb: (ev: string, name: string) => void) => {
          watchers.push(cb);
          const w = new EventEmitter() as EventEmitter & { close: () => void };
          w.close = () => {};
          return w;
        },
        statSync: (f: string) => {
          const st = files.get(path.basename(f));
          if (!st) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
          return st;
        },
        existsSync: () => true,
      },
    };
  }

  it("presses F10 (Alt+F10 for high resolution), then hands over the BMP written after the press once its size holds", () => {
    vi.useFakeTimers();
    let t = 1_000_000;
    const files = new Map([["Screenshot_0005.bmp", { size: 10, mtimeMs: 1 }]]); // an old shot, same folder
    const f = fakeFs(files);
    const sent: { name: string; ours: boolean }[] = [];
    const runs: string[][] = [];
    const sh = createScreenshots({
      picturesDir: dir,
      send: (s: { name: string; ours: boolean }) => sent.push(s),
      now: () => t,
      fs: f.fs as never,
      platform: "win32",
      resourcesPath: dir,
      run: (_exe: string, args: string[], done: (e: Error | null) => void) => {
        runs.push(args);
        done(null);
      },
    });
    // the helper: found under resourcesPath/edexo
    mkdirSync(path.join(dir, "edexo"), { recursive: true });
    writeFileSync(path.join(dir, "edexo", "edexo-sendkey.exe"), "");
    const results: { ok: boolean }[] = [];
    sh.take((r: { ok: boolean }) => results.push(r));
    expect(results).toEqual([{ ok: true }]);
    expect(runs).toEqual([["44"]]);

    // the game re-writes an old name: still a new shot, by its write time
    files.set("Screenshot_0005.bmp", { size: 100, mtimeMs: t + 300 });
    f.watchers[0]!("change", "Screenshot_0005.bmp");
    vi.advanceTimersByTime(500); // size seen 100
    files.set("Screenshot_0005.bmp", { size: 200, mtimeMs: t + 600 });
    vi.advanceTimersByTime(500); // grew: wait again
    vi.advanceTimersByTime(500); // steady
    expect(sent.map((s) => [s.name, s.ours])).toEqual([["Screenshot_0005.bmp", true]]);

    // an F10 shot of his own is left alone unless he asked for those too
    t += 60_000;
    files.set("Screenshot_0006.bmp", { size: 50, mtimeMs: t });
    sh.setPrefs({ convertF10: false });
    expect(f.watchers.length).toBe(1);
    sh.setPrefs({ convertF10: true, highRes: true });
    t += 1000;
    files.set("Screenshot_0007.bmp", { size: 70, mtimeMs: t });
    f.watchers[f.watchers.length - 1]!("rename", "Screenshot_0007.bmp");
    f.watchers[f.watchers.length - 1]!("change", "not-a-shot.txt");
    vi.advanceTimersByTime(1500);
    expect(sent.map((s) => [s.name, s.ours])).toEqual([
      ["Screenshot_0005.bmp", true],
      ["Screenshot_0007.bmp", false],
    ]);
    sh.take(() => {});
    expect(runs.at(-1)).toEqual(["38+44"]);
    sh.dispose();
  });

  it("knows the game's shot names", () => {
    expect(SHOT.test("Screenshot_0001.bmp")).toBe(true);
    expect(SHOT.test("HighResScreenshot_0001.bmp")).toBe(true);
    expect(SHOT.test("Screenshot_0001.jpg")).toBe(false);
  });

  it("says why it cannot press the key off Windows or without the helper", () => {
    const sh = createScreenshots({ picturesDir: dir, send: () => {}, platform: "linux" });
    const r: unknown[] = [];
    sh.take((x: unknown) => r.push(x));
    expect(r).toEqual([{ ok: false, error: "Windows only" }]);
  });
});
