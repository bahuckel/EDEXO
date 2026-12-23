/**
 * The HUD in the cockpit (electron/hudCockpit.cjs, owner test): EDEXO's HUD page drawn off screen, its frames sent to
 * the game's edexo_hud.dll down a local pipe, only while the DLL's settings file says `image = live`.
 *
 * The frame header is what native/edexo-hud/src/overlay.cpp reads (its self-test sends the same shape); the window is a
 * fake, the pipe a real one under a name of the test's own.
 */
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
type CockpitSlot = {
  sections: string[];
  surface: string;
  x: number;
  y: number;
  width: number;
  height: number;
  turn: number;
  tiltMode: "turn" | "slant" | "rotate";
  tilt: number;
  slant: number;
  pitch: number;
  yaw: number;
  roll: number;
  depth: number;
  brightness: number;
  opacity: number;
  shadow: number;
  behind: boolean;
};
type CockpitSettings = {
  enabled: boolean;
  place: "panel" | "texture";
  colour: "auto" | "linear" | "screen";
  slotMode: boolean;
  edit: number;
  giants: boolean;
  slots: CockpitSlot[];
};
const cockpitModule = require("../electron/hudCockpit.cjs") as {
  frameHeader: (w: number, h: number, flags: number, slot?: number) => Buffer;
  cockpitPage: (paths: string[], own?: string[], order?: string[]) => string;
  sectionOrderOf: (keys: unknown) => string[];
  readCockpitSettings: (text: string) => CockpitSettings;
  cleanCockpitSettings: (patch: Record<string, unknown>, base?: CockpitSettings) => CockpitSettings;
  cockpitPages: (s: CockpitSettings, paths: string[]) => Map<number, string>;
  cockpitIniText: (s: CockpitSettings) => string;
  cockpitWindowSize: (m: unknown, zoom?: number) => { width: number; height: number } | null;
  readSeenWidths: (text: string) => Map<number, number>;
  slotZoom: (width: number | undefined, sc: unknown) => number | null;
  steadyZoom: (
    st: { seen: { t: number; w: number }[]; zoom: number | null; grow: number },
    width: number | undefined,
    sc: unknown,
    detail: number,
    now: number,
  ) => number | null;
  cleanCockpitLook: (o: unknown) => Record<string, unknown> | null;
  COCKPIT_DEFAULTS: CockpitSettings;
  createHudCockpit: (deps: Record<string, unknown>) => {
    start: () => void;
    check: () => void;
    dispose: () => void;
    state: () => { wanted: boolean; page: string; pages: { slot: number; page: string }[]; clients: number; frames: number };
    getSettings: () => CockpitSettings & { file: string | null; fileFound: boolean };
    setSettings: (patch: Record<string, unknown>) => { ok: boolean; settings?: CockpitSettings; error?: string };
  };
  FRAME_MAGIC: number;
  HELLO_MAGIC: number;
  MAX_SLOTS: number;
  FLAG_PREMULTIPLIED: number;
  FLAG_BGRA: number;
};
const {
  frameHeader,
  cockpitPage,
  sectionOrderOf,
  readCockpitSettings,
  cleanCockpitSettings,
  cockpitPages,
  cockpitIniText,
  cockpitWindowSize,
  readSeenWidths,
  slotZoom,
  steadyZoom,
  cleanCockpitLook,
  COCKPIT_DEFAULTS,
  createHudCockpit,
  FRAME_MAGIC,
  HELLO_MAGIC,
  MAX_SLOTS,
  FLAG_PREMULTIPLIED,
  FLAG_BGRA,
} = cockpitModule;

describe("frame header", () => {
  it("is the 24 bytes the DLL reads: magic, version 1, size, flags, byte count", () => {
    const h = frameHeader(606, 1000, FLAG_PREMULTIPLIED | FLAG_BGRA);
    expect(h.length).toBe(24);
    expect(h.readUInt32LE(0)).toBe(FRAME_MAGIC);
    expect(h.subarray(0, 4).toString("latin1")).toBe("EDXH");
    expect([h.readUInt32LE(4), h.readUInt32LE(8), h.readUInt32LE(12), h.readUInt32LE(16)]).toEqual([1, 606, 1000, 3]);
    expect(h.readUInt32LE(20)).toBe(606 * 1000 * 4);
  });
});

describe("the DLL's settings", () => {
  it("ask for the live HUD only with `image = live`", () => {
    expect(readCockpitSettings("overlay = 1\r\nimage = live\r\n").enabled).toBe(true);
    expect(readCockpitSettings("image=LIVE").enabled).toBe(true);
    expect(readCockpitSettings("image = live ; EDEXO's own").enabled).toBe(true);
    expect(readCockpitSettings("image = test.png").enabled).toBe(false);
    expect(readCockpitSettings("; image = live\nimage = test.png").enabled).toBe(false);
    expect(readCockpitSettings("# image = live").enabled).toBe(false);
    expect(readCockpitSettings("").enabled).toBe(false);
  });
});

describe("the cockpit's settings (the launcher's d3d11 tab)", () => {
  it("read back what they wrote, the DLL's own keys included (slot 1 = the top-level keys)", () => {
    const s = cleanCockpitSettings({ enabled: true, slot: 1, sections: ["fss", "jump"], x: 1.25, y: -0.45, brightness: 0.45 });
    const text = cockpitIniText(s);
    expect(text).toContain("overlay = 1\r\nimage = live\r\nplace = panel\r\ncolour = auto\r\nslotmode = 0\r\nedit = 0\r\ngiants = 0\r\n");
    expect(text).toContain("surface = 2048x1280\r\nrect = 1.25 -0.45 0.29 0.79\r\nturn = 0\r\n");
    expect(text).toContain("sections = fss,jump\r\n");
    expect(text).not.toContain("slot2.");
    expect(readCockpitSettings(text)).toEqual(s);
  });
  it("are checked: unknown sections dropped, numbers clamped, odd values back to what they were", () => {
    const s = cleanCockpitSettings({
      slot: 1,
      sections: ["fss", "bogus", "fss", "notices"],
      x: -99,
      width: "0.5",
      opacity: 7,
      brightness: "lots",
      turn: 300,
      surface: "640x480",
      colour: "purple",
      place: "texture",
    });
    const one = s.slots[0]!;
    expect(one.sections).toEqual(["fss", "notices"]);
    expect([one.x, one.width, one.opacity, one.brightness, one.turn]).toEqual([-4, 0.5, 1, 1, 80]);
    expect([s.colour, one.surface, s.place]).toEqual(["auto", "2048x1280", "texture"]);
  });
  it("a file written by hand (the owner test's) still reads; nothing there = the defaults, off", () => {
    const hand = "overlay = 1\nsurface = 2048x1280\nrect = 1.25 -0.45 0.29 0.79\nimage = live\nplace = panel\nbrightness = 0.45\n";
    const s = readCockpitSettings(hand);
    expect(s).toMatchObject({ enabled: true, slotMode: false, edit: 0 });
    expect(s.slots).toHaveLength(1);
    expect(s.slots[0]).toMatchObject({ x: 1.25, y: -0.45, brightness: 0.45, sections: [], turn: 0 });
    expect(readCockpitSettings("")).toEqual(cleanCockpitSettings({}, COCKPIT_DEFAULTS));
  });
  it("the shadow behind the HUD (owner 2026-12-18): on by default at 0.5, kept per slot, 0 = off, written for the DLL", () => {
    const s = cleanCockpitSettings({});
    expect(s.slots[0]!.shadow).toBe(0.5);
    // A file from before the shadow (no key) reads with it on.
    expect(readCockpitSettings("overlay = 1\nrect = 1.25 -0.45 0.29 0.79\nimage = live\n").slots[0]!.shadow).toBe(0.5);
    const off = cleanCockpitSettings({ slot: 1, shadow: 0 }, s);
    expect(cockpitIniText(off)).toContain("\r\nshadow = 0\r\n");
    expect(readCockpitSettings(cockpitIniText(off)).slots[0]!.shadow).toBe(0);
    expect(cleanCockpitSettings({ slot: 1, shadow: 3 }, s).slots[0]!.shadow).toBe(1);
    const two = cleanCockpitSettings({ slotMode: true, addSlot: true }, cleanCockpitSettings({ slot: 1, shadow: 0.7 }, s));
    expect(cockpitIniText(two)).toContain("slot2.shadow = ");
    expect(readCockpitSettings(cockpitIniText(two)).slots.map((x) => x.shadow)).toEqual(two.slots.map((x) => x.shadow));
  });
  it("behind the game's HUD: off by default, per slot, written for the DLL and read back", () => {
    const s = cleanCockpitSettings({});
    expect(s.slots[0]!.behind).toBe(false);
    expect(cockpitIniText(s)).toContain("\r\nbehind = 0\r\n");
    // A file from before it (no key) reads as it always drew: in front.
    expect(readCockpitSettings("overlay = 1\nrect = 1.25 -0.45 0.29 0.79\nimage = live\n").slots[0]!.behind).toBe(false);
    let two = cleanCockpitSettings({ slotMode: true, addSlot: true }, s);
    two = cleanCockpitSettings({ slot: 2, behind: true }, two);
    expect(two.slots.map((x) => x.behind)).toEqual([false, true]);
    const text = cockpitIniText(two);
    expect(text).toContain("\r\nbehind = 0\r\n");
    expect(text).toContain("\r\nslot2.behind = 1\r\n");
    expect(readCockpitSettings(text)).toEqual(two);
    // Moving the slot leaves it behind; a value that is not a yes is a no.
    expect(cleanCockpitSettings({ slot: 2, x: 0.5 }, two).slots[1]!.behind).toBe(true);
    expect(cleanCockpitSettings({ slot: 2, behind: "yes" }, two).slots[1]!.behind).toBe(false);
  });
  it("the gas giant scanner: off until asked for, on with the cockpit HUD off, kept by every other change", () => {
    expect(readCockpitSettings("overlay = 1\nimage = live\n").giants).toBe(false);
    const s = cleanCockpitSettings({ giants: true });
    expect(s).toMatchObject({ enabled: false, giants: true });
    expect(cockpitIniText(s)).toMatch(/\r\noverlay = 0\r\n[^]*\r\ngiants = 1\r\n/);
    expect(cleanCockpitSettings({ enabled: true }, readCockpitSettings(cockpitIniText(s)))).toMatchObject({ enabled: true, giants: true });
  });
  it("the feed runs only while on: overlay = 0 stops it even with image = live", () => {
    expect(readCockpitSettings("overlay = 0\nimage = live").enabled).toBe(false);
    expect(readCockpitSettings("image = live").enabled).toBe(true);
  });
});

describe("HUD slots", () => {
  const base = readCockpitSettings("overlay = 1\nimage = live\nrect = 1.25 -0.45 0.29 0.79\nbrightness = 0.45\n");
  it("a new slot sits left of the last, with its look, a section no slot shows yet, and is the one being edited", () => {
    const s = cleanCockpitSettings({ slotMode: true, addSlot: true, taken: ["jump", "fss"] }, base);
    expect(s.slots).toHaveLength(2);
    expect(s.slots[1]).toMatchObject({ x: 0.91, y: -0.45, width: 0.29, brightness: 0.45, sections: ["bodies"] });
    expect(s.edit).toBe(2);
  });
  it("a slot's change touches that slot only", () => {
    let s = cleanCockpitSettings({ slotMode: true, addSlot: true }, base);
    s = cleanCockpitSettings({ slot: 2, y: 0.2, turn: 20, sections: ["notices"] }, s);
    expect(s.slots[0]).toEqual(base.slots[0]);
    expect(s.slots[1]).toMatchObject({ y: 0.2, turn: 20, sections: ["notices"] });
  });
  it("write and read back: slot K as slotK. keys, after slot 1's", () => {
    let s = cleanCockpitSettings({ slotMode: true, addSlot: true }, base);
    s = cleanCockpitSettings({ addSlot: true }, s);
    s = cleanCockpitSettings({ slot: 3, tiltMode: "rotate", yaw: -12.5, depth: 0.2 }, s);
    const text = cockpitIniText(s);
    expect(text).toContain("slotmode = 1\r\nedit = 3\r\n");
    expect(text).toContain("slot3.turn = -12.5\r\n");
    expect(text).toContain("slot3.depth = 0.2\r\n");
    // the DLL's turn is read back as the file has it
    expect(readCockpitSettings(text)).toEqual({ ...s, slots: s.slots.map((x, i) => (i === 2 ? { ...x, turn: -12.5 } : x)) });
  });
  // Owner 2026-12-15: "3D rotate" beside swing and slant, and closer / further without zooming.
  it("3D rotate: the DLL gets turn / pitch / roll only in that mode, its values kept while another angle is picked", () => {
    let s = cleanCockpitSettings({ slot: 1, tiltMode: "rotate", pitch: 20, yaw: -15, roll: 200, depth: -3 }, base);
    expect(s.slots[0]).toMatchObject({ tiltMode: "rotate", pitch: 20, yaw: -15, roll: 180, depth: -1 });
    let text = cockpitIniText(s);
    expect(text).toContain("turn = -15\r\npitch = 20\r\nroll = 180\r\ndepth = -1\r\ntiltmode = rotate\r\n");
    expect(readCockpitSettings(text).slots[0]).toMatchObject({ tiltMode: "rotate", pitch: 20, yaw: -15, roll: 180, depth: -1 });
    // swing again: the DLL flat (depth stays: every mode has it), the 3D values still in the file for later
    s = cleanCockpitSettings({ slot: 1, tiltMode: "turn" }, s);
    text = cockpitIniText(s);
    expect(text).toContain("turn = 0\r\npitch = 0\r\nroll = 0\r\ndepth = -1\r\ntiltmode = turn\r\n");
    expect(text).toContain("rotpitch = 20\r\nrotyaw = -15\r\nrotroll = 180\r\n");
    expect(readCockpitSettings(text).slots[0]).toMatchObject({ tiltMode: "turn", pitch: 20, yaw: -15, roll: 180, turn: 0 });
    // an unknown angle keeps the one before
    expect(cleanCockpitSettings({ slot: 1, tiltMode: "spin" }, s).slots[0]!.tiltMode).toBe("turn");
  });
  it("removing one renumbers the rest; slot 1 stays; the outline follows its slot", () => {
    let s = cleanCockpitSettings({ slotMode: true, addSlot: true }, base);
    s = cleanCockpitSettings({ addSlot: true }, s);
    const third = s.slots[2]!.sections;
    s = cleanCockpitSettings({ removeSlot: 2 }, s);
    expect(s.slots).toHaveLength(2);
    expect(s.slots[1]!.sections).toEqual(third);
    expect(s.edit).toBe(2);
    expect(cleanCockpitSettings({ removeSlot: 1 }, s).slots).toHaveLength(2);
  });
  it("no more than the most slots", () => {
    let s = cleanCockpitSettings({ slotMode: true }, base);
    for (let i = 0; i < MAX_SLOTS + 3; ++i) s = cleanCockpitSettings({ addSlot: true }, s);
    expect(s.slots).toHaveLength(MAX_SLOTS);
  });
  it("pages: slot 1 always (the windows' sections when it has none), the others only with slots on and a section", () => {
    let s = cleanCockpitSettings({ addSlot: true, taken: ["fss", "jump"] }, base);
    s = cleanCockpitSettings({ addSlot: true }, s);
    s = cleanCockpitSettings({ slot: 3, sections: [] }, s);
    expect([...cockpitPages(s, ["/hud-overlay.html?s=fss,jump"])]).toEqual([[0, "/hud-overlay.html?s=fss,jump&cockpit=1"]]);
    s = cleanCockpitSettings({ slotMode: true }, s);
    expect([...cockpitPages(s, ["/hud-overlay.html?s=fss,jump"])]).toEqual([
      [0, "/hud-overlay.html?s=fss,jump&cockpit=1"],
      [1, "/hud-overlay.html?s=bodies&cockpit=1"],
    ]);
  });
  it("frames: slot 1 stays version 1 (24 bytes); another slot is version 2 with its number", () => {
    expect(frameHeader(2, 2, 3).length).toBe(24);
    const h = frameHeader(2, 2, 3, 2);
    expect([h.length, h.readUInt32LE(4), h.readUInt32LE(24)]).toEqual([28, 2, 2]);
  });
});

describe("the off-screen page's size", () => {
  it("is the content's height and the HUD size's width, at the page zoom (1.5)", () => {
    expect(cockpitWindowSize({ h: 900, sc: 1 })).toEqual({ width: 606, height: 1350 });
    expect(cockpitWindowSize({ h: 900, sc: 1.2 })).toEqual({ width: 727, height: 1350 });
  });
  it("stays within bounds and waits for a page that measured nothing", () => {
    // The DLL takes 4,096 px a side and hangs up on more (overlay.cpp).
    expect(cockpitWindowSize({ h: 99999, sc: 9 })).toEqual({ width: 1212, height: 4096 });
    expect(cockpitWindowSize({ h: 3000, sc: 2 }, 3)).toEqual({ width: 2424, height: 4096 });
    expect(cockpitWindowSize({ h: 5, sc: 0 })).toEqual({ width: 606, height: 60 });
    expect(cockpitWindowSize(null)).toBeNull();
    expect(cockpitWindowSize({ h: 0, sc: 1 })).toBeNull();
  });
  it("is drawn a texel per screen pixel once the DLL measured the slot (owner 2026-12-15: softer than Electron)", () => {
    // his slot 1: HUD size 1.6, measured 530 px wide on his 3440x1440 screen
    const seen = readSeenWidths("; edexo_hud.dll: ...\r\nslot1 = 530\r\nslot2 = 612\r\nslot9 = 400\r\nbad = 3\r\n");
    expect([...seen.entries()]).toEqual([
      [0, 530],
      [1, 612],
    ]);
    const z = slotZoom(seen.get(0), 1.6)!;
    expect(z).toBe(0.82);
    expect(cockpitWindowSize({ h: 900, sc: 1.6 }, z)).toEqual({ width: 530, height: 738 });
    // not measured yet (an older DLL, or the slot not drawn): the old 1.5
    expect(slotZoom(undefined, 1.6)).toBeNull();
    // bounded either way
    expect(slotZoom(20, 1)).toBe(0.5);
    expect(slotZoom(99999, 1)).toBe(3);
  });
});

describe("the card order (Overlay > Card order)", () => {
  it("comes from the windows' layout keys; the merged page's key names no section", () => {
    expect(sectionOrderOf(["/hud-overlay.html", "/notices-overlay.html", "/jump-overlay.html?x=1", "/nope.html"])).toEqual([
      "notices",
      "jump",
    ]);
    expect(sectionOrderOf(null)).toEqual([]);
  });
  it("orders a page's cards; a section it does not name keeps its place after the rest", () => {
    expect(cockpitPage([], ["fss", "jump", "notices", "distance"], ["notices", "jump"])).toBe(
      "/hud-overlay.html?s=notices,jump,fss,distance&cockpit=1",
    );
    expect(cockpitPage(["/hud-overlay.html?s=fss,jump"], [], ["jump"])).toBe("/hud-overlay.html?s=jump,fss&cockpit=1");
  });
});

describe("the page the cockpit shows", () => {
  it("is the cockpit's own pick when it has one", () => {
    expect(cockpitPage(["/jump-overlay.html"], ["distance", "bogus", "fss"])).toBe("/hud-overlay.html?s=distance,fss&cockpit=1");
  });
  it("is one merged page with the open overlays' sections, in their order, each once", () => {
    expect(cockpitPage(["/hud-overlay.html?s=fss,jump,distance"])).toBe("/hud-overlay.html?s=fss,jump,distance&cockpit=1");
    expect(cockpitPage(["/jump-overlay.html", "/hud-overlay.html?s=fss,jump", "/nope.html"])).toBe(
      "/hud-overlay.html?s=jump,fss&cockpit=1",
    );
  });
  it("is every section when no overlay is known", () => {
    expect(cockpitPage([])).toBe("/hud-overlay.html?cockpit=1");
  });
});

type Painter = (e: unknown, dirty: unknown, image: { getSize: () => { width: number; height: number }; toBitmap: () => Buffer }) => void;

/** A BrowserWindow that records what it was asked for and lets the test paint. */
function fakeElectron() {
  type Made = {
    options: { transparent?: boolean; webPreferences: Record<string, unknown> };
    url: string;
    destroyed: boolean;
    paint: Painter | null;
    rate: number;
    scripts: string[];
    /** What the page measures, its zoom and the window's size. */
    page: { h: number; sc: number } | null;
    zooms: number[];
    size: [number, number];
  };
  const made: Made[] = [];
  class FakeWindow {
    rec: Made;
    webContents: Record<string, unknown>;
    constructor(options: Made["options"]) {
      this.rec = { options, url: "", destroyed: false, paint: null, rate: 0, scripts: [], page: null, zooms: [], size: [606, 1001] };
      made.push(this.rec);
      const rec = this.rec;
      this.webContents = {
        setFrameRate: (n: number) => (rec.rate = n),
        on: (ev: string, fn: Painter) => {
          if (ev === "paint") rec.paint = fn;
        },
        setWindowOpenHandler: () => {},
        // the page's own hook for the Look answers 1 once it is there (main.tsx)
        executeJavaScript: (code: string) => {
          rec.scripts.push(code);
          return Promise.resolve(code.includes("__edexoCockpitLook") ? 1 : rec.page);
        },
        setZoomFactor: (z: number) => rec.zooms.push(z),
      };
    }
    loadURL(url: string) {
      this.rec.url = url;
      return Promise.resolve();
    }
    getSize() {
      return this.rec.size;
    }
    setSize(w: number, h: number) {
      this.rec.size = [w, h];
    }
    isDestroyed() {
      return this.rec.destroyed;
    }
    destroy() {
      this.rec.destroyed = true;
    }
  }
  return { made, BrowserWindow: FakeWindow };
}

/** One frame read from the pipe, as the DLL reads it. */
function readFrame(pipe: string): Promise<{ header: Buffer; pixels: Buffer; sock: net.Socket }> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(pipe);
    let buf = Buffer.alloc(0);
    sock.on("error", reject);
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length >= 24 && buf.length >= 24 + buf.readUInt32LE(20))
        resolve({ header: buf.subarray(0, 24), pixels: buf.subarray(24, 24 + buf.readUInt32LE(20)), sock });
    });
  });
}

/** The window the feed made (the test fails here if there is none). */
function only<T>(list: T[]): T {
  const x = list[0];
  if (!x) throw new Error("no window was made");
  return x;
}

const until = async (ok: () => boolean, ms = 2000) => {
  const t = Date.now();
  while (!ok()) {
    if (Date.now() - t > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe("the cockpit feed", () => {
  const dirs: string[] = [];
  const stops: (() => void)[] = [];
  afterEach(() => {
    for (const s of stops.splice(0)) s();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function setup() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "edexo-cockpit-"));
    dirs.push(dir);
    const ini = path.join(dir, "edexo_hud.ini");
    const pipe = `\\\\.\\pipe\\edexo-hud-test-${process.pid}-${dirs.length}`;
    const fake = fakeElectron();
    const cockpit = createHudCockpit({
      electron: { BrowserWindow: fake.BrowserWindow },
      getBaseUrl: () => "http://127.0.0.1:17999",
      getPathnames: () => ["/hud-overlay.html?s=fss,jump"],
      iniPath: ini,
      pipeName: pipe,
      setInterval: () => null,
    });
    stops.push(() => cockpit.dispose());
    return { ini, pipe, fake, cockpit };
  }

  it("keeps the d3d11 HUD's own Look apart from the DLL's file and hands it to every slot's page (owner 2026-12-15)", async () => {
    const { ini, fake, cockpit } = setup();
    writeFileSync(ini, "overlay = 1\nimage = live\n");
    cockpit.check();
    const before = readFileSync(ini, "utf8");
    const r = cockpit.setSettings({ look: { theme: { preset: "blue", text: "#FFFFFF" }, scale: 1.2, opacity: 0.6, compact: true, hudType: "elite", credit: "bottom", tilt: 30 } }) as unknown as {
      ok: boolean;
      settings: { look: unknown };
    };
    expect(r.ok).toBe(true);
    const want = { theme: { preset: "blue", text: "#ffffff" }, opacity: 0.6, compact: true, hudType: "elite", credit: "bottom" };
    expect(r.settings.look).toEqual(want);
    expect((cockpit.getSettings() as unknown as { look: unknown }).look).toEqual(want);
    // not the DLL's business: its file is not written
    expect(readFileSync(ini, "utf8")).toBe(before);
    const w = only(fake.made);
    // with the slot's own angle (flat until set); the Look's tilt key is not taken from the Look
    await until(() => w.scripts.some((c) => c.includes(JSON.stringify({ ...want, scale: 1, tiltMode: "turn", tilt: 0, slant: 0 }))));
  });

  it("gives each slot the Electron HUD's swing / slant of its own, in place of the DLL's turn (owner 2026-12-15)", async () => {
    const { ini, fake, cockpit } = setup();
    // an older file with a DLL turn: set back to 0 at start
    writeFileSync(ini, "overlay = 1\nimage = live\nrect = 1.25 -0.45 0.29 0.79\nturn = 10\n");
    cockpit.start();
    expect(readFileSync(ini, "utf8")).toMatch(/^turn = 0$/m);
    cockpit.setSettings({ slot: 1, tiltMode: "slant", slant: -40, tilt: 12 });
    const text = readFileSync(ini, "utf8");
    expect(text).toMatch(/^tiltmode = slant$/m);
    expect(text).toMatch(/^slant = -15$/m); // clamped
    expect(text).toMatch(/^tilt = 12$/m);
    const slot = (cockpit.getSettings() as unknown as { slots: { tiltMode: string; tilt: number; slant: number }[] }).slots[0]!;
    expect([slot.tiltMode, slot.tilt, slot.slant]).toEqual(["slant", 12, -15]);
    const w = only(fake.made);
    await until(() => w.scripts.some((c) => c.includes('"tiltMode":"slant","tilt":12,"slant":-15')));
  });

  it("3D rotate: the page is drawn flat, the DLL turns it; a 3D rotate slot keeps its turn at start", async () => {
    const { ini, fake, cockpit } = setup();
    writeFileSync(ini, "overlay = 1\nimage = live\nrect = 1.25 -0.45 0.29 0.79\nturn = 10\ntiltmode = rotate\nrotyaw = 10\ntilt = 20\n");
    cockpit.start();
    expect(readFileSync(ini, "utf8")).toMatch(/^turn = 10$/m);
    const w = only(fake.made);
    await until(() => w.scripts.some((c) => c.includes('"tiltMode":"turn","tilt":0,"slant":0')));
  });

  it("keeps a slot's size steady: the largest width of the last minute, grown after 3 s, shrunk after a minute (owner 2026-12-15: the HUD jumped)", () => {
    const st = { seen: [] as { t: number; w: number }[], zoom: null as number | null, grow: 0 };
    const at = (sec: number) => sec * 1000;
    // first measurement: drawn at once, 1.25x the 400 px it shows (HUD size 1: 404 css px across)
    expect(steadyZoom(st, 400, 1, 1.25, at(0))).toBe(1.25);
    // looking away (the panel partly off screen measures 150 px): no change
    for (let t = 1; t < 30; t++) expect(steadyZoom(st, 150, 1, 1.25, at(t))).toBeNull();
    // leaning in: 500 px (25 % more) must hold for 3 s
    expect(steadyZoom(st, 500, 1, 1.25, at(30))).toBeNull();
    expect(steadyZoom(st, 500, 1, 1.25, at(31))).toBeNull();
    expect(steadyZoom(st, 500, 1, 1.25, at(32))).toBe(1.54);
    // small moves inside the band: nothing
    expect(steadyZoom(st, 470, 1, 1.25, at(40))).toBeNull();
    // a whole minute smaller: shrinks
    let z: number | null = null;
    for (let t = 41; t <= 110 && z == null; t++) z = steadyZoom(st, 300, 1, 1.25, at(t));
    expect(z).toBe(0.93);
  });

  it("takes only a valid Look", () => {
    expect(cleanCockpitLook(null)).toBeNull();
    expect(cleanCockpitLook({ detail: 1.5 })).toEqual({ detail: 1.5 });
    expect(cleanCockpitLook({ detail: 7 })).toEqual({});
    expect(cleanCockpitLook({ opacity: -1, hudType: "weird", credit: 3, compact: "yes", theme: { preset: "a b", accent: "red" } })).toEqual({
      opacity: 0.1,
      theme: {},
    });
  });

  it("does nothing while the DLL's settings name a file", () => {
    const { ini, fake, cockpit } = setup();
    writeFileSync(ini, "overlay = 1\nimage = test.png\n");
    cockpit.check();
    expect(fake.made).toHaveLength(0);
    expect(cockpit.state().wanted).toBe(false);
  });

  it("with `image = live`: draws the HUD page off screen and sends its frames down the pipe", async () => {
    const { ini, pipe, fake, cockpit } = setup();
    writeFileSync(ini, "overlay = 1\nimage = live\n");
    cockpit.check();
    expect(fake.made).toHaveLength(1);
    const w = only(fake.made);
    expect(w.url).toBe("http://127.0.0.1:17999/hud-overlay.html?s=fss,jump&cockpit=1");
    expect(w.options.webPreferences).toMatchObject({ offscreen: true, sandbox: true, partition: "hud-cockpit-1" });
    expect(w.options.webPreferences.preload).toBeUndefined();
    expect(w.options.transparent).toBe(true);

    const got = readFrame(pipe);
    await until(() => cockpit.state().clients === 1);
    const px = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    w.paint!(null, null, { getSize: () => ({ width: 2, height: 1 }), toBitmap: () => px });
    const { header, pixels, sock } = await got;
    sock.destroy();
    expect(header.readUInt32LE(0)).toBe(FRAME_MAGIC);
    expect([header.readUInt32LE(8), header.readUInt32LE(12), header.readUInt32LE(16)]).toEqual([2, 1, 3]);
    expect([...pixels]).toEqual([...px]);
  });

  it("a DLL connecting later gets the last frame at once", async () => {
    const { ini, pipe, fake, cockpit } = setup();
    writeFileSync(ini, "image = live\n");
    cockpit.check();
    const first = readFrame(pipe);
    await until(() => cockpit.state().clients === 1);
    only(fake.made).paint!(null, null, { getSize: () => ({ width: 1, height: 1 }), toBitmap: () => Buffer.from([9, 9, 9, 9]) });
    (await first).sock.destroy();
    const again = await readFrame(pipe);
    again.sock.destroy();
    expect([...again.pixels]).toEqual([9, 9, 9, 9]);
  });

  it("stops (window gone, pipe closed) when the settings stop asking", async () => {
    const { ini, pipe, fake, cockpit } = setup();
    writeFileSync(ini, "image = live\n");
    cockpit.check();
    const sock = net.connect(pipe);
    const closed = new Promise((r) => sock.on("close", r));
    sock.on("error", () => {});
    await until(() => cockpit.state().clients === 1);
    writeFileSync(ini, "image = test.png ; back to the file\n");
    cockpit.check();
    expect(only(fake.made).destroyed).toBe(true);
    await closed;
    expect(cockpit.state()).toMatchObject({ wanted: false, clients: 0 });
  });

  it("the launcher's changes are written to the DLL's file and start the feed", () => {
    const { ini, fake, cockpit } = setup();
    expect(cockpit.getSettings()).toMatchObject({ enabled: false, fileFound: false });
    const r = cockpit.setSettings({ enabled: true, slot: 1, sections: ["notices"], y: -0.5 });
    expect(r.ok).toBe(true);
    const text = readFileSync(ini, "utf8");
    expect(text).toContain("overlay = 1");
    expect(text).toContain("sections = notices");
    const got = cockpit.getSettings();
    expect(got).toMatchObject({ enabled: true, fileFound: true });
    expect(got.slots[0]).toMatchObject({ sections: ["notices"], y: -0.5 });
    expect(only(fake.made).url).toBe("http://127.0.0.1:17999/hud-overlay.html?s=notices&cockpit=1");
    cockpit.setSettings({ enabled: false });
    expect(only(fake.made).destroyed).toBe(true);
  });

  it("HUD slots: a page per slot; a slot's frames reach only a DLL that said hello", async () => {
    const { pipe, fake, cockpit } = setup();
    cockpit.setSettings({ enabled: true, slotMode: true, addSlot: true, taken: ["fss", "jump"] });
    expect(cockpit.state().pages).toEqual([
      { slot: 1, page: "/hud-overlay.html?s=fss,jump&cockpit=1" },
      { slot: 2, page: "/hud-overlay.html?s=bodies&cockpit=1" },
    ]);
    expect(fake.made).toHaveLength(2);
    const [one, two] = fake.made;
    // an older DLL: no hello, slot 1 only
    const old = net.connect(pipe);
    const oldBytes: Buffer[] = [];
    old.on("data", (d) => oldBytes.push(d));
    old.on("error", () => {});
    await until(() => cockpit.state().clients === 1);
    one!.paint!(null, null, { getSize: () => ({ width: 1, height: 1 }), toBitmap: () => Buffer.from([1, 1, 1, 1]) });
    two!.paint!(null, null, { getSize: () => ({ width: 1, height: 1 }), toBitmap: () => Buffer.from([2, 2, 2, 2]) });
    // a slot DLL: says hello, then gets slot 2's last frame
    const fresh = net.connect(pipe);
    let got = Buffer.alloc(0);
    fresh.on("data", (d) => (got = Buffer.concat([got, d])));
    fresh.on("error", () => {});
    const hello = Buffer.alloc(8);
    hello.writeUInt32LE(HELLO_MAGIC, 0);
    hello.writeUInt32LE(2, 4);
    fresh.write(hello);
    await until(() => got.length >= 28 + 4 + 24 + 4);
    await new Promise((r) => setTimeout(r, 50));
    old.destroy();
    fresh.destroy();
    const oldAll = Buffer.concat(oldBytes);
    expect(oldAll.length).toBe(24 + 4);
    expect(oldAll.readUInt32LE(4)).toBe(1);
    // slot 1 at connect (v1), slot 2 after the hello (v2, slot 1 = 0-based)
    expect(got.readUInt32LE(4)).toBe(1);
    const second = got.subarray(28);
    expect([second.readUInt32LE(4), second.readUInt32LE(24), second[28]]).toEqual([2, 1, 2]);
    cockpit.setSettings({ slotMode: false });
    expect(two!.destroyed).toBe(true);
    expect(one!.destroyed).toBe(false);
  });

  it("a tall page is drawn smaller, so the DLL still takes its picture, and sharp again once it is short", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const { ini, fake, cockpit } = setup();
      writeFileSync(ini, "overlay = 1\nimage = live\n");
      // his slot, 530 px wide on the screen, at the default Detail 2: zoom 2.63
      writeFileSync(path.join(path.dirname(ini), "edexo_hud.seen"), "slot1 = 530\n");
      cockpit.check();
      const w = only(fake.made);
      const fit = async (h: number) => {
        w.page = { h, sc: 1 };
        await vi.advanceTimersByTimeAsync(1000);
        await until(() => Math.abs(w.size[1] - Math.min(3000, h) * w.zooms.at(-1)!) <= 2);
        return { zoom: w.zooms.at(-1), width: w.size[0], height: w.size[1], changes: w.zooms.length };
      };
      expect(await fit(900)).toEqual({ zoom: 2.63, width: 1063, height: 2367, changes: 1 });
      expect(await fit(2000)).toEqual({ zoom: 2, width: 808, height: 4000, changes: 2 });
      // a line more or less moves nothing
      expect((await fit(2040)).changes).toBe(2);
      expect((await fit(1800)).changes).toBe(2);
      expect(await fit(9000)).toEqual({ zoom: 1.3, width: 525, height: 3900, changes: 3 });
      expect(await fit(900)).toEqual({ zoom: 2.63, width: 1063, height: 2367, changes: 4 });
      // right at the limit, a line coming and going makes it smaller once and then leaves it alone
      expect(await fit(1540)).toMatchObject({ zoom: 2.6, changes: 5 });
      expect((await fit(1500)).changes).toBe(5);
      expect((await fit(1540)).changes).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a picture larger than the DLL takes is not sent: the DLL would hang up, and every slot's HUD with it", async () => {
    const { ini, pipe, fake, cockpit } = setup();
    writeFileSync(ini, "image = live\n");
    cockpit.check();
    const sock = net.connect(pipe);
    let bytes = 0;
    sock.on("data", (d) => (bytes += d.length));
    sock.on("error", () => {});
    await until(() => cockpit.state().clients === 1);
    only(fake.made).paint!(null, null, { getSize: () => ({ width: 1, height: 4097 }), toBitmap: () => Buffer.alloc(4097 * 4) });
    await new Promise((r) => setTimeout(r, 50));
    expect(bytes).toBe(0);
    only(fake.made).paint!(null, null, { getSize: () => ({ width: 1, height: 4096 }), toBitmap: () => Buffer.alloc(4096 * 4) });
    await until(() => bytes === 24 + 4096 * 4);
    sock.destroy();
  });

  it("a frame of the wrong size is not sent", async () => {
    const { ini, pipe, fake, cockpit } = setup();
    writeFileSync(ini, "image = live\n");
    cockpit.check();
    const sock = net.connect(pipe);
    let bytes = 0;
    sock.on("data", (d) => (bytes += d.length));
    sock.on("error", () => {});
    await until(() => cockpit.state().clients === 1);
    only(fake.made).paint!(null, null, { getSize: () => ({ width: 4, height: 4 }), toBitmap: () => Buffer.alloc(8) });
    await new Promise((r) => setTimeout(r, 50));
    sock.destroy();
    expect(bytes).toBe(0);
  });
});
