/**
 * edexo_hud.dll's GGG detector, EDEXO's side (src/server/gggD3d11.ts; owner 2026-12-19: "like a notable body 'Body 2
 * - Green Gas Giant (d3d11)'"): a ggg-found.tsv row and its .bin become a notable notice, the body found by the
 * picture's flattening. Numbers from the owner's game: #67 (Phraa Flya HY-S c20-59 2, palette green peak 87 = cloud
 * layer 5) and #55 (Braisoo HD-Q d6-11 9, flattening 0.00553298 seen, rotation 60042 s, 712.9198 EM, 69,976,688 m).
 */
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createGggD3d11Watcher,
  expectedFlattening,
  flatteningOfBin,
  greenLayer,
  matchFlattening,
  noticeFor,
  parseFoundRow,
  shortBodyLabel,
  type FlatBody,
} from "../src/server/gggD3d11.js";
import { createNoticesService } from "../src/server/notices.js";

const HEADER =
  "utc\tshader\tpalette\tpicture_px\tpalette_fnv\tc0\tc1\tc2\tc4\tc5\tc6xy\tgreen\tgreen_first\tgreen_last\tgreen_peak\tfile\r\n";
const row = (file: string, c0 = "5AB92764", peak = 87) =>
  `2026-12-19T00:54:41.452Z\t9717AA0C835AFFD8\t256x1\t32\tACC1E36AA52D0B2C\t${c0}\t0 0 0 2.97\t8 1 1 1\t0 0 0 0\t0 0 0 0\t0 0\t49\t62\t110\t${peak}\t${file}\r\n`;

/** The DLL's .bin: slots 0-3, each a u32 byte count then the bytes; slot 2's c2.y = 1 + e. */
function bin(e: number): Buffer {
  const k = Buffer.alloc(64);
  k.writeUInt32LE(0x5ab92764, 0);
  k.writeFloatLE(8, 32);
  k.writeFloatLE(1 + e, 36);
  const empty = Buffer.alloc(4);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(k.length, 0);
  return Buffer.concat([empty, empty, len, k, empty]);
}

const b55: FlatBody = {
  systemAddress: 390934255035,
  bodyId: 36,
  bodyName: "Braisoo HD-Q d6-11 9",
  starSystem: "Braisoo HD-Q d6-11",
  planetClass: "Sudarsky class II gas giant",
  massEM: 712.9198,
  radius: 69976688,
  rotationPeriod: 60042,
};
const giant = (id: number, rot: number, cls = "Sudarsky class II gas giant"): FlatBody => ({
  ...b55,
  bodyId: id,
  bodyName: `Braisoo HD-Q d6-11 ${id}`,
  planetClass: cls,
  rotationPeriod: rot,
});

describe("GGG detector rows (gggD3d11.ts)", () => {
  it("reads a ggg-found.tsv row; the header is not one", () => {
    expect(parseFoundRow(HEADER)).toBeNull();
    const r = parseFoundRow(row("a.png"))!;
    expect(r).toMatchObject({ rows: 1, picturePx: 32, c0: "5AB92764", green: 49, greenPeak: 87, file: "a.png" });
  });

  it("the flattening from the .bin, and the one a scan predicts (#55: 0.42 x w^2 R^3 / GM)", () => {
    expect(flatteningOfBin(bin(0.00553298))).toBeCloseTo(0.00553298, 6);
    expect(flatteningOfBin(Buffer.alloc(8))).toBeNull();
    const x = expectedFlattening(b55)!;
    expect(Math.abs(Math.log(0.00553298 / x))).toBeLessThan(0.01);
    expect(expectedFlattening({ ...b55, rotationPeriod: undefined })).toBeNull();
  });

  it("matches the closest gas giant, names a lookalike, and gives up past 10 %", () => {
    const e = expectedFlattening(b55)!;
    const m = matchFlattening(e, [giant(9, 60042), giant(4, 30000), giant(7, 60042, "Rocky body")])!;
    expect(m.body.bodyId).toBe(9);
    expect(m.runnerUp).toBeNull(); // the rocky twin is no gas giant
    const twin = matchFlattening(e, [giant(9, 60042), giant(5, 60300)])!;
    expect(twin.runnerUp?.bodyId).toBe(twin.body.bodyId === 9 ? 5 : 9);
    expect(matchFlattening(e, [giant(4, 30000)])).toBeNull();
  });

  it("labels: Body 2, cloud layer 5 for #67's peak, layer 1 at the palette's end", () => {
    expect(shortBodyLabel("Phraa Flya HY-S c20-59 2", "Phraa Flya HY-S c20-59")).toBe("Body 2");
    expect(shortBodyLabel("Sol", "")).toBe("Sol");
    expect(greenLayer(87)).toBe(5);
    expect(greenLayer(255)).toBe(1);
    expect(greenLayer(-1)).toBeNull();
  });

  it("the notice: 'Body 9 - Green Gas Giant (d3d11)', unlike the journal's; an unknown body by its picture key", () => {
    const r = parseFoundRow(row("a.png", "CE4BADF8", 255))!;
    const n = noticeFor(r, { body: b55, d: 0.001, runnerUp: null });
    expect(n.title).toBe("Body 9 - Green Gas Giant (d3d11)");
    expect(n.id).toBe("ggg-d3d11:390934255035:36");
    expect(n.text).toMatch(/^Braisoo HD-Q d6-11 9 in Braisoo HD-Q d6-11: the game coloured its picture with the default green on cloud layer 1 of 7/);
    const u = noticeFor(r, null);
    expect(u.title).toBe("Unknown body - Green Gas Giant (d3d11)");
    expect(u.id).toBe("ggg-d3d11:c0:CE4BADF8");
  });
});

describe("the watcher and the notice service", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  it("new rows become one notable notice per body; rows read again add nothing", () => {
    dir = mkdtempSync(path.join(tmpdir(), "ggg-d3d11-"));
    writeFileSync(path.join(dir, "x55.bin"), bin(0.00553298));
    writeFileSync(path.join(dir, "ggg-found.tsv"), HEADER + row("x55.png", "CE4BADF8", 255));
    const notices = createNoticesService({ filePath: null });
    const w = createGggD3d11Watcher({
      dir,
      currentSystemBodies: () => [giant(9, 60042), giant(4, 30000)],
      allBodies: () => [],
      notify: (n, at) => notices.announceGggD3d11(n, at),
      everyMs: 3_600_000,
    });
    try {
      expect(w.tick()).toBe(true);
      const list = notices.list();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ kind: "notable", title: "Body 9 - Green Gas Giant (d3d11)", system: "Braisoo HD-Q d6-11" });
      expect(w.tick()).toBe(false); // nothing new
      // The DLL writes the same body again in its next session: still one notice.
      appendFileSync(path.join(dir, "ggg-found.tsv"), row("x55.png", "CE4BADF8", 255));
      expect(w.tick()).toBe(false);
      expect(notices.list()).toHaveLength(1);
      // A row cut in half is read once it is whole.
      const half = row("x55.png", "11111111", 200);
      appendFileSync(path.join(dir, "ggg-found.tsv"), half.slice(0, 30));
      expect(w.tick()).toBe(false);
      writeFileSync(path.join(dir, "y.bin"), bin(0.9)); // nothing flattens like that: unknown body
      appendFileSync(path.join(dir, "ggg-found.tsv"), half.slice(30).replace("x55.png", "y.png"));
      expect(w.tick()).toBe(true);
      expect(notices.list().map((n) => n.title)).toContain("Unknown body - Green Gas Giant (d3d11)");
    } finally {
      w.stop();
    }
  });

  it("rows from before EDEXO started count only when their body is known", () => {
    dir = mkdtempSync(path.join(tmpdir(), "ggg-d3d11-"));
    writeFileSync(path.join(dir, "y.bin"), bin(0.9));
    writeFileSync(path.join(dir, "ggg-found.tsv"), HEADER + row("y.png", "22222222", 200));
    const notices = createNoticesService({ filePath: null });
    const w = createGggD3d11Watcher({
      dir,
      currentSystemBodies: () => [giant(9, 60042)],
      allBodies: () => [],
      notify: (n, at) => notices.announceGggD3d11(n, at),
      everyMs: 3_600_000,
    });
    try {
      expect(w.tick()).toBe(false);
      appendFileSync(path.join(dir, "ggg-found.tsv"), row("y.png", "33333333", 200));
      expect(w.tick()).toBe(true); // a new one: told even unknown
      expect(notices.list().map((n) => n.id)).toEqual(["ggg-d3d11:c0:33333333"]);
    } finally {
      w.stop();
    }
  });

  it("the service takes only d3d11 ids", () => {
    const notices = createNoticesService({ filePath: null });
    expect(
      notices.announceGggD3d11({ id: "ggg:1:2", system: "", systemAddress: null, body: null, bodyKey: null, title: "x", text: "" }, "2026-12-19T00:00:00Z"),
    ).toBe(false);
  });
});
