/**
 * Screenshots (plan-1.4.8 item 14): the BMP writer and file names (client/screenshotEncode.ts), the server's files
 * and journal matching (screenshotFiles.ts), and the key -> game shot -> launcher hand-over (electron/screenshots.cjs).
 */
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_HOLD_KEY, holdKeyOf } from "../src/client/launcher/holdKey.js";
import { stampCorners } from "../src/client/pictureStamp.js";
import { bmpBytes, cleanFormat, dated, encodePicture, markedFolders, namedFor, outputName, shotLines, sizeText } from "../src/client/screenshotEncode.js";
import { shotPhenomenon, shotSector } from "../src/server/routes/screenshotRoutes.js";
import { createShotIndex, freeName, journalStartFromName, listImages, pictureFile, saveImage, shotEventsIn } from "../src/server/screenshotFiles.js";

const require = createRequire(import.meta.url);
type Shots = {
  take: (done: (r: { ok: boolean; error?: string }) => void) => void;
  setPrefs: (p: { highRes?: boolean; convertF10?: boolean; gameDir?: string; plantKey?: string }) => unknown;
  plantHeld: () => void;
  dispose: () => void;
};
const { createScreenshots, SHOT } = require("../electron/screenshots.cjs") as {
  createScreenshots: (deps: Record<string, unknown>) => Shots;
  SHOT: RegExp;
};
const { createKeyHold, HOLD_KEY } = require("../electron/keyHold.cjs") as {
  createKeyHold: (deps: Record<string, unknown>) => { possible: () => boolean; set: (key: string) => void; gameInFront: () => void; stop: () => void };
  HOLD_KEY: RegExp;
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
  it("says who, when and where under a shot, and only what is wanted and known", () => {
    const all = { commander: true, place: true, time: true, coords: true };
    const shot = { commander: "Jameson", system: "Leamuae BA-A f389", body: "Leamuae BA-A f389 A 1", lat: 12.5, lon: -45.67891, atMs: Date.UTC(2026, 11, 17, 0, 52, 7) };
    expect(shotLines(shot, all)).toEqual(["CMDR Jameson · 2026-12-17 00:52 UTC", "Leamuae BA-A f389 A 1 · 12.5000 / -45.6789"]);
    expect(shotLines({ ...shot, system: "Sol", body: "Earth", lat: null, lon: null }, all)[1]).toBe("Sol · Earth");
    expect(shotLines({ ...shot, body: null, lat: null, lon: null, commander: null }, all)).toEqual(["2026-12-17 00:52 UTC", "Leamuae BA-A f389"]);
    expect(shotLines(shot, { ...all, commander: false, time: false, place: false })).toEqual(["12.5000 / -45.6789"]);
    expect(shotLines(shot, { ...all, coords: false, commander: false })).toEqual(["2026-12-17 00:52 UTC", "Leamuae BA-A f389 A 1"]);
  });
  it("names a plant shot's plant above them, and only a plant shot's", () => {
    const want = { commander: true, place: false, time: false, coords: false };
    const shot = { commander: "Jameson", system: "S", body: "S 1", lat: null, lon: null, atMs: 0, plant: "Bacterium Tela - Green" };
    expect(shotLines(shot, want, true)).toEqual(["Bacterium Tela - Green", "CMDR Jameson"]);
    expect(shotLines(shot, want)).toEqual(["CMDR Jameson"]);
    expect(shotLines({ ...shot, plant: null }, want, true)).toEqual(["CMDR Jameson"]);
    // At a phenomenon every marked shot names it, a plant shot also what was scanned there.
    const nsp = { ...shot, nsp: "Proto-Lagrange Cloud", plant: "Albidum Gourd Mollusc" };
    expect(shotLines(nsp, want)).toEqual(["Proto-Lagrange Cloud", "CMDR Jameson"]);
    expect(shotLines(nsp, want, true)).toEqual(["Proto-Lagrange Cloud · Albidum Gourd Mollusc", "CMDR Jameson"]);
    expect(shotLines({ ...nsp, plant: nsp.nsp }, want, true)).toEqual(["Proto-Lagrange Cloud", "CMDR Jameson"]);
  });
  it("names the file of a plant shot for the place, then its plant, without a date", () => {
    const shot = { commander: null, system: "Leamuae BA-A f389", body: "Leamuae BA-A f389 A 1", lat: null, lon: null, atMs: 0, plant: "Bacterium Tela - Green" };
    expect(namedFor(shot, true, "jpg")).toBe("Leamuae BA-A f389 A 1 - Bacterium Tela - Green.jpg");
    expect(namedFor(shot, false, "jpg")).toBeNull(); // a shot like any other
    expect(namedFor({ ...shot, plant: null }, true, "jpg")).toBeNull();
    expect(namedFor({ ...shot, system: "Sol", body: "Earth" }, true, "png")).toBe("Sol Earth - Bacterium Tela - Green.png");
    expect(namedFor({ ...shot, system: null, body: null, plant: 'A:B "C"' }, true, "webp")).toBe("A_B _C_.webp");
    // At a phenomenon every marked shot has its name; a plant shot what was scanned there.
    const nsp = { ...shot, body: null, nsp: "Proto-Lagrange Cloud", plant: "Albidum Gourd Mollusc" };
    expect(namedFor(nsp, false, "jpg")).toBe("Leamuae BA-A f389 - Proto-Lagrange Cloud.jpg");
    expect(namedFor(nsp, true, "jpg")).toBe("Leamuae BA-A f389 - Albidum Gourd Mollusc.jpg");
    expect(namedFor({ ...nsp, plant: null }, true, "jpg")).toBe("Leamuae BA-A f389 - Proto-Lagrange Cloud.jpg");
  });
  it("puts the time it was taken into a JPEG, and leaves the picture and other formats alone", async () => {
    const jpeg = await sharp({ create: { width: 8, height: 4, channels: 3, background: "#884422" } }).jpeg().toBuffer();
    const at = new Date(2026, 11, 30, 7, 1, 25).getTime();
    const out = Buffer.from(await dated(new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }), at).arrayBuffer());
    const { exif, width, height } = await sharp(out).metadata();
    expect([width, height]).toEqual([8, 4]);
    expect(exif!.toString("latin1")).toContain("2026:12:30 07:01:25\0");
    // As a reader finds it: the one entry of the first directory points to the second, whose one entry is DateTimeOriginal.
    const tiff = exif!.subarray(6);
    const second = tiff.readUInt32LE(tiff.readUInt32LE(4) + 10);
    expect([tiff.readUInt16LE(second), tiff.readUInt16LE(second + 2), tiff.readUInt32LE(second + 6)]).toEqual([1, 0x9003, 20]);
    expect(tiff.toString("latin1", tiff.readUInt32LE(second + 10), tiff.readUInt32LE(second + 10) + 19)).toBe("2026:12:30 07:01:25");
    expect((await sharp(out).raw().toBuffer()).equals(await sharp(jpeg).raw().toBuffer())).toBe(true);
    const png = new Blob(["x"], { type: "image/png" });
    expect(dated(png, at)).toBe(png);
  });
  it("puts the marked ones in a folder of their own, by sector when asked", () => {
    expect(markedFolders(false, "Wregoe")).toEqual(["Marked"]);
    expect(markedFolders(true, "Col 285 Sector")).toEqual(["Marked", "Col 285 Sector"]);
    expect(markedFolders(true, null)).toEqual(["Marked"]);
    expect(markedFolders(true, "..\\a/b. ")).toEqual(["Marked", ".._a_b"]);
    expect(markedFolders(true, "..")).toEqual(["Marked"]);
  });
  it("without the strip: the mark at the bottom left and the lines at the bottom right, on the picture", async () => {
    const urls: string[] = [];
    vi.stubGlobal("document", { documentElement: {} });
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
    vi.stubGlobal(
      "Image",
      class {
        onload = () => {};
        set src(url: string) {
          urls.push(url);
          queueMicrotask(() => this.onload());
        }
      },
    );
    try {
      const drawn: unknown[][] = [];
      const g = {
        canvas: { width: 3440 },
        globalAlpha: 1,
        save: () => {},
        restore: () => {},
        drawImage: (_: unknown, x: number, y: number, w: number) => drawn.push(["mark", g.globalAlpha < 1, x, y + w]),
        strokeText: (l: string) => drawn.push(["edge", l]),
        fillText: (l: string, x: number, y: number) => drawn.push([l, x, y, g.globalAlpha]),
      };
      const strip = await stampCorners(1, ["above", "below"]);
      expect(strip.height).toBe(0);
      strip.draw(g as never, 1440);
      expect(drawn).toEqual([["mark", true, 14, 1426], ["edge", "above"], ["above", 3426, 1405, 1], ["edge", "below"], ["below", 3426, 1423, 1]]);
      // Drawn from the large file where the small one would blur.
      await stampCorners(6.4, []);
      expect(urls).toEqual(["/edexo-icon-124.webp", "/edexo-icon.png"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("draws the details under the picture, and says so when that is more than a WebP can hold", async () => {
    const drawn: unknown[] = [];
    const g = { drawImage: (_: unknown, x: number, y: number) => drawn.push(["picture", x, y]) };
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        constructor(...size: number[]) {
          drawn.push(size);
        }
        getContext = () => g;
        convertToBlob = async ({ type }: { type: string }) => new Blob(["x"], { type });
      },
    );
    try {
      const picture = { width: 13_760, height: 16_300 } as ImageBitmap;
      const strip = { height: 200, draw: (on: unknown, y0: number) => drawn.push([on === g, y0]) };
      await encodePicture(picture, "jpg", 0.9, strip);
      expect(drawn).toEqual([[13_760, 16_500], ["picture", 0, 0], [true, 16_300]]);
      expect((await encodePicture(picture, "webp", 0.9)).type).toBe("image/webp");
      await expect(encodePicture(picture, "webp", 0.9, strip)).rejects.toThrow("more than a WebP can hold (16,383 a side)");
    } finally {
      vi.unstubAllGlobals();
    }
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

  it("finds the line of a shot taken seconds after another, and whose it is and where", () => {
    const file = path.join(dir, "Journal.2026-12-17T000000.01.log");
    const line = (f: string, at: number, more = {}) =>
      JSON.stringify({ timestamp: new Date(at).toISOString(), event: "Screenshot", Filename: `\\ED_Pictures\\${f}`, System: "S", Body: "S 1", ...more }) + "\n";
    const now = Date.now();
    writeFileSync(file, '{"timestamp":"2026-12-17T00:00:00Z","event":"LoadGame","Commander":"Jameson"}\n' + line("Screenshot_0001.bmp", now));
    const idx = createShotIndex();
    expect(idx.find(dir, "Screenshot_0001.bmp", now)).toMatchObject({ commander: "Jameson", lat: null, lon: null });
    const second = "HighResScreenShot_2022-11-03_21-37-54.bmp";
    writeFileSync(file, readFileSync(file, "utf8") + line(second, now + 1000, { Latitude: 1.5, Longitude: -2.5 }));
    expect(idx.find(dir, second, now + 1000)).toMatchObject({ commander: "Jameson", lat: 1.5, lon: -2.5 });
  });

  it("gives a shot its own line when the game takes the name of one sent to the Recycle Bin again", () => {
    const now = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now });
    const file = path.join(dir, "Journal.2026-12-17T000000.01.log");
    const NAME = "Screenshot_0001.bmp";
    const write = (...shots: [string, number][]) =>
      writeFileSync(file, shots.map(([System, at]) => JSON.stringify({ timestamp: new Date(at).toISOString(), event: "Screenshot", Filename: `\\ED_Pictures\\${NAME}`, System }) + "\n").join(""));
    const before: [string, number] = ["Before", now - 25_000];
    write(before);
    // Asked for before the game wrote its line: not the one before's, whether that one was asked for or not.
    const [idx, fresh] = [createShotIndex(), createShotIndex()];
    expect(idx.find(dir, NAME, now - 25_000)?.system).toBe("Before");
    for (const i of [idx, fresh]) expect(i.find(dir, NAME, now)).toBeNull();
    write(before, ["Now", now]);
    for (const i of [idx, fresh]) expect([i.find(dir, NAME, now)?.system, i.find(dir, NAME, now)?.system]).toEqual(["Now", "Now"]);
    expect(idx.find(dir, NAME, now - 25_000)?.system).toBe("Before");
    // The PC's clock 20 s behind the game's: the line before is nearer, but it is that shot's.
    write(["Before", now - 5_000], ["Now", now + 20_000]);
    const late = createShotIndex();
    vi.setSystemTime(now - 25_000 + 2_100);
    expect(late.find(dir, NAME, now - 25_000)?.system).toBe("Before");
    vi.setSystemTime(now + 500);
    expect(late.find(dir, NAME, now)).toBeNull();
    vi.setSystemTime(now + 2_100);
    expect(late.find(dir, NAME, now)?.system).toBe("Now");
  });

  it("knows the last plant scanned on this body, on foot or with the composition scanner", () => {
    let n = 0;
    const line = (event: string, more = {}) =>
      JSON.stringify({ timestamp: new Date(Date.UTC(2026, 11, 17, 1, n++)).toISOString(), event, ...more });
    const shot = (System = "Blae Drye AA-A b0") => line("Screenshot", { Filename: `\\ED_Pictures\\Screenshot_000${n}.bmp`, System, Body: "x" });
    const foot = (name: string, Body: number, SystemAddress = 1) =>
      line("ScanOrganic", { ScanType: "Log", Species_Localised: name.split(" - ")[0], Variant_Localised: name, SystemAddress, Body });
    const codex = (name: string, BodyID: number, SubCategory = "$Codex_SubCategory_Organic_Structures;") =>
      line("CodexEntry", { Name_Localised: name, SubCategory, SystemAddress: 1, BodyID });
    const lines = [
      line("LoadGame", { Commander: "Jameson" }),
      line("Location", { StarSystem: "Blae Drye AA-A b0", SystemAddress: 1, StarPos: [1, 2, 3], BodyID: 0 }),
      shot(),
      line("Touchdown", { SystemAddress: 1, BodyID: 5 }),
      codex("Tussock Pennata - Lime", 5),
      codex("Water Ice Geyser", 5, "$Codex_SubCategory_Geology_and_Anomalies;"),
      shot(),
      line("ScanOrganic", { Species_Localised: "Bacterium Tela", SystemAddress: 1, Body: 5 }), // before the game named colours
      shot(),
      foot("Bacterium Tela - Green", 5),
      shot(),
      line("ApproachBody", { SystemAddress: 1, BodyID: 6 }), // another planet: it is not in this picture
      shot(),
      line("Disembark", { SystemAddress: 1, BodyID: 5 }),
      shot(),
      line("FSDJump", { StarSystem: "Sol", SystemAddress: 2, StarPos: [0, 0, 0], BodyID: 5 }),
      shot("Sol"),
      shot("Elsewhere"),
    ].join("\n");
    const got = shotEventsIn(lines);
    expect(got.map((s) => s.plant)).toEqual([null, "Tussock Pennata - Lime", "Bacterium Tela", "Bacterium Tela - Green", null, "Bacterium Tela - Green", null, null]);
    expect(got.map((s) => s.pos)).toEqual([...Array(6).fill([1, 2, 3]), [0, 0, 0], null]);
  });

  it("knows the stellar phenomenon a shot was taken at, until he leaves it", () => {
    let n = 0;
    const line = (event: string, more = {}) =>
      JSON.stringify({ timestamp: new Date(Date.UTC(2026, 11, 17, 1, n++)).toISOString(), event, ...more });
    const shot = () => line("Screenshot", { Filename: `\\ED_Pictures\\Screenshot_000${n}.bmp`, System: "S", Body: "S A" });
    const drop = (Type = "$Fixed_Event_Life_Cloud;", Type_Localised = "Notable stellar phenomena") => line("SupercruiseDestinationDrop", { Type, Type_Localised, Threat: 1 });
    const jump = (SystemAddress: number) => line("FSDJump", { StarSystem: "S", SystemAddress, StarPos: [1, 2, 3], BodyID: 0 });
    const codex = (Name: string, Name_Localised: string, SubCategory = "$Codex_SubCategory_Organic_Structures;", BodyID = 2) =>
      line("CodexEntry", { Name, Name_Localised, SubCategory, SystemAddress: 1, BodyID });
    const cloud = () => codex("$Codex_Ent_Gas_Clds_Light_Name;", "Proto-Lagrange Cloud", "$Codex_SubCategory_Geology_and_Anomalies;");
    const mollusc = () => codex("$Codex_Ent_Small_Org_Gourd_Name;", "Albidum Gourd Mollusc");
    const got = shotEventsIn(
      [
        jump(1),
        line("CodexEntry", { Name: "$Codex_Ent_Tussocks_01_A_Name;", Name_Localised: "Tussock Pennata - Lime", SubCategory: "$Codex_SubCategory_Organic_Structures;", SystemAddress: 1, BodyID: 2 }),
        drop(),
        line("SupercruiseExit", { SystemAddress: 1, BodyID: 2 }),
        shot(), // before the codex has said which, and the plant of the body beside it is not here
        cloud(),
        shot(),
        mollusc(),
        shot(),
        line("StartJump", { JumpType: "Supercruise" }),
        shot(), // the mollusc is no plant of body 2
        drop("$MULTIPLAYER_SCENARIO14_TITLE;", "Resource Extraction Site"),
        shot(),
        mollusc(), // an older journal has no drop line: the codex entry says where he is
        shot(),
        jump(2),
        shot(),
        drop(),
        shot(),
        drop("$USS;", "Unidentified signal source"),
        shot(),
        drop(),
        line("Died"),
        shot(),
      ].join("\n"),
    );
    const at = (name: string | null, system = 1) => ({ name, kind: "Notable stellar phenomena", system });
    const c = "Proto-Lagrange Cloud";
    const m = "Albidum Gourd Mollusc";
    expect(got.map((s) => s.nsp)).toEqual([at(null), at(c), at(c), null, null, at(m), null, at(null, 2), null, null]);
    expect(got.slice(0, 6).map((s) => s.plant)).toEqual([null, c, m, "Tussock Pennata - Lime", "Tussock Pennata - Lime", m]);
  });

  it("calls a phenomenon the codex was silent about this time by the one name the journals have for the system", () => {
    const at = { name: null, kind: "Notable stellar phenomena", system: 1 };
    expect(shotPhenomenon(null, new Map([[1, ["Proto-Lagrange Cloud"]]]))).toBeNull();
    expect(shotPhenomenon({ ...at, name: "Solid Mineral Spheres" }, new Map([[1, ["Proto-Lagrange Cloud"]]]))).toBe("Solid Mineral Spheres");
    expect(shotPhenomenon(at, new Map([[1, ["Proto-Lagrange Cloud"]]]))).toBe("Proto-Lagrange Cloud");
    expect(shotPhenomenon(at, new Map([[1, ["Proto-Lagrange Cloud", "Albidum Gourd Mollusc"]]]))).toBe("Notable stellar phenomena");
    expect(shotPhenomenon(at, new Map([[1, [""]], [2, ["Proto-Lagrange Cloud"]]]))).toBe("Notable stellar phenomena");
    expect(shotPhenomenon({ ...at, system: null }, undefined)).toBe("Notable stellar phenomena");
  });

  it("remembers the plant when the game was started again, but not another commander's", () => {
    const j = (n: number, lines: unknown[]) => {
      const f = path.join(dir, `Journal.2026-12-17T0${n}0000.01.log`);
      writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    };
    const at = "2026-12-17T03:10:00Z";
    const shot = { timestamp: at, event: "Screenshot", Filename: "\\ED_Pictures\\Screenshot_0001.bmp", System: "S", Body: "S 1" };
    const here = { timestamp: at, event: "Location", StarSystem: "S", SystemAddress: 1, StarPos: [0, 0, 0], BodyID: 5 };
    const scan = (name: string) => ({ timestamp: at, event: "ScanOrganic", Variant_Localised: name, SystemAddress: 1, Body: 5 });
    const load = (Commander: string) => ({ timestamp: at, event: "LoadGame", Commander });
    const found = () => createShotIndex().find(dir, "Screenshot_0001.bmp", Date.parse(at));
    j(1, [load("Jameson"), scan("Tussock Pennata - Lime")]);
    j(2, [load("Jameson"), scan("Bacterium Tela - Green")]);
    j(3, [load("Jameson"), here, shot]);
    expect(found()?.plant).toBe("Bacterium Tela - Green");
    j(3, [load("Halsey"), here, shot]);
    expect(found()).toMatchObject({ commander: "Halsey", plant: null });
    j(3, [load("Jameson"), { ...here, BodyID: 7 }, shot]);
    expect(found()?.plant).toBeNull();
    // At a phenomenon the same.
    const cloud = { timestamp: at, event: "CodexEntry", Name: "$Codex_Ent_Gas_Clds_Light_Name;", Name_Localised: "Proto-Lagrange Cloud", SystemAddress: 1, BodyID: 2 };
    j(2, [load("Jameson"), here, cloud]);
    expect(found()?.nsp?.name).toBe("Proto-Lagrange Cloud");
    j(3, [load("Halsey"), here, shot]);
    expect(found()?.nsp).toBeNull();
  });

  it("knows who, where and what in the later parts of a long session, and after them", () => {
    const at = "2026-12-17T03:10:00Z";
    const j = (name: string, lines: unknown[]) => writeFileSync(path.join(dir, name), lines.map((l) => JSON.stringify({ timestamp: at, ...(l as object) })).join("\n") + "\n");
    const scan = (name: string) => ({ event: "ScanOrganic", Variant_Localised: name, SystemAddress: 1, Body: 5 });
    const shot = (n: number) => ({ event: "Screenshot", Filename: `\\ED_Pictures\\Screenshot_000${n}.bmp`, System: "Test Reach AB-C d1-5", Body: "Test Reach AB-C d1-5 1" });
    const found = (n: number) => createShotIndex().find(dir, `Screenshot_000${n}.bmp`, Date.parse(at));
    j("Journal.2026-12-17T010000.01.log", [{ event: "LoadGame", Commander: "Halsey" }, scan("Tussock Pennata - Lime")]);
    j("Journal.2026-12-17T020000.01.log", [
      { event: "LoadGame", Commander: "Jameson" },
      { event: "Location", StarSystem: "Test Reach AB-C d1-5", SystemAddress: 1, StarPos: [7, 8, 9], BodyID: 5 },
      scan("Bacterium Tela - Green"),
    ]);
    j("Journal.2026-12-17T020000.02.log", [{ event: "Fileheader", part: 2 }, shot(2)]);
    j("Journal.2026-12-17T020000.03.log", [{ event: "Fileheader", part: 3 }, shot(3)]);
    for (const n of [2, 3]) expect(found(n)).toMatchObject({ commander: "Jameson", plant: "Bacterium Tela - Green", pos: [7, 8, 9] });
    // The game started again after it, on the same spot.
    j("Journal.2026-12-17T030000.01.log", [{ event: "LoadGame", Commander: "Jameson" }, { event: "Location", StarSystem: "Test Reach AB-C d1-5", SystemAddress: 1, StarPos: [7, 8, 9], BodyID: 5 }, shot(4)]);
    expect(found(4)?.plant).toBe("Bacterium Tela - Green");
  });

  it("names the sector by the system's name, or for a named system by where it is", () => {
    const root = path.join(import.meta.dirname, "..");
    expect(shotSector({ system: "Blae Drye AA-A b0", pos: [0, 0, 0] }, root)).toBe("Blae Drye");
    expect(shotSector({ system: "Col 285 Sector IR-V c2-16", pos: null }, root)).toBe("Col 285 Sector");
    expect(shotSector({ system: "Sol", pos: [0, 0, 0] }, root)).toBe("Wregoe");
    expect(shotSector({ system: "Sol", pos: null }, root)).toBeNull();
    expect(shotSector({ system: null, pos: [0, 90_000, 0] }, root)).toBeNull();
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
  /** `whole`: the length its header gives, when it is not the size; `held`: the game still has it open. */
  function fakeFs(files: Map<string, { size: number; mtimeMs: number; whole?: number; held?: boolean }>) {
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
        openSync: (f: string) => {
          if (files.get(path.basename(f))!.held) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
          return [...files.keys()].indexOf(path.basename(f));
        },
        readSync: (fd: number, b: Buffer) => {
          const st = [...files.values()][fd]!;
          b.write("BM", "latin1");
          b.writeUInt32LE(st.whole ?? st.size, 2);
          return 6;
        },
        closeSync: () => {},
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

  it("waits for the whole of a high-resolution shot, however long the game pauses while writing it", () => {
    vi.useFakeTimers();
    const name = "HighResScreenShot_2022-11-03_21-37-54.bmp";
    const files = new Map<string, { size: number; mtimeMs: number; whole?: number; held?: boolean }>();
    const f = fakeFs(files);
    const sent: number[] = [];
    let t = 1_000_000;
    const sh = createScreenshots({ picturesDir: dir, send: (s: { bytes: number }) => sent.push(s.bytes), now: () => t, fs: f.fs as never });
    sh.setPrefs({ convertF10: true });
    t += 1000;
    files.set(name, { size: 100, mtimeMs: t, whole: 900 });
    f.watchers[0]!("rename", name);
    vi.advanceTimersByTime(5000);
    files.set(name, { size: 900, mtimeMs: t, held: true });
    vi.advanceTimersByTime(5000);
    expect(sent).toEqual([]);
    files.set(name, { size: 900, mtimeMs: t });
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([900]);

    // One that never gets whole is handed over all the same, and the launcher says what is wrong with it.
    files.set("Screenshot_0009.bmp", { size: 100, mtimeMs: t, whole: 900 });
    f.watchers[0]!("rename", "Screenshot_0009.bmp");
    vi.advanceTimersByTime(29_000);
    expect(sent).toEqual([900]);
    vi.advanceTimersByTime(4000);
    expect(sent).toEqual([900, 100]);
    sh.dispose();
  });

  it("takes the shot after a press with the plant key held for one of a plant, also from his bind's key", () => {
    vi.useFakeTimers();
    let t = 1_000_000;
    const files = new Map<string, { size: number; mtimeMs: number }>();
    const f = fakeFs(files);
    const sent: { name: string; ours: boolean; plant: boolean }[] = [];
    const keys: string[] = [];
    const notes: string[] = [];
    const sh = createScreenshots({
      picturesDir: dir,
      send: (s: { name: string; ours: boolean; plant: boolean }) => sent.push(s),
      note: (x: string) => notes.push(x),
      now: () => t,
      fs: f.fs as never,
      platform: "win32",
      resourcesPath: dir,
      hold: { possible: () => true, set: (k: string) => keys.push(k) },
      run: (_exe: string, _args: string[], done: (e: Error | null) => void) => done(null),
    });
    mkdirSync(path.join(dir, "edexo"), { recursive: true });
    writeFileSync(path.join(dir, "edexo", "edexo-sendkey.exe"), "");
    const write = (n: number) => {
      const name = `Screenshot_000${n}.bmp`;
      files.set(name, { size: 100, mtimeMs: t });
      f.watchers.at(-1)!("rename", name);
    };
    const got = () => sent.splice(0).map((s) => [s.name.slice(-5, -4), s.ours, s.plant]);
    expect(sh.setPrefs({ plantKey: "s2D" })).toMatchObject({ plantKey: "s2D", plantShots: true });
    sh.setPrefs({ plantKey: "F10" });
    sh.setPrefs({ plantKey: "s2D" });
    expect(keys).toEqual(["s2D", "", "s2D"]);
    // Watched from the start: the game may write the shot before the press is heard here.
    expect(f.watchers.length).toBeGreaterThan(0);
    write(1);
    vi.advanceTimersByTime(1500);
    expect(got()).toEqual([]); // plain F10: his own business

    // Two in a second, then a plain one: the first two are the plants'.
    t += 5000;
    sh.plantHeld();
    write(2);
    vi.advanceTimersByTime(500);
    t += 600;
    sh.plantHeld();
    f.watchers.at(-1)!("change", "Screenshot_0001.bmp"); // an old one, touched
    write(3);
    vi.advanceTimersByTime(500);
    write(4);
    vi.advanceTimersByTime(2000);
    expect(got()).toEqual([["2", false, true], ["3", false, true]]);
    sh.plantHeld();
    f.watchers.at(-1)!("change", "Screenshot_0003.bmp"); // handed over already: not the next one's
    vi.advanceTimersByTime(600);
    write(8);
    vi.advanceTimersByTime(2000);
    expect(got()).toEqual([["8", false, true]]);

    // His own bind, the key held with it: one shot.
    t += 60_000;
    sh.take(() => {});
    sh.plantHeld();
    write(5);
    write(6);
    vi.advanceTimersByTime(2000);
    expect(got()).toEqual([["5", true, true]]);
    expect(notes).toEqual([]);

    // The bind still waits for its shot, or the game is still writing it: not pressed again.
    t += 60_000;
    const again: unknown[] = [];
    sh.take(() => {});
    sh.take((r) => again.push(r.ok));
    write(7);
    vi.advanceTimersByTime(500);
    sh.take((r) => again.push(r.ok));
    vi.advanceTimersByTime(1000);
    sh.take((r) => again.push(r.ok));
    expect(again).toEqual([false, false, true]);
    vi.advanceTimersByTime(31_000);
    expect(notes).toHaveLength(1);
    sh.dispose();
  });

  it("starts the key's helper once the game is in front, again when it dies, and not for ever", () => {
    vi.useFakeTimers();
    const runs: string[][] = [];
    const children: (EventEmitter & { stdout: EventEmitter; kill: () => void })[] = [];
    let held = 0;
    let killed = 0;
    const hold = createKeyHold({
      exe: () => "edexo-sendkey.exe",
      onHeld: () => held++,
      platform: "win32",
      run: (_exe: string, args: string[]) => {
        runs.push(args);
        const c = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: () => void killed++ });
        children.push(c);
        return c;
      },
    });
    expect(hold.possible()).toBe(true);
    hold.set("s2D");
    expect(runs).toEqual([]); // no game yet
    hold.set("");
    hold.gameInFront();
    expect(runs).toEqual([]); // no key asked for
    hold.set("s2D");
    hold.set("s2D");
    hold.gameInFront();
    expect(killed).toBe(0);
    expect(runs).toEqual([["watch", String(process.pid), "s2D"]]);
    children[0]!.stdout.emit("data", Buffer.from("held\r\nheld\n"));
    expect(held).toBe(2);
    hold.set("v67");
    expect(killed).toBe(1);
    expect(runs[1]![2]).toBe("v67");
    children[0]!.stdout.emit("data", Buffer.from("held\n")); // the old one's last word
    children[0]!.emit("exit");
    expect([held, runs.length]).toEqual([2, 2]);
    for (let i = 0; i < 5; i++) {
      const before = runs.length;
      children.at(-1)!.emit("exit");
      hold.gameInFront();
      expect(runs.length).toBe(before); // a while later, not at once
      vi.advanceTimersByTime(20_000);
    }
    expect(runs.length).toBe(7);
    children.at(-1)!.emit("exit");
    vi.advanceTimersByTime(60_000);
    expect(runs.length).toBe(7); // given up, until the game comes to the front again
    hold.gameInFront();
    expect(runs.length).toBe(8);
    hold.set("");
    hold.set("s2D");
    expect(runs.length).toBe(9);
    children.at(-1)!.emit("exit");
    hold.stop();
    vi.advanceTimersByTime(60_000);
    expect(runs.length).toBe(9);
    expect(createKeyHold({ exe: () => null, onHeld: () => {}, platform: "win32" }).possible()).toBe(false);
    expect(createKeyHold({ exe: () => "x", onHeld: () => {}, platform: "linux" }).possible()).toBe(false);
  });

  it("takes the plant key by its place on the keyboard, under the name printed on it", () => {
    expect(holdKeyOf({ code: "KeyK", key: "k" })).toEqual(DEFAULT_HOLD_KEY);
    expect(holdKeyOf({ code: "KeyX", key: "x" })).toEqual({ code: "s2D", name: "X" });
    expect(holdKeyOf({ code: "KeyQ", key: "a" })).toEqual({ code: "s10", name: "A" }); // a French keyboard
    expect(holdKeyOf({ code: "KeyL", key: "l" })!.code).toBe("s26");
    expect(holdKeyOf({ code: "Digit0", key: "0" })!.code).toBe("s0B");
    expect(holdKeyOf({ code: "Backquote", key: "Dead" })).toEqual({ code: "s29", name: "Backquote" });
    expect(holdKeyOf({ code: "Slash", key: "/" })!.code).toBe("s35");
    expect(holdKeyOf({ code: "Numpad7", key: "7" })).toEqual({ code: "v67", name: "Num 7" });
    for (const code of ["AltLeft", "ControlLeft", "ShiftLeft", "F10", "F9", "Escape"]) expect(holdKeyOf({ code, key: code }), code).toBeNull();
    for (const k of [DEFAULT_HOLD_KEY, holdKeyOf({ code: "Numpad7", key: "7" })!]) expect(k.code).toMatch(HOLD_KEY);
  });

  it("knows the game's shot names", () => {
    expect(SHOT.test("Screenshot_0001.bmp")).toBe(true);
    expect(SHOT.test("HighResScreenShot_2022-11-03_21-37-54.bmp")).toBe(true);
    expect(SHOT.test("Screenshot_0001.jpg")).toBe(false);
  });

  it("says why it cannot press the key off Windows or without the helper", () => {
    const sh = createScreenshots({ picturesDir: dir, send: () => {}, platform: "linux" });
    const r: unknown[] = [];
    sh.take((x: unknown) => r.push(x));
    expect(r).toEqual([{ ok: false, error: "Windows only" }]);
  });
});
