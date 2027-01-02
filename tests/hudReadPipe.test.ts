/**
 * EDEXO's end of the pipe the DLL hands the game's HUD over (shared/hudReadWire.ts, server/hudReadWorker.ts), with a
 * made-up game at the other end that packs its pictures as the DLL does.
 */
import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startHudReading, type HudReadAsk, type HudReadSays } from "../src/server/hudReadWorker.js";
import { AS_IT_IS, colourPictureFrom, HEADER_BYTES, HUD_ALONE, hudPictureFrom, pictureHeader } from "../src/shared/hudReadWire.js";
import { drawHud } from "./drawHudPicture.js";

/** Runs of dark and lit pixels, `each` bytes a pixel. */
function pack(px: Uint8Array, each: number): Buffer {
  const out: Buffer[] = [];
  const many = px.length / each;
  const lit = (i: number) => px.subarray(i * each, i * each + each).some((v) => v > 2);
  for (let i = 0; i < many; ) {
    const from = i;
    while (i < many && i - from < 65535 && !lit(i)) i++;
    const dark = i - from;
    const first = i;
    while (i < many && i - first < 65535 && lit(i)) i++;
    const head = Buffer.alloc(4);
    head.writeUInt16LE(dark, 0);
    head.writeUInt16LE(i - first, 2);
    out.push(head, Buffer.from(px.subarray(first * each, i * each)));
  }
  return Buffer.concat(out);
}
function header(kind: number, p: { x: number; y: number; w: number; h: number; screenW: number; screenH: number }, bytes: number, ageUs = 12000): Buffer {
  const b = Buffer.alloc(HEADER_BYTES);
  [0x50445845, 1, kind, bytes, p.x, p.y, p.w, p.h, p.screenW, p.screenH, ageUs, 7].forEach((v, i) => b.writeUInt32LE(v, i * 4));
  return b;
}

describe("a picture from the DLL", () => {
  const at = { x: 3, y: 5, w: 40, h: 30, screenW: 1920, screenH: 1080 };

  it("comes out as it went in, the HUD alone and the picture as it is", () => {
    const ink = Uint8Array.from({ length: 1200 }, (_, i) => (i % 97 < 11 ? 3 + (i % 250) : 0));
    const b = pack(ink, 1);
    const p = pictureHeader(header(HUD_ALONE, at, b.length))!;
    expect(p).toEqual({ kind: HUD_ALONE, bytes: b.length, ...at, ageMs: 12 });
    expect(hudPictureFrom(p, b)?.ink).toEqual(ink);

    const rgb = Uint8Array.from({ length: 3600 }, (_, i) => (Math.floor(i / 3) % 31 < 7 ? (i * 7) % 256 | 3 : 0));
    const px = colourPictureFrom(p, pack(rgb, 3))!;
    expect([...px].filter((_, i) => i % 4 < 3)).toEqual([...rgb]);
    expect(px.every((v, i) => i % 4 < 3 || v === 255)).toBe(true);
  });

  it("is none when it does not fill its size, or runs past it", () => {
    const p = pictureHeader(header(HUD_ALONE, at, 0))!;
    const b = pack(new Uint8Array(1200).fill(9), 1);
    for (const broken of [b.subarray(0, 900), Buffer.concat([b, b]), Buffer.alloc(0), b.subarray(0, 3)]) expect(hudPictureFrom(p, broken)).toBeNull();
  });

  it("is not taken with a header that is not one", () => {
    expect(pictureHeader(Buffer.alloc(HEADER_BYTES))).toBeNull();
    expect(pictureHeader(header(2, at, 10))).toBeNull();
    expect(pictureHeader(header(HUD_ALONE, at, 1 << 30))).toBeNull();
    expect(pictureHeader(header(HUD_ALONE, { ...at, x: 1900 }, 10))).toBeNull();
  });
});

describe("the thread that reads the HUD", () => {
  let number = 0;
  const open: (() => void)[] = [];
  afterEach(() => open.splice(0).forEach((f) => f()));

  function reading(ask: HudReadAsk) {
    const pipe = `\\\\.\\pipe\\edexo-hud-read-test-${process.pid}-${++number}`;
    const says: HudReadSays[] = [];
    const r = startHudReading(pipe, (m) => says.push(m));
    open.push(r.stop);
    r.ask(ask);
    const states = () => says.flatMap((m) => (m.kind === "state" ? [m.state] : []));
    return { pipe, says, r, states };
  }
  /** The game: says hello, keeps what it is asked for. */
  async function game(pipe: string, hello = 0x52445845) {
    const s = net.connect(pipe);
    open.push(() => s.destroy());
    const asks: { hudMs: number; targetMs: number; target: number[] }[] = [];
    let closed = false;
    s.on("error", () => {});
    s.on("close", () => (closed = true));
    s.on("data", (d) => {
      for (let i = 0; i + 48 <= d.length; i += 48)
        asks.push({ hudMs: d.readUInt32LE(i + 8), targetMs: d.readUInt32LE(i + 28), target: [0, 1, 2, 3].map((k) => d.readInt32LE(i + 32 + k * 4)) });
    });
    await new Promise<void>((f) => s.once("connect", () => f()));
    const b = Buffer.alloc(8);
    b.writeUInt32LE(hello, 0);
    b.writeUInt32LE(1, 4);
    s.write(b);
    return { s, asks, closed: () => closed };
  }

  it("asks for what the server wants, and gives the numbers of each picture", async () => {
    const t = reading({ hudMs: 100, targetMs: 0 });
    await vi.waitFor(() => expect(t.states()).toEqual(["waiting"]));
    const g = await game(t.pipe);
    await vi.waitFor(() => expect(g.asks.at(-1)).toMatchObject({ hudMs: 100, targetMs: 0 }));
    expect(t.states()).toEqual(["waiting", "on"]);

    const pic = drawHud({ headingDeg: 123.4, headingBox: "123" });
    const b = pack(pic.ink, 1);
    const whole = Buffer.concat([header(HUD_ALONE, pic, b.length), b]);
    // In pieces, as a pipe may hand it over.
    for (let i = 0; i < whole.length; i += 3001) g.s.write(whole.subarray(i, i + 3001));
    await vi.waitFor(() => expect(t.says.at(-1)).toMatchObject({ kind: "hud", screenH: 1224, reading: { heading: { headingDeg: 123.4 }, pitch: null } }));

    t.r.ask({ hudMs: 250, targetMs: 250 });
    await vi.waitFor(() => expect(g.asks.at(-1)).toMatchObject({ hudMs: 250, targetMs: 250 }));
    const dark = new Uint8Array(200 * 100 * 3);
    const c = pack(dark, 3);
    g.s.write(Buffer.concat([header(AS_IT_IS, { x: 0, y: 0, w: 200, h: 100, screenW: 2176, screenH: 1224 }, c.length), c]));
    await vi.waitFor(() => expect(t.says.at(-1)).toMatchObject({ kind: "target", distLs: null }));
  });

  it("looks for a distance that does not show less and less often, and at once again when it is asked for anew", async () => {
    const t = reading({ hudMs: 0, targetMs: 250 });
    await vi.waitFor(() => expect(t.states()).toEqual(["waiting"]));
    const g = await game(t.pipe);
    await vi.waitFor(() => expect(g.asks.at(-1)).toMatchObject({ targetMs: 250 }));
    const c = pack(new Uint8Array(200 * 100 * 3), 3);
    const nothing = Buffer.concat([header(AS_IT_IS, { x: 0, y: 0, w: 200, h: 100, screenW: 2176, screenH: 1224 }, c.length), c]);
    for (let i = 1; i <= 8; i++) {
      expect(g.asks.at(-1)!.targetMs).toBe(250);
      g.s.write(nothing);
      await vi.waitFor(() => expect(t.says.filter((m) => m.kind === "target")).toHaveLength(i));
    }
    await vi.waitFor(() => expect(g.asks.at(-1)!.targetMs).toBe(1000));
    t.r.ask({ hudMs: 0, targetMs: 0 });
    t.r.ask({ hudMs: 0, targetMs: 250 });
    await vi.waitFor(() => expect(g.asks.at(-1)!.targetMs).toBe(250));
  });

  it("reads only the newest of several pictures that came meanwhile", async () => {
    const t = reading({ hudMs: 100, targetMs: 0 });
    await vi.waitFor(() => expect(t.states()).toEqual(["waiting"]));
    const g = await game(t.pipe);
    await vi.waitFor(() => expect(g.asks.length).toBe(1));
    const small = [11, 22, 33].map((deg) => {
      const pic = drawHud({ headingDeg: deg, headingBox: String(deg) });
      const b = pack(pic.ink, 1);
      return Buffer.concat([header(HUD_ALONE, pic, b.length), b]);
    });
    g.s.write(Buffer.concat(small));
    await vi.waitFor(() => expect(t.says.at(-1)).toMatchObject({ kind: "hud", reading: { heading: { headingDeg: 33 } } }));
    expect(t.says.filter((m) => m.kind === "hud").length).toBeLessThan(3);
  });

  it("lets go of something that is not the DLL, and of one that sends nonsense, and takes the next", async () => {
    const t = reading({ hudMs: 100, targetMs: 0 });
    await vi.waitFor(() => expect(t.states()).toEqual(["waiting"]));
    const other = await game(t.pipe, 0x12345678);
    await vi.waitFor(() => expect(other.closed()).toBe(true));
    expect(t.states()).not.toContain("on");

    const broken = await game(t.pipe);
    await vi.waitFor(() => expect(t.states().at(-1)).toBe("on"));
    broken.s.write(Buffer.alloc(HEADER_BYTES, 1));
    await vi.waitFor(() => expect(broken.closed()).toBe(true));
    await vi.waitFor(() => expect(t.states().at(-1)).toBe("waiting"));

    const g = await game(t.pipe);
    await vi.waitFor(() => expect(g.asks.length).toBe(1));
    expect(t.states().at(-1)).toBe("on");
  });

  it("says so when another EDEXO holds the pipe", async () => {
    const first = reading({ hudMs: 0, targetMs: 0 });
    await vi.waitFor(() => expect(first.states()).toEqual(["waiting"]));
    const says: HudReadSays[] = [];
    const second = startHudReading(first.pipe, (m) => says.push(m));
    open.push(second.stop);
    await vi.waitFor(() => expect(says).toEqual([{ kind: "state", state: "busy" }]));
  });
});
