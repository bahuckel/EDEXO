/**
 * The HUD in the cockpit (electron/hudCockpit.cjs, owner test): EDEXO's HUD page drawn off screen, its frames sent to
 * the game's edexo_hud.dll down a local pipe, only while the DLL's settings file says `image = live`.
 *
 * The frame header is what native/edexo-hud/src/overlay.cpp reads (its self-test sends the same shape); the window is a
 * fake, the pipe a real one under a name of the test's own.
 */
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  hidden?: boolean;
};
type CockpitSettings = {
  enabled: boolean;
  shown: boolean;
  place: "panel" | "texture";
  colour: "auto" | "linear" | "screen";
  slotMode: boolean;
  edit: number;
  giants: boolean;
  hideFocus: boolean;
  gameLight: boolean;
  ownOrder: boolean;
  slots: CockpitSlot[];
  where?: string;
  lent?: (Partial<CockpitSlot> | null)[];
};
const cockpitModule = { ...require("../electron/hudPageSize.cjs"), ...require("../electron/hudCockpit.cjs") } as {
  frameHeader: (w: number, h: number, flags: number, slot?: number) => Buffer;
  cockpitPage: (paths: string[], own?: string[], order?: string[]) => string;
  sectionOrderOf: (keys: unknown) => string[];
  readCockpitSettings: (text: string) => CockpitSettings;
  cleanCockpitSettings: (patch: Record<string, unknown>, base?: CockpitSettings) => CockpitSettings;
  cockpitPages: (s: CockpitSettings, paths: string[], order?: string[]) => Map<number, string>;
  cockpitIniText: (s: CockpitSettings, light?: number | null, where?: string) => string;
  cockpitWindowSize: (m: unknown, zoom?: number) => { width: number; height: number } | null;
  readSeenWidths: (text: string) => Map<number, number>;
  readSeenTall: (text: string) => Map<number, number>;
  steadyTall: (st: { seen: { t: number; r: number }[]; use: number | null }, ratio: number | undefined, now: number) => number | null;
  pageMaxHeight: (ratio: number) => number;
  slotZoom: (width: number | undefined, sc: unknown) => number | null;
  steadyZoom: (
    st: { seen: { t: number; w: number }[]; zoom: number | null; grow: number },
    width: number | undefined,
    sc: unknown,
    detail: number,
    now: number,
    flat?: boolean,
  ) => number | null;
  cleanCockpitLook: (o: unknown) => Record<string, unknown> | null;
  COCKPIT_DEFAULTS: CockpitSettings;
  createHudCockpit: (deps: Record<string, unknown>) => {
    start: () => void;
    check: () => void;
    setGuiFocus: (focus: number) => void;
    setGameFront: (front: boolean) => void;
    setRhino: (inside: boolean) => void;
    dispose: () => void;
    state: () => { wanted: boolean; page: string; pages: { slot: number; page: string }[]; clients: number; frames: number };
    getSettings: () => CockpitSettings & { file: string | null; fileFound: boolean };
    setSettings: (patch: Record<string, unknown>) => { ok: boolean; settings?: CockpitSettings; error?: string; wait?: number };
  };
  FRAME_MAGIC: number;
  HELLO_MAGIC: number;
  MAX_SLOTS: number;
  FLAG_PREMULTIPLIED: number;
  FLAG_BGRA: number;
  FRAME_VERSION_AWAY: number;
  FRAME_VERSION_SIZE: number;
  FRAME_VERSION_PART: number;
  FRAME_VERSION_SWEEP: number;
  changedPart: (was: Buffer, px: Buffer, width: number, height: number) => { x: number; y: number; width: number; height: number } | null;
  RHINO_SIZE: number;
  AWAY_FADE_MS: number;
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
  readSeenTall,
  steadyTall,
  pageMaxHeight,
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
  FRAME_VERSION_AWAY,
  FRAME_VERSION_SIZE,
  FRAME_VERSION_PART,
  FRAME_VERSION_SWEEP,
  changedPart,
  RHINO_SIZE,
  AWAY_FADE_MS,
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

describe("hidden by hand", () => {
  const three = () => cleanCockpitSettings({ enabled: true, slotMode: true, slots: [{ sections: ["jump"] }, { sections: ["fss"], opacity: 0.8, shadow: 0.3 }, { sections: ["notices"] }] as never });

  it("a hidden slot keeps what it is, has no page and nothing the DLL could draw, and the next slot is none", () => {
    const s = cleanCockpitSettings({ slot: 2, hidden: true }, three());
    expect(s.slots[1]).toEqual({ ...three().slots[1], hidden: true });
    const text = cockpitIniText(s);
    expect(text).toContain("slot2.opacity = 0\r\nslot2.shadow = 0\r\nslot2.ownopacity = 0.8\r\nslot2.ownshadow = 0.3\r\nslot2.hidden = 1\r\n");
    expect(readCockpitSettings(text)).toEqual(s);
    expect([...cockpitPages(s, []).keys()]).toEqual([0, 2]);
    expect([...cockpitPages(cleanCockpitSettings({ slot: 1, hidden: true }, three()), ["/fss-scan-overlay.html"]).keys()]).toEqual([1, 2]);
    expect(cleanCockpitSettings({ slot: 2, hidden: false }, s)).toEqual(three());
    const last = cleanCockpitSettings({ slot: 3, hidden: true }, three());
    expect(cleanCockpitSettings({ addSlot: true }, last).slots[3]!.hidden).toBeUndefined();
    // whole slots, as a profile brings them: one that says nothing of it is shown
    expect(cleanCockpitSettings({ slots: three().slots }, s)).toEqual(three());
  });

  it("slot 1 alone is not hidden by it", () => {
    const s = cleanCockpitSettings({ slot: 1, hidden: true, slotMode: false }, three());
    expect([...cockpitPages(s, []).keys()]).toEqual([0]);
    expect(cockpitIniText(s)).toContain("\r\nopacity = 1\r\n");
    expect(readCockpitSettings(cockpitIniText(s))).toEqual(s);
  });

  it("all of it, in the file; a file from before has it shown", () => {
    const s = cleanCockpitSettings({ shown: false }, three());
    expect(readCockpitSettings(cockpitIniText(s))).toEqual(s);
    expect(readCockpitSettings("overlay = 1\nimage = live\n").shown).toBe(true);
  });
});

describe("the cockpit's settings (the launcher's d3d11 tab)", () => {
  it("read back what they wrote, the DLL's own keys included (slot 1 = the top-level keys)", () => {
    const s = cleanCockpitSettings({ enabled: true, slot: 1, sections: ["fss", "jump"], x: 1.25, y: -0.45, brightness: 0.45 });
    const text = cockpitIniText(s);
    expect(text).toContain("overlay = 1\r\nimage = live\r\nshown = 1\r\nplace = panel\r\ncolour = auto\r\nslotmode = 0\r\nedit = 0\r\ngiants = 0\r\nhidefocus = 1\r\n");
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
    // The one being placed keeps its outline when an earlier one goes.
    s = cleanCockpitSettings({ addSlot: true }, s);
    expect(s.edit).toBe(3);
    expect(cleanCockpitSettings({ removeSlot: 2 }, s).edit).toBe(2);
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

describe("a slot's own order", () => {
  const order = ["notices", "jump", "fss"];
  const old = "overlay = 1\nimage = live\nslots = 2\nslotmode = 1\nsections = fss,jump\nslot2.rect = 0.5 0 0.29 0.79\nslot2.sections = distance,fss,notices\n";
  const pages = (text: string, by = order) => [...cockpitPages(readCockpitSettings(text), [], by).values()].map((p) => /s=([^&]*)/.exec(p)![1]);

  it("starts as the card order a file from before 1.4.10 was shown in", () => {
    expect(readCockpitSettings(old).ownOrder).toBe(false);
    expect(pages(old)).toEqual(["jump,fss", "notices,fss,distance"]);
  });
  it("is as listed from then on, whatever the card order", () => {
    const own = cockpitIniText({ ...readCockpitSettings(old), ownOrder: true });
    expect(readCockpitSettings(own).ownOrder).toBe(true);
    expect(pages(own)).toEqual(["fss,jump", "distance,fss,notices"]);
    expect(pages(own, ["jump"])).toEqual(["fss,jump", "distance,fss,notices"]);
  });
  it("leaves slot 1 with the windows' cards to their order", () => {
    const follows = { ...COCKPIT_DEFAULTS, ownOrder: true };
    expect([...cockpitPages(follows, ["/hud-overlay.html?s=fss,jump"], order).values()]).toEqual(["/hud-overlay.html?s=jump,fss&cockpit=1"]);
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

type Page = { size: [number, number]; zooms: number[]; first: number };
/** The zoom a page is at: what it was told last, or the one it started with. */
const zoomOf = (w: Page) => w.zooms.at(-1) ?? w.first;
/** How wide the page is laid out (css px). */
const wide = (w: Page) => Math.round(w.size[0] / zoomOf(w));

/** A BrowserWindow that records what it was asked for and lets the test paint. */
function fakeElectron() {
  type Made = {
    options: { width: number; height: number; transparent?: boolean; webPreferences: Record<string, unknown> };
    url: string;
    destroyed: boolean;
    paint: Painter | null;
    rate: number;
    scripts: string[];
    /** What the page measures, its zoom and the window's size. */
    page: { h: number; sc: number; w?: number; data?: boolean; moving?: boolean } | null;
    zooms: number[];
    /** The zoom it starts with: the slots' pages share a process, and its arguments are those of the first page. */
    first: number;
    size: [number, number];
    /** How often the feed asked the page to paint itself again, and the page's own "loaded". */
    repaints: number;
    /** Paints itself when asked to, as a page does; else the test paints. */
    paints: boolean;
    loaded: (() => void) | null;
    gone: ((e: null, d: { reason: string }) => void) | null;
    /** What its preload passes on. */
    says: ((e: null, what: string, said: unknown) => void) | null;
  };
  const made: Made[] = [];
  class FakeWindow {
    rec: Made;
    webContents: Record<string, unknown>;
    constructor(options: Made["options"]) {
      const first = made[0]?.first ?? Number((options.webPreferences.additionalArguments as string[])[0]!.split("=")[1]);
      this.rec = { options, url: "", destroyed: false, paint: null, rate: 0, scripts: [], page: null, zooms: [], first, size: [options.width, options.height], repaints: 0, paints: false, loaded: null, gone: null, says: null };
      made.push(this.rec);
      const rec = this.rec;
      this.webContents = {
        setFrameRate: (n: number) => (rec.rate = n),
        on: (ev: string, fn: Painter) => {
          if (ev === "paint") rec.paint = fn;
          if (ev === "did-finish-load") rec.loaded = fn as unknown as () => void;
          if (ev === "ipc-message") rec.says = fn as unknown as Made["says"];
          if (ev === "render-process-gone") rec.gone = fn as unknown as Made["gone"];
        },
        invalidate: () => {
          ++rec.repaints;
          if (rec.paints) queueMicrotask(() => rec.paint!(null, null, { getSize: () => ({ width: 1, height: 1 }), toBitmap: () => Buffer.alloc(4, 255) }));
        },
        setWindowOpenHandler: () => {},
        // the page's own hook for the Look answers 1 once it is there (main.tsx)
        executeJavaScript: (code: string) => {
          rec.scripts.push(code);
          if (code.includes("__edexoCockpitLook")) return Promise.resolve(1);
          const zoom = zoomOf(rec);
          return Promise.resolve({ data: true, w: rec.size[0] / zoom, wh: rec.size[1] / zoom, ...(rec.page ?? { h: 667, sc: 1 }) });
        },
        send: (what: string, z: number) => what === "cockpit-zoom" && rec.zooms.push(z),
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

  function setup(more: Record<string, unknown> = {}) {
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
      ...more,
    });
    stops.push(() => cockpit.dispose());
    /** Every page drawn as it stays, seen by nobody: from here on its pictures go out as they come. */
    const drawn = async () => {
      for (const w of fake.made) {
        if (w.destroyed) continue;
        w.repaints = 0;
        await until(() => w.repaints > 0);
        w.paint!(null, null, picture(255));
      }
    };
    return { ini, pipe, fake, cockpit, drawn };
  }
  it("leaves everything as it is while another program holds the settings file", () => {
    const { ini, cockpit } = setup();
    expect(cockpit.setSettings({ enabled: true, slots: [{ x: 1.5 }] }).ok).toBe(true);
    const kept = readFileSync(ini, "utf8");
    // Held: there, and not to be read. A folder in its place reads the same way.
    rmSync(ini);
    mkdirSync(ini);
    cockpit.check();
    expect(cockpit.state().wanted).toBe(true);
    expect(cockpit.getSettings()).toEqual({ unavailable: true });
    expect(cockpit.setSettings({ slots: [{ brightness: 0.5 }] })).toMatchObject({ ok: false, error: expect.stringContaining("holds the settings file") });
    rmSync(ini, { recursive: true });
    writeFileSync(ini, kept);
    cockpit.check();
    expect(cockpit.getSettings()).toMatchObject({ enabled: true, slots: [{ x: 1.5 }] });
  });

  /** A DLL on the pipe that says the version it knows; `slow`: it does not read yet. */
  async function dll(pipe: string, cockpit: ReturnType<typeof createHudCockpit>, version: number, slow = false) {
    const had = cockpit.state().clients;
    const sock = net.connect(pipe);
    let bytes = Buffer.alloc(0);
    sock.on("error", () => {});
    sock.on("data", (d) => (bytes = Buffer.concat([bytes, d])));
    if (slow) sock.pause();
    const hello = Buffer.alloc(8);
    hello.writeUInt32LE(HELLO_MAGIC, 0);
    hello.writeUInt32LE(version, 4);
    sock.write(hello);
    stops.push(() => sock.destroy());
    await until(() => cockpit.state().clients === had + 1);
    await rest(); // the hello is read
    /** The pictures so far, each by its slot and its first byte. */
    const pictures = () => {
      const out: [number, number][] = [];
      for (let at = 0; at + 24 <= bytes.length; ) {
        const v = bytes.readUInt32LE(at + 4), size = bytes.readUInt32LE(at + 20), head = v === 2 ? 28 : 24;
        if (size && at + head + size > bytes.length) break;
        if (size) out.push([v === 2 ? bytes.readUInt32LE(at + 24) : 0, bytes[at + head]!]);
        at += head + size;
      }
      return out;
    };
    /** Their width and height. */
    const sizes = () => {
      const out: [number, number][] = [];
      for (let at = 0; at + 24 <= bytes.length; ) {
        const size = bytes.readUInt32LE(at + 20);
        if (size) out.push([bytes.readUInt32LE(at + 8), bytes.readUInt32LE(at + 12)]);
        at += size + (bytes.readUInt32LE(at + 4) === 2 ? 28 : 24);
      }
      return out;
    };
    return { sock, pictures, sizes };
  }
  const rest = () => new Promise((r) => setTimeout(r, 50));
  /** Long enough for a page that paints itself to be as it stays. */
  const settled = () => new Promise((r) => setTimeout(r, 450));
  /** A DLL on the pipe and the messages without a picture it got: version, two values, size. */
  async function listener(pipe: string, cockpit: ReturnType<typeof createHudCockpit>, version: number) {
    const had = cockpit.state().clients;
    const sock = net.connect(pipe);
    const got: number[][] = [];
    let bytes = 0;
    sock.on("error", () => {});
    sock.on("data", (d) => {
      bytes += d.length;
      for (let at = 0; at + 24 <= d.length; at += 24)
        got.push([d.readUInt32LE(at + 4), d.readUInt32LE(at + 8), d.readUInt32LE(at + 12), d.readUInt32LE(at + 20)]);
    });
    const hello = Buffer.alloc(8);
    hello.writeUInt32LE(HELLO_MAGIC, 0);
    hello.writeUInt32LE(version, 4);
    sock.write(hello);
    stops.push(() => sock.destroy());
    await until(() => cockpit.state().clients === had + 1);
    await rest(); // the hello is read
    return { sock, got, bytes: () => bytes };
  }
  /** A picture of `side` x `side` pixels, all of its bytes `n`; `copied` counts how often its pixels were asked for. */
  function picture(n: number, side = 1) {
    const p = { copied: 0, getSize: () => ({ width: side, height: side }), toBitmap: () => (++p.copied, Buffer.alloc(side * side * 4, n)) };
    return p;
  }

  it("keeps the d3d11 HUD's own Look apart from the DLL's file and hands it to every slot's page (owner 2026-12-15)", async () => {
    const { ini, fake, cockpit } = setup();
    writeFileSync(ini, "overlay = 1\nimage = live\n");
    cockpit.check();
    const before = readFileSync(ini, "utf8");
    const r = cockpit.setSettings({ look: { theme: { preset: "blue", text: "#FFFFFF" }, scale: 1.2, opacity: 0.6, compact: true, caps: true, hudType: "elite", credit: "bottom", tilt: 30 } }) as unknown as {
      ok: boolean;
      settings: { look: unknown };
    };
    expect(r.ok).toBe(true);
    const want = { theme: { preset: "blue", text: "#ffffff" }, opacity: 0.6, compact: true, caps: true, hudType: "elite", credit: "bottom" };
    expect(r.settings.look).toEqual(want);
    expect((cockpit.getSettings() as unknown as { look: unknown }).look).toEqual(want);
    // not the DLL's business: its file is not written
    expect(readFileSync(ini, "utf8")).toBe(before);
    const w = only(fake.made);
    // with the slot's own angle (flat until set); the Look's tilt key is not taken from the Look
    await until(() => w.scripts.some((c) => c.includes(JSON.stringify({ ...want, scale: 1, sweep: true, tiltMode: "turn", tilt: 0, slant: 0 }))));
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
    // on the screen its width is no measurement: taken as it is, at once
    expect([steadyZoom(st, 486, 1, 1, at(111), true), steadyZoom(st, 486, 1, 1, at(112), true), steadyZoom(st, 404, 1, 1, at(113), true)]).toEqual([1.2, null, 1]);
  });

  it("tells each slot's page how tall it can be before it leaves the screen (owner 2026-12-23)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let clock = 1_000_000;
      const { ini, fake, cockpit } = setup({ now: () => clock });
      const pass = async (seconds: number) => {
        for (let i = 0; i < seconds; i++) {
          clock += 1000;
          await vi.advanceTimersByTimeAsync(1000);
        }
      };
      const seenFile = path.join(path.dirname(ini), "edexo_hud.seen");
      cockpit.setSettings({ enabled: true, slotMode: true, addSlot: true, taken: ["fss", "jump"] });
      const [one, two] = fake.made;
      const sent = (w: { scripts: string[] }) => {
        const last = w.scripts.filter((c) => c.includes("__edexoCockpitLook")).at(-1) ?? "";
        return Number(/"maxHeight":(\d+)/.exec(last)?.[1] ?? 0);
      };
      for (const w of fake.made) Object.assign(w, { page: { h: 900, sc: 1 }, paints: true });
      await settled();
      await pass(1);
      expect([sent(one!), sent(two!)]).toEqual([0, 0]); // an older DLL, or nothing measured yet: no limit
      writeFileSync(seenFile, "slot1 = 530\nslot1.tall = 2500\nslot2 = 400\n");
      await pass(1);
      expect([sent(one!), sent(two!)]).toEqual([pageMaxHeight(2.5), 0]);
      expect(pageMaxHeight(2.5)).toBe(967); // 2.5 x 404 px, a little under the edge
      // moved in the dialog: the new place counts within seconds, not after half a minute of the old one
      await settled();
      await pass(40);
      cockpit.setSettings({ slot: 1, y: -0.9 });
      writeFileSync(seenFile, "slot1 = 530\nslot1.tall = 3500\nslot2 = 400\n");
      await pass(3);
      expect(sent(one!)).toBe(pageMaxHeight(3.5));
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps its size and its rows through a long look at a map: nothing is measured while the HUD is hidden", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let clock = 1_000_000;
      const { ini, fake, cockpit } = setup({ now: () => clock });
      const seenFile = path.join(path.dirname(ini), "edexo_hud.seen");
      cockpit.setSettings({ enabled: true });
      const w = only(fake.made);
      Object.assign(w, { page: { h: 900, sc: 1 }, paints: true });
      await settled();
      const pass = async (seconds: number) => {
        for (let i = 0; i < seconds; i++) {
          clock += 1000;
          await vi.advanceTimersByTimeAsync(1000);
        }
        await settled(); // a page at a new size is not measured until it is as it stays
      };
      const tallest = () => Number(/"maxHeight":(\d+)/.exec(w.scripts.filter((c) => c.includes("__edexoCockpitLook")).at(-1) ?? "")?.[1]);
      writeFileSync(seenFile, "slot1 = 800\nslot1.tall = 2500\n");
      await pass(2); // its zoom is found
      await pass(70);
      const before = [tallest(), w.zooms.length, ...w.size];
      expect(before[0]).toBe(pageMaxHeight(2.5));
      // The head turns with the panel he opens: the last thing measured is a panel half out of view.
      writeFileSync(seenFile, "slot1 = 400\nslot1.tall = 1200\n");
      await pass(1);
      cockpit.setGuiFocus(6);
      await pass(300);
      expect([tallest(), w.zooms.length, ...w.size]).toEqual(before);
      cockpit.setGuiFocus(0);
      await pass(1);
      writeFileSync(seenFile, "slot1 = 800\nslot1.tall = 2500\n");
      await pass(60);
      expect([tallest(), w.zooms.length, ...w.size]).toEqual(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps its size and its rows through a long time with nothing in the slot: what the DLL measures of it then is not it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let clock = 1_000_000;
      const { ini, pipe, fake, cockpit } = setup({ now: () => clock });
      const seenFile = path.join(path.dirname(ini), "edexo_hud.seen");
      cockpit.setSettings({ enabled: true });
      const w = only(fake.made);
      Object.assign(w, { page: { h: 900, sc: 1 }, paints: true });
      await settled();
      await dll(pipe, cockpit, 3);
      const pass = async (seconds: number) => {
        for (let i = 0; i < seconds; i++) {
          clock += 1000;
          await vi.advanceTimersByTimeAsync(1000);
        }
        await settled(); // a page at a new size is not measured until it is as it stays
      };
      const now = () => [
        Number(/"maxHeight":(\d+)/.exec(w.scripts.filter((c) => c.includes("__edexoCockpitLook")).at(-1) ?? "")?.[1]),
        w.zooms.length,
        ...w.size,
      ];
      writeFileSync(seenFile, "slot1 = 800\nslot1.tall = 2500\n");
      await pass(2); // its zoom is found
      await pass(70);
      const before = now();
      expect(before[0]).toBe(pageMaxHeight(2.5));
      w.paint!(null, null, picture(0, 20));
      writeFileSync(seenFile, "slot1 = 400\nslot1.tall = 1200\n");
      await pass(300);
      expect(now()).toEqual(before);
      // Something in it again: what was measured last is still of the empty one.
      w.paint!(null, null, picture(255, 20));
      await pass(1);
      writeFileSync(seenFile, "slot1 = 800\nslot1.tall = 2500\n");
      await pass(60);
      expect(now()).toEqual(before);
      // And from here on it is measured as ever.
      writeFileSync(seenFile, "slot1 = 800\nslot1.tall = 1200\n");
      await pass(70);
      expect(now()[0]).toBe(pageMaxHeight(1.2));
    } finally {
      vi.useRealTimers();
    }
  });

  it("where the screen ends for a slot: the middle value of the last minute, and only a real change moves the list", () => {
    expect([...readSeenTall("; edexo_hud.dll\r\nslot1 = 530\r\nslot1.tall = 2500\r\nslot2.tall = 990\r\nslot9.tall = 5\r\n")]).toEqual([
      [0, 2.5],
      [1, 0.99],
    ]);
    expect([...readSeenWidths("slot1 = 530\r\nslot1.tall = 2500\r\n")]).toEqual([[0, 530]]);
    const st = { seen: [] as { t: number; r: number }[], use: null as number | null };
    expect(steadyTall(st, undefined, 0)).toBeNull();
    for (let t = 1; t <= 40; t++) expect(steadyTall(st, 2.5, t * 1000)).toBe(2.5);
    // looks down for 15 s: more of the panel is on the screen, and nothing moves
    for (let t = 41; t <= 55; t++) expect(steadyTall(st, 4, t * 1000)).toBe(2.5);
    for (let t = 56; t <= 130; t++) expect(steadyTall(st, 2.6, t * 1000)).toBe(2.5); // a little more room: left alone
    for (let t = 131; t <= 170; t++) steadyTall(st, 2, t * 1000);
    expect(st.use).toBe(2);
    expect(pageMaxHeight(0.01)).toBe(80);
    expect(pageMaxHeight(99)).toBe(2998); // the page itself is drawn no taller
  });

  it("takes only a valid Look", () => {
    expect(cleanCockpitLook(null)).toBeNull();
    expect(cleanCockpitLook({ detail: 1.5 })).toEqual({ detail: 1.5 });
    expect(cleanCockpitLook({ detail: 7 })).toEqual({});
    expect(cleanCockpitLook({ opacity: -1, hudType: "weird", credit: 3, compact: "yes", caps: "yes", theme: { preset: "a b", accent: "red" } })).toEqual({
      opacity: 0,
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
    const { ini, pipe, fake, cockpit, drawn } = setup();
    writeFileSync(ini, "overlay = 1\nimage = live\n");
    cockpit.check();
    expect(fake.made).toHaveLength(1);
    const w = only(fake.made);
    expect(w.url).toBe("http://127.0.0.1:17999/hud-overlay.html?s=fss,jump&cockpit=1");
    expect(w.options.webPreferences).toMatchObject({ offscreen: true, sandbox: true, partition: "hud-cockpit" });
    // Its preload sets the zoom and gives the page nothing.
    expect(path.basename(String(w.options.webPreferences.preload))).toBe("cockpitPreload.cjs");
    expect(w.options.webPreferences.additionalArguments).toEqual(["--edexo-cockpit-zoom=1.5"]);
    expect(w.options.transparent).toBe(true);
    await drawn();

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

  it("puts every slot's page in one process: Chromium is told so only while they load", async () => {
    const said: string[] = [];
    const line = { appendSwitch: (s: string) => said.push(`+${s}`), removeSwitch: (s: string) => said.push(`-${s}`) };
    const fake = fakeElectron();
    const loads: ((ok: boolean) => void)[] = [];
    fake.BrowserWindow.prototype.loadURL = () => new Promise<void>((res, rej) => loads.push((ok) => (ok ? res() : rej(new Error("refused")))));
    const { cockpit } = setup({ electron: { BrowserWindow: fake.BrowserWindow, app: { commandLine: line } } });
    cockpit.setSettings({ enabled: true, slotMode: true, slots: [{ sections: ["fss"] }, { sections: ["jump"] }] });
    expect(fake.made.map((m) => m.options.webPreferences.partition)).toEqual(["hud-cockpit", "hud-cockpit"]);
    expect(said).toEqual(["+process-per-site"]);
    loads[0]!(true);
    await rest();
    expect(said).toHaveLength(1);
    // One that did not load ends it too.
    loads[1]!(false);
    await rest();
    expect(said).toEqual(["+process-per-site", "-process-per-site"]);
  });

  it("a page is seen once it has the game's data and its window the size asked for, not on the way there", async () => {
    const { pipe, fake, cockpit } = setup();
    cockpit.setSettings({ enabled: true });
    const w = only(fake.made);
    w.page = { h: 300, sc: 1, data: false };
    const game = await dll(pipe, cockpit, 3);
    const early = picture(1);
    w.paint!(null, null, early); // the empty page at the size it starts with
    await until(() => w.size[1] === 450);
    w.paint!(null, null, early); // the right size, and still nothing in it
    w.page = { h: 800, sc: 1 };
    w.paint!(null, null, early);
    await until(() => w.size[1] === 1200);
    w.page = { h: 700, sc: 1, moving: true }; // on its way to a smaller size
    await until(() => w.size[1] === 1050);
    await new Promise((r) => setTimeout(r, 350));
    w.paint!(null, null, early);
    w.page = { h: 700, sc: 1, w: 808 }; // laid out at another width: its zoom has not come yet
    await new Promise((r) => setTimeout(r, 350));
    w.paint!(null, null, early);
    expect(early.copied).toBe(0);
    w.page = { h: 700, sc: 1 };
    w.repaints = 0;
    await until(() => w.repaints > 0); // as asked for: it is asked to paint
    w.paint!(null, null, picture(2));
    await until(() => game.pictures().length === 1);
    expect(game.pictures()).toEqual([[0, 2]]);
    w.paint!(null, null, picture(3)); // and from here on as it changes
    await until(() => game.pictures().length === 2);
  });

  it("a change of profile: out of sight first, and back behind the pictures of its new place", async () => {
    const { pipe, fake, cockpit, drawn } = setup();
    cockpit.setSettings({ enabled: true, slotMode: true, slots: [{ sections: ["jump"] }] });
    expect(cockpit.setSettings({ hold: true })).toEqual({ ok: true, wait: 0 }); // no game: nothing to fade
    cockpit.setSettings({ hold: false });
    await drawn();
    await new Promise((r) => setTimeout(r, 450));
    /** What the DLL gets, in order: a picture by its slot, or "away" / "back". */
    const got: string[] = [];
    const sock = net.connect(pipe);
    stops.push(() => sock.destroy());
    sock.on("error", () => {});
    let d = Buffer.alloc(0);
    sock.on("data", (more) => {
      d = Buffer.concat([d, more]);
      while (d.length >= 24) {
        const v = d.readUInt32LE(4), whole = (v === 2 ? 28 : 24) + d.readUInt32LE(20);
        if (d.length < whole) return; // the picture follows its header
        got.push(v === FRAME_VERSION_AWAY ? (d.readUInt32LE(8) ? "away" : "back") : `slot ${v === 2 ? d.readUInt32LE(24) + 1 : 1}`);
        d = d.subarray(whole);
      }
    });
    const hello = Buffer.alloc(8);
    hello.writeUInt32LE(HELLO_MAGIC, 0);
    hello.writeUInt32LE(3, 4);
    sock.write(hello);
    await until(() => cockpit.state().clients === 1);
    await rest();
    expect(cockpit.setSettings({ hold: true })).toEqual({ ok: true, wait: AWAY_FADE_MS });
    await until(() => got.length === 1);
    expect(got.splice(0)).toEqual(["away"]);
    cockpit.setSettings({ slots: [{ sections: ["fss"], x: 1.5 }, { sections: ["ship"] }] });
    cockpit.setSettings({ hold: false });
    const [, one, two] = fake.made;
    await until(() => one!.repaints > 0 && two!.repaints > 0);
    one!.paint!(null, null, picture(1));
    await new Promise((r) => setTimeout(r, 450));
    expect(got).toEqual(["slot 1"]); // the other is not there yet
    two!.paint!(null, null, picture(2));
    await until(() => got.length >= 3);
    expect(got.slice(0, 3)).toEqual(["slot 1", "slot 2", "back"]);

    // The same pages somewhere else: drawn at once, but the DLL has to read first where they are now (every 300 ms).
    got.length = 0;
    cockpit.setSettings({ hold: true });
    await until(() => got.includes("away"));
    cockpit.setSettings({ slots: [{ x: 1.2 }, { x: 0.3 }] });
    one!.repaints = two!.repaints = 0;
    const since = performance.now();
    cockpit.setSettings({ hold: false });
    await until(() => one!.repaints > 0 && two!.repaints > 0);
    one!.paint!(null, null, picture(3));
    two!.paint!(null, null, picture(4));
    await until(() => got.at(-1) === "back");
    expect(performance.now() - since).toBeGreaterThan(380);

    // Into a scanner: the HUD is on its way out before the launcher asks. It waits for the rest, not for nothing.
    got.length = 0;
    cockpit.setGuiFocus(10);
    await new Promise((r) => setTimeout(r, 60));
    const { wait } = cockpit.setSettings({ hold: true });
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(AWAY_FADE_MS - 50);
    await new Promise((r) => setTimeout(r, AWAY_FADE_MS));
    expect(cockpit.setSettings({ hold: true })).toEqual({ ok: true, wait: 0 }); // long out of sight
    cockpit.setSettings({ hold: false });
    expect(got).toEqual(["away"]);
  });

  it("a launcher that never lets go, or a page that never gets there: the HUD is back by itself", async () => {
    const { pipe, cockpit, drawn, fake } = setup();
    cockpit.setSettings({ enabled: true });
    await drawn();
    const game = await listener(pipe, cockpit, 3);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const io = async () => {
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    };
    try {
      cockpit.setSettings({ hold: true });
      await io();
      expect(game.got.splice(0).map((m) => m[1])).toEqual([1]);
      only(fake.made).page = { h: 800, sc: 1, data: false };
      await vi.advanceTimersByTimeAsync(4900 + 2900);
      await io();
      expect(game.got).toEqual([]);
      await vi.advanceTimersByTimeAsync(300);
      await io();
      expect(game.got.map((m) => m[1])).toEqual([0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("comes back to a place at the size it had there; the numbers of the last place do not count for the new one", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let clock = 1_000_000;
      const { ini, fake, cockpit } = setup({ now: () => clock });
      const seenFile = path.join(path.dirname(ini), "edexo_hud.seen");
      const pass = async (seconds: number) => {
        for (let i = 0; i < seconds; i++) {
          clock += 1000;
          await vi.advanceTimersByTimeAsync(1000);
          await rest();
        }
      };
      const ship = [{ sections: ["jump"], x: 0.2 }], scanner = [{ sections: ["fss"], x: 1.4 }];
      const go = async (slots: unknown) => {
        cockpit.setSettings({ enabled: true, slotMode: true, slots });
        fake.made.at(-1)!.paints = true;
        await settled();
      };
      await go(ship);
      writeFileSync(seenFile, "slot1 = 404\nslot1.tall = 2000\n");
      await pass(3);
      expect(fake.made[0]!.zooms).toEqual([2]); // Detail 2
      await settled();
      await go(scanner);
      expect([zoomOf(fake.made[1]!), wide(fake.made[1]!)]).toEqual([2, 404]); // its size is not known yet: as it was
      // The arguments are the process's, which the pages share: no page's own zoom goes there.
      for (const w of fake.made) expect(w.options.webPreferences.additionalArguments).toEqual(["--edexo-cockpit-zoom=1.5"]);
      await pass(1); // the file still has the ship's numbers
      writeFileSync(seenFile, "slot1 = 202\nslot1.tall = 1000\n");
      await pass(3);
      expect(fake.made[1]!.zooms.at(-1)).toBe(1.01);
      await settled();
      await go(ship);
      expect([zoomOf(fake.made[2]!), wide(fake.made[2]!), ...fake.made[2]!.size]).toEqual([2, 404, 808, 1334]);
      expect(fake.made[2]!.scripts.some((c) => c.includes(`"maxHeight":${pageMaxHeight(2)}`))).toBe(true);
      await go(scanner);
      expect([zoomOf(fake.made[3]!), wide(fake.made[3]!)]).toEqual([1.01, 404]);
      // Loaded again it is at the zoom every page starts with, and is told its own.
      const w = fake.made[3]!;
      w.zooms.length = 0;
      w.loaded!();
      expect(w.zooms).toEqual([1.01]);
      // Told while it could not hear it: seen by how wide it is laid out.
      w.zooms.length = 0;
      await pass(2);
      expect(wide(w)).toBe(404);
    } finally {
      vi.useRealTimers();
    }
  });

  it("makes the pages anew when their process went away, half a minute later", () => {
    let t = 1_000_000;
    const { ini, fake, cockpit } = setup({ now: () => t });
    writeFileSync(ini, "overlay = 1\nimage = live\n");
    cockpit.check();
    only(fake.made).gone!(null, { reason: "crashed" });
    expect(only(fake.made).destroyed).toBe(true);
    cockpit.check();
    expect(fake.made).toHaveLength(1);
    t += 30_000;
    cockpit.check();
    expect(fake.made).toHaveLength(2);
    expect(fake.made[1]!.destroyed).toBe(false);
  });

  it("a DLL connecting later gets the last frame at once", async () => {
    const { ini, pipe, fake, cockpit, drawn } = setup();
    writeFileSync(ini, "image = live\n");
    cockpit.check();
    await drawn();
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

  it("the first change writes the order an older file was shown in; whole slots of an older settings file get it too", () => {
    const { ini, cockpit } = setup({ getOrder: () => ["jump", "fss"] });
    writeFileSync(ini, "overlay = 0\nimage = live\nsections = notices,fss,jump\n");
    expect(cockpit.getSettings().slots[0]!.sections).toEqual(["jump", "fss", "notices"]);
    cockpit.setSettings({ slot: 1, x: 0.5 });
    expect(readFileSync(ini, "utf8")).toContain("sections = jump,fss,notices");
    cockpit.setSettings({ slot: 1, sections: ["fss", "notices", "jump"] });
    expect(cockpit.getSettings().slots[0]!.sections).toEqual(["fss", "notices", "jump"]);
    const slots = [{ sections: ["notices", "fss", "jump"] }];
    expect(cockpit.setSettings({ slots }).settings!.slots[0]!.sections).toEqual(["jump", "fss", "notices"]);
    expect(cockpit.setSettings({ slots, ownOrder: true }).settings!.slots[0]!.sections).toEqual(["notices", "fss", "jump"]);
  });

  it("HUD slots: a page per slot; a slot's frames reach only a DLL that said hello", async () => {
    const { pipe, fake, cockpit, drawn } = setup();
    cockpit.setSettings({ enabled: true, slotMode: true, addSlot: true, taken: ["fss", "jump"] });
    expect(cockpit.state().pages).toEqual([
      { slot: 1, page: "/hud-overlay.html?s=fss,jump&cockpit=1" },
      { slot: 2, page: "/hud-overlay.html?s=bodies&cockpit=1" },
    ]);
    expect(fake.made).toHaveLength(2);
    await drawn();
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

  it("hides while the game shows a panel, a map or a scanner (GuiFocus), on a DLL that can (owner 2026-12-23)", async () => {
    const { pipe, cockpit } = setup();
    cockpit.setSettings({ enabled: true, slotMode: true });
    const older = await listener(pipe, cockpit, 2);
    const dll = await listener(pipe, cockpit, 3);
    const gone = [FRAME_VERSION_AWAY, 1, AWAY_FADE_MS, 0];
    const back = [FRAME_VERSION_AWAY, 0, AWAY_FADE_MS, 0];
    expect(AWAY_FADE_MS).toBe(200);
    const step = async (act: () => void) => {
      act();
      await new Promise((r) => setTimeout(r, 50));
      return dll.got.splice(0);
    };
    expect(await step(() => cockpit.setGuiFocus(0))).toEqual([]);
    expect(await step(() => cockpit.setGuiFocus(6))).toEqual([gone]);
    expect(await step(() => cockpit.setGuiFocus(7))).toEqual([]); // from one map to the other
    // one that connects now starts hidden, without a fade
    expect((await listener(pipe, cockpit, 3)).got).toEqual([[FRAME_VERSION_AWAY, 1, 0, 0]]);
    expect(await step(() => cockpit.setGuiFocus(0))).toEqual([back]);
    // a slot being placed stays in sight; so does the HUD with the switch off
    expect(await step(() => cockpit.setGuiFocus(1))).toEqual([gone]);
    expect(await step(() => cockpit.setSettings({ edit: 1 }))).toEqual([back]);
    // back in the game with the launcher's dialog left open, it is hidden as always
    expect(await step(() => cockpit.setGameFront(true))).toEqual([gone]);
    expect(await step(() => cockpit.setGuiFocus(0))).toEqual([back]);
    expect(await step(() => cockpit.setGuiFocus(1))).toEqual([gone]);
    expect(await step(() => cockpit.setGameFront(false))).toEqual([back]);
    expect(await step(() => cockpit.setSettings({ edit: 0 }))).toEqual([gone]);
    expect(await step(() => cockpit.setSettings({ hideFocus: false }))).toEqual([back]);
    expect(await step(() => cockpit.setGuiFocus(2))).toEqual([]);
    expect(older.bytes()).toBe(0);
  });

  it("hidden by hand it is away whatever else is so, and comes back by hand alone", async () => {
    const { pipe, cockpit } = setup();
    cockpit.setSettings({ enabled: true, slotMode: true });
    const dll = await listener(pipe, cockpit, 3);
    const step = async (act: () => void) => {
      act();
      await new Promise((r) => setTimeout(r, 50));
      return dll.got.splice(0).map((m) => m[1]);
    };
    expect(await step(() => cockpit.setSettings({ shown: false }))).toEqual([1]);
    expect(await step(() => cockpit.setSettings({ edit: 1 }))).toEqual([]); // also with a slot being placed
    expect(await step(() => cockpit.setSettings({ hideFocus: false }))).toEqual([]);
    expect(await step(() => cockpit.setGuiFocus(0))).toEqual([]);
    expect(await step(() => cockpit.setSettings({ shown: true }))).toEqual([0]);
  });

  it("a hidden slot has no page and is empty for the DLL; shown again, it has its page back", async () => {
    const { pipe, fake, cockpit, drawn } = setup();
    cockpit.setSettings({ enabled: true, slotMode: true, slots: [{ sections: ["jump"] }, { sections: ["fss"] }] });
    await drawn();
    const game = await dll(pipe, cockpit, 3);
    const two = fake.made[1]!;
    two.paint!(null, null, picture(7, 20));
    await until(() => game.sizes().length === 1);
    cockpit.setSettings({ slot: 2, hidden: true });
    await until(() => game.sizes().length === 2);
    expect([game.sizes(), two.destroyed, fake.made[0]!.destroyed]).toEqual([[[20, 20], [4096, 1]], true, false]);
    expect(cockpit.state().pages.map((p) => p.slot)).toEqual([1]);
    cockpit.setSettings({ slot: 2, hidden: false });
    expect(cockpit.state().pages.map((p) => p.slot)).toEqual([1, 2]);
  });

  it("shows in a scanner with a profile of its own, and there alone until the launcher has changed it back", async () => {
    let clock = 1_000_000;
    const { pipe, cockpit } = setup({ now: () => clock });
    cockpit.setSettings({ enabled: true, slotMode: true, slot: 1, surface: "1024x1534" });
    const dll = await listener(pipe, cockpit, 3);
    const step = async (act: () => void) => {
      act();
      await new Promise((r) => setTimeout(r, 50));
      return dll.got.splice(0).map((m) => m[1]);
    };
    const [gone, back] = [[1], [0]];
    expect(await step(() => cockpit.setGuiFocus(9))).toEqual(gone); // the ship's profile is still up
    expect(await step(() => cockpit.setSettings({ screen: 9 }))).toEqual(back);
    expect(await step(() => cockpit.setGuiFocus(0))).toEqual(gone); // the scanner's profile, in the cockpit
    expect(await step(() => cockpit.setSettings({ screen: 0 }))).toEqual(back);
    // A launcher that never answers: three seconds later the HUD is back by itself.
    await step(() => cockpit.setGuiFocus(9));
    await step(() => cockpit.setSettings({ screen: 9 }));
    expect(await step(() => cockpit.setGuiFocus(0))).toEqual(gone);
    clock += 2900;
    expect(await step(() => cockpit.check())).toEqual([]);
    clock += 200;
    expect(await step(() => cockpit.check())).toEqual(back);
    expect(await step(() => cockpit.setGuiFocus(9))).toEqual(gone); // and the scanner is as any other screen again
    expect(cockpit.setSettings({ screen: 0 })).toEqual({ ok: true }); // no setting: the file is not looked at
  });

  describe("slots on panels that a scanner does not have", () => {
    const upright = (sections: string[], x: number) => ({ sections, surface: "2048x1280", x, y: -0.2, width: 0.21, tiltMode: "rotate", yaw: -19, depth: -0.65, shadow: 0.75 });
    const two = { enabled: true, slotMode: true, ownOrder: true, slots: [upright(["fss", "jump"], 0.2), upright(["candidates"], 0.91)] };
    /** What the DLL reads: by slot its surface, rect and opacity. */
    const seen = (ini: string) => {
      const line = (key: string) => [...readFileSync(ini, "utf8").matchAll(new RegExp(`^(?:slot\\d\\.)?${key} = (.*)$`, "gm"))].map((m) => m[1]!.trim());
      return line("surface").map((s, i) => [s, line("rect")[i], line("opacity")[i]].join(" | "));
    };
    const inCockpit = ["2048x1280 | 0.2 -0.2 0.21 0.79 | 1", "2048x1280 | 0.91 -0.2 0.21 0.79 | 1"];
    const byComms = ["1024x1534 | 0.09 0.08 0.445 0.84 | 1", "1024x1534 | 0.555 0.08 0.445 0.84 | 1"];

    it("share the Comms panel side by side there, and are where they were after it; the settings stay as they are made", async () => {
      const { ini, pipe, cockpit } = setup();
      cockpit.setSettings(two);
      const made = cockpit.getSettings();
      const dll = await listener(pipe, cockpit, 3);
      expect(seen(ini)).toEqual(inCockpit);
      cockpit.setGuiFocus(9);
      expect(seen(ini)).toEqual(inCockpit); // no profile for it: the HUD is away
      await rest();
      expect(dll.got.splice(0).map((m) => m[1])).toEqual([1]);

      cockpit.setSettings({ screen: 9 });
      expect(seen(ini)).toEqual(byComms);
      expect(readFileSync(ini, "utf8")).toMatch(/^turn = 0\r$/m);
      await rest();
      expect(dll.got).toEqual([]); // not before the DLL has read the file
      await settled();
      expect(dll.got.splice(0).map((m) => m[1])).toEqual([0]);
      // What is saved with the profile, and what the launcher shows.
      const now = cockpit.getSettings();
      expect(now.slots).toEqual(made.slots);
      expect(now.lent).toMatchObject([{ surface: "1024x1534", x: 0.09, tiltMode: "turn" }, { surface: "1024x1534", tiltMode: "turn" }]);
      // What is not a place goes on being the slot's own.
      cockpit.setSettings({ slot: 2, opacity: 0.5 });
      expect(seen(ini)[1]).toBe(byComms[1]!.replace(/1$/, "0.5"));
      cockpit.setSettings({ slot: 2, opacity: 1 });

      // Out of it: nothing moves while the HUD is on its way out, and the next profile goes to its own place at once.
      cockpit.setGuiFocus(0);
      expect(seen(ini)).toEqual(byComms);
      cockpit.setSettings({ hold: true });
      cockpit.setSettings({ slots: [upright(["jump"], 1.1), upright(["bodies"], 0.3)], ownOrder: true });
      expect(seen(ini)).toEqual(["2048x1280 | 1.1 -0.2 0.21 0.79 | 1", "2048x1280 | 0.3 -0.2 0.21 0.79 | 1"]);
      cockpit.setSettings({ hold: false });
      expect(cockpit.setSettings({ screen: 0 })).toEqual({ ok: true });
      expect(cockpit.getSettings().lent).toBeUndefined();
    });

    it("leave a hidden one out: the others share the panel", () => {
      const { ini, cockpit } = setup();
      cockpit.setSettings({ ...two, slots: [...two.slots, upright(["notices"], 0.5)] });
      cockpit.setSettings({ slot: 2, hidden: true });
      cockpit.setGuiFocus(9);
      cockpit.setSettings({ screen: 9 });
      expect(seen(ini)).toEqual([byComms[0], "2048x1280 | 0.91 -0.2 0.21 0.79 | 0", byComms[1]]);
      expect(cockpit.getSettings().slots.map((s) => [s.hidden, s.opacity])).toEqual([[undefined, 1], [true, 1], [undefined, 1]]);
    });

    it("go back also where the ship has the same profile, and where the launcher never says so", () => {
      let clock = 1_000_000;
      const { ini, cockpit } = setup({ now: () => clock });
      cockpit.setSettings(two);
      for (const out of [() => cockpit.setSettings({ screen: 0 }), () => ((clock += 3100), cockpit.check())]) {
        cockpit.setGuiFocus(10);
        cockpit.setSettings({ screen: 10 });
        expect(seen(ini)).toEqual(byComms);
        cockpit.setGuiFocus(0);
        cockpit.check();
        expect(seen(ini)).toEqual(byComms);
        out();
        expect(seen(ini)).toEqual(inCockpit);
      }
    });

    it("the DLL hears that they are a scanner's, also where they stay as they are set, and that they are no longer", () => {
      const { ini, cockpit } = setup();
      const scanner = () => /^scanner = (.)\r$/m.exec(readFileSync(ini, "utf8"))![1];
      cockpit.setSettings({ ...two, slots: [{ ...upright(["fss"], 0.1), surface: "1024x1534" }] });
      expect(scanner()).toBe("0");
      cockpit.setGuiFocus(9);
      expect(scanner()).toBe("0"); // the ship's profile, out of sight
      cockpit.setSettings({ screen: 9 });
      expect(scanner()).toBe("1");
      cockpit.setSettings({ slot: 1, opacity: 0.5 });
      expect(scanner()).toBe("1");
      cockpit.setGuiFocus(0);
      cockpit.setSettings({ screen: "foot" });
      expect(scanner()).toBe("0");
      cockpit.setGuiFocus(10);
      cockpit.setSettings({ screen: 10 });
      cockpit.setSettings({ enabled: false });
      expect(scanner()).toBe("0"); // off: nothing of it is anywhere
    });

    it("go back at the next start when EDEXO ended in a scanner", () => {
      const { ini, cockpit } = setup();
      cockpit.setSettings(two);
      const made = cockpit.getSettings();
      cockpit.setGuiFocus(9);
      cockpit.setSettings({ screen: 9 });
      const left = readFileSync(ini, "utf8");
      expect(seen(ini)).toEqual(byComms);
      const next = setup();
      writeFileSync(next.ini, left);
      next.cockpit.start();
      expect(seen(next.ini)).toEqual(inCockpit);
      expect(next.cockpit.getSettings().slots).toEqual(made.slots);
    });

    it("one moved there goes on from where it is seen, and they all stay there from then on", () => {
      const { ini, cockpit } = setup();
      cockpit.setSettings(two);
      cockpit.setGuiFocus(9);
      cockpit.setSettings({ screen: 9 });
      const after = cockpit.setSettings({ slot: 2, x: 0.6 }).settings!;
      expect(after.slots).toMatchObject([
        { surface: "1024x1534", x: 0.09, tiltMode: "turn", shadow: 0.75, sections: ["fss", "jump"] },
        { surface: "1024x1534", x: 0.6, y: 0.08, depth: 0, sections: ["candidates"] },
      ]);
      expect(after.lent).toEqual([null, null]);
      cockpit.setSettings({ screen: 0 });
      expect(seen(ini)).toEqual([byComms[0], byComms[1]!.replace("0.555", "0.6")]);
    });

    it("stay out of sight beside one that was put on such a panel, or they show for a moment on the way out", () => {
      const { ini, cockpit } = setup();
      const onInfo = { ...upright(["jump"], 0.4), surface: "3072x660" };
      cockpit.setSettings({ ...two, slots: [onInfo, upright(["candidates"], 0.91)] });
      const made = cockpit.getSettings();
      cockpit.setGuiFocus(9);
      cockpit.setSettings({ screen: 9 });
      expect(seen(ini)).toEqual(["3072x660 | 0.4 -0.2 0.21 0.79 | 1", "2048x1280 | 0.91 -0.2 0.21 0.79 | 0"]);
      expect(readFileSync(ini, "utf8")).toMatch(/^slot2\.shadow = 0\r$/m);
      expect(cockpit.getSettings()).toMatchObject({ slots: made.slots, lent: [null, null] });
      cockpit.setSettings({ screen: 0 });
      expect(seen(ini)[1]).toBe(inCockpit[1]);
    });

    it("are in rows of three, one alone has the whole width, and what is not drawn takes no room", () => {
      const rects = (n: number, patch: Record<string, unknown> = {}) => {
        const s = cleanCockpitSettings({ ...two, slots: Array.from({ length: n }, (_, i) => upright(["fss"], i / 10)), ...patch });
        const text = cockpitIniText(s, null, "scanner");
        expect(readCockpitSettings(text)).toEqual(readCockpitSettings(cockpitIniText(s)));
        return [...text.matchAll(/^(?:slot\d\.)?rect = (.*)$/gm)].map((m) => m[1]!.trim());
      };
      expect(rects(1)).toEqual(["0.09 0.08 0.91 0.84"]);
      expect(rects(3).map((r) => r.split(" ").slice(1))).toEqual(Array(3).fill(["0.08", "0.29", "0.84"]));
      expect(rects(4)).toEqual(["0.09 0.08 0.29 0.41", "0.4 0.08 0.29 0.41", "0.71 0.08 0.29 0.41", "0.09 0.51 0.29 0.41"]);
      expect(rects(2, { slotMode: false })[0]).toBe("0.09 0.08 0.91 0.84");
    });
  });

  describe("slots on foot, where there are no panels", () => {
    const ship = (sections: string[], x = 0.2) => ({ sections, surface: "2048x1280", x, y: -0.2, width: 0.21, height: 0.79, tiltMode: "rotate", yaw: -19, depth: -0.65, shadow: 0.75 });
    const screen = (sections: string[], x = 0.5) => ({ sections, surface: "screen", x, y: 0.3, width: 0.25, height: 0.5, shadow: 0.75 });
    const on = (...slots: object[]) => ({ enabled: true, slotMode: true, ownOrder: true, slots });
    const seen = (ini: string) => {
      const line = (key: string) => [...readFileSync(ini, "utf8").matchAll(new RegExp(`^(?:slot\\d\\.)?${key} = (.*)$`, "gm"))].map((m) => m[1]!.trim());
      return line("surface").map((s, i) => [s, line("rect")[i], line("opacity")[i]].join(" | "));
    };
    const [inShip, atRight] = ["2048x1280 | 0.2 -0.2 0.21 0.79 | 1", "screen | 1 0.07 0.19 0.66 | 1"];

    it("a suit's own profile has them at the edges of the screen, flat, and the ship has them back", async () => {
      const { ini, pipe, cockpit } = setup();
      cockpit.setSettings(on(ship(["distance"])));
      const made = cockpit.getSettings();
      const dll = await listener(pipe, cockpit, 3);
      cockpit.setSettings({ screen: "foot" });
      expect([seen(ini), cockpit.getSettings().where]).toEqual([[inShip], "foot"]); // the ship's: as it is, and not drawn
      await rest();
      expect(dll.got).toEqual([]);
      cockpit.setSettings({ screen: "suit" });
      expect(seen(ini)).toEqual([atRight]);
      expect(readFileSync(ini, "utf8")).toMatch(/^turn = 0\r\n[^]*^depth = 0\r\n[^]*^shadow = 0.75\r$/m);
      expect(cockpit.getSettings()).toMatchObject({ slots: made.slots, where: "suit", lent: [{ surface: "screen", x: 1, tiltMode: "turn" }] });
      await settled();
      expect(dll.got.splice(0).map((m) => m[1])).toEqual([1, 0]); // away until the DLL has read where it is
      // A map or a menu is in front on foot too.
      cockpit.setGuiFocus(6);
      cockpit.setGuiFocus(0);
      await rest();
      expect(dll.got.splice(0).map((m) => m[1])).toEqual([1, 0]);
      cockpit.setSettings({ screen: 0 });
      expect([seen(ini), cockpit.getSettings().where]).toEqual([[inShip], undefined]);
    });

    it("more of them are on the right and the left in turn: the middle stays free", () => {
      const places = (n: number) => {
        const text = cockpitIniText(cleanCockpitSettings(on(...Array.from({ length: n }, (_, i) => ship(["fss"], i / 10)))), null, "suit");
        return [...text.matchAll(/^(?:slot\d\.)?rect = (.*)$/gm)].map((m) => m[1]!.trim());
      };
      expect(places(2)).toEqual(["1 0.07 0.19 0.66", "0 0.07 0.19 0.66"]);
      expect(places(3)).toEqual(["1 0.07 0.19 0.32", "0 0.07 0.19 0.32", "1 0.41 0.19 0.32"]);
      expect(places(8).at(-1)).toBe("0 0.58 0.19 0.15");
    });

    it("one set on the screen shows on foot alone, with the ship's profile too, and the others not beside it", () => {
      const { ini, cockpit } = setup();
      cockpit.setSettings(on(ship(["jump"]), screen(["distance"])));
      const there = "screen | 0.5 0.3 0.25 0.5 | 1";
      expect(seen(ini)).toEqual([inShip, there.replace(/1$/, "0")]);
      expect(readFileSync(ini, "utf8")).toMatch(/^slot2\.shadow = 0\r$/m);
      const made = cockpit.getSettings();
      expect(made.slots[1]).toMatchObject({ opacity: 1, shadow: 0.75 });
      cockpit.setSettings({ screen: "foot" });
      expect(seen(ini)).toEqual([inShip, there]);
      cockpit.setSettings({ screen: "suit" });
      expect(seen(ini)).toEqual([inShip.replace(/1$/, "0"), there]);
      cockpit.setGuiFocus(9);
      cockpit.setSettings({ screen: 9 });
      expect(seen(ini)).toEqual([inShip.replace(/1$/, "0"), there.replace(/1$/, "0")].map((s, i) => (i ? "1024x1534 | 0.555 0.08 0.445 0.84 | 1" : "1024x1534 | 0.09 0.08 0.445 0.84 | 1")));
      cockpit.setSettings({ screen: 0 });
      expect(cockpit.getSettings().slots).toEqual(made.slots);
    });

    it("one moved there stays there, within the screen", () => {
      const { ini, cockpit } = setup();
      cockpit.setSettings(on(ship(["distance"])));
      cockpit.setSettings({ screen: "suit" });
      const after = cockpit.setSettings({ slot: 1, x: -0.4, y: 2, height: 3 }).settings!;
      expect(after).toMatchObject({ slots: [{ surface: "screen", x: 0, y: 0.95, width: 0.19, height: 1, tiltMode: "turn" }], lent: [null] });
      cockpit.setSettings({ screen: 0 });
      expect(seen(ini)).toEqual(["screen | 0 0.95 0.19 1 | 0"]);
      // The next one is beside it.
      cockpit.setSettings({ slot: 1, x: 1, width: 0.2 });
      expect(cockpit.setSettings({ addSlot: true }).settings!.slots[1]).toMatchObject({ surface: "screen", x: 0.725, width: 0.2 });
    });

    it("a new one is beside the others also where the last is at the left edge", () => {
      const { cockpit } = setup();
      cockpit.setSettings(on(ship(["distance"]), ship(["jump"], 0.5)));
      cockpit.setSettings({ screen: "suit" }); // at the right edge and at the left one
      expect(cockpit.setSettings({ addSlot: true }).settings!.slots.map((s) => [s.surface, s.x])).toEqual([["screen", 1], ["screen", 0], ["screen", 0.741]]);
      expect(cockpit.setSettings({ addSlot: true }).settings!.slots[3]).toMatchObject({ x: 0.482, y: 0.07 });
    });

    it("go back at the next start when EDEXO ended on foot", () => {
      const { ini, cockpit } = setup();
      cockpit.setSettings(on(ship(["distance"])));
      cockpit.setSettings({ screen: "suit" });
      const next = setup();
      writeFileSync(next.ini, readFileSync(ini, "utf8"));
      next.cockpit.start();
      expect(seen(next.ini)).toEqual([inShip]);
    });

    it("go back at the next start also where one is on the screen: both places have one out of sight", () => {
      const { ini, cockpit } = setup();
      cockpit.setSettings(on(ship(["jump"]), screen(["distance"])));
      const there = seen(ini);
      cockpit.setSettings({ screen: "suit" });
      expect(seen(ini)).not.toEqual(there);
      const next = setup();
      writeFileSync(next.ini, readFileSync(ini, "utf8"));
      next.cockpit.start();
      expect(seen(next.ini)).toEqual(there);
    });

    it("are drawn a texel on a pixel, whatever the cockpit's Detail", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      try {
        const { ini, fake, cockpit } = setup();
        cockpit.setSettings({ ...on(screen(["distance"])), look: { detail: 2 }, screen: "foot" });
        writeFileSync(path.join(path.dirname(ini), "edexo_hud.seen"), "slot1 = 486\n");
        const w = only(fake.made);
        w.page = { h: 300, sc: 1 };
        await vi.advanceTimersByTimeAsync(1000);
        await until(() => w.size[0] === 485);
        expect(w.zooms.at(-1)).toBe(1.2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("has the game turn the radar's sweep where every DLL can, and tells it where that is with the picture it fits", async () => {
    const { pipe, cockpit, fake, drawn } = setup();
    cockpit.setSettings({ enabled: true });
    const [w] = fake.made;
    const pageLeavesItOut = () => /"sweep":(true|false)/.exec(w!.scripts.filter((c) => c.includes("__edexoCockpitLook")).at(-1) ?? "")?.[1];
    await drawn();
    const sock = net.connect(pipe);
    let bytes = Buffer.alloc(0);
    sock.on("error", () => {});
    sock.on("data", (d) => (bytes = Buffer.concat([bytes, d])));
    const hello = Buffer.alloc(8);
    hello.writeUInt32LE(HELLO_MAGIC, 0);
    hello.writeUInt32LE(6, 4);
    sock.write(hello);
    stops.push(() => sock.destroy());
    await until(() => cockpit.state().clients === 1);
    await rest();
    /** What came since: a picture's first byte, or a sweep's slot, colour and floats. */
    const got = () => {
      const out: unknown[] = [];
      for (let at = 0; at + 24 <= bytes.length; ) {
        const [v, a, , flags, size] = [4, 8, 12, 16, 20].map((o) => bytes.readUInt32LE(at + o)) as [number, number, number, number, number];
        const body = bytes.subarray(at + 24, at + 24 + size);
        if (v !== FRAME_VERSION_SWEEP) out.push(body[0]);
        else out.push([a, flags.toString(16), ...Array.from({ length: size / 4 }, (_, i) => Number(body.readFloatLE(i * 4).toFixed(3)))]);
        at += 24 + size;
      }
      bytes = Buffer.alloc(0);
      return out;
    };
    got();
    expect(pageLeavesItOut()).toBe("true");
    const said = (x: number) => JSON.stringify({ to: [10, 0, x, 0, 10, -4, 0, 0, 1], turn: 4, alpha: 0.224, colour: [255, 138, 31] });
    const sweep = (x: number) => [0, "ff8a1f", 10, 0, x, 0, 10, -4, 0, 0, 1, 4, 30, 0.224];
    w!.says!(null, "cockpit-sweep", said(-5));
    await rest();
    expect(got()).toEqual([]); // the picture it belongs to is on its way
    w!.paint!(null, null, picture(9));
    await rest();
    expect(got()).toEqual([9, sweep(-5)]);
    // The same again is not news; a new place with no picture after it goes out by itself.
    w!.says!(null, "cockpit-sweep", said(-5));
    await settled();
    expect(got()).toEqual([]);
    w!.says!(null, "cockpit-sweep", said(-6));
    await settled();
    expect(got()).toEqual([sweep(-6)]);
    // One that connects later is told at once; one that cannot turn it has the page do it, for all.
    const newer = await listener(pipe, cockpit, 6);
    expect(newer.bytes()).toBe(24 + 4 + 24 + 48);
    const older = await dll(pipe, cockpit, 5);
    expect(pageLeavesItOut()).toBe("false"); // at once, not with the next look at the page's size
    const olderToo = await listener(pipe, cockpit, 5);
    const had = olderToo.bytes();
    w!.says!(null, "cockpit-sweep", null);
    await settled();
    expect(got()).toEqual([[0, "0"]]);
    expect(olderToo.bytes()).toBe(had);
    older.sock.destroy();
    olderToo.sock.destroy();
    await until(() => cockpit.state().clients === 2);
    // Nothing a page says is passed on unread.
    let shade = 20;
    for (const bad of ["{", "[]", 7, said(NaN), said(-7).replace('"turn":4', '"turn":"4"'), '{"to":[1],"colour":[1,2,3]}']) {
      w!.says!(null, "cockpit-sweep", bad);
      w!.paint!(null, null, picture(++shade));
      await rest();
      expect(got()).toEqual([shade]);
    }
    w!.says!(null, "something else", said(-7));
    await settled();
    expect(got()).toEqual([]);
    // Off: its sweep goes with the page.
    w!.says!(null, "cockpit-sweep", said(-8));
    await settled();
    expect(got()).toEqual([sweep(-8)]);
  });

  it("draws the panels a third larger while the commander drives a Rhino, on a DLL that can", async () => {
    const { pipe, cockpit } = setup();
    cockpit.setSettings({ enabled: true, slotMode: true });
    let clients = 0;
    const connect = async (version: number) => {
      const sock = net.connect(pipe);
      const got: number[][] = [];
      sock.on("error", () => {});
      sock.on("data", (d) => {
        for (let at = 0; at + 24 <= d.length; at += 24) got.push([d.readUInt32LE(at + 4), d.readUInt32LE(at + 8), d.readUInt32LE(at + 12), d.readUInt32LE(at + 20)]);
      });
      const hello = Buffer.alloc(8);
      hello.writeUInt32LE(HELLO_MAGIC, 0);
      hello.writeUInt32LE(version, 4);
      sock.write(hello);
      stops.push(() => sock.destroy());
      clients++;
      await until(() => cockpit.state().clients === clients);
      await new Promise((r) => setTimeout(r, 50)); // the hello is read
      return got;
    };
    const older = await connect(3);
    const dll = await connect(4);
    const step = async (inside: boolean) => {
      cockpit.setRhino(inside);
      await new Promise((r) => setTimeout(r, 50));
      return dll.splice(0);
    };
    expect(RHINO_SIZE).toBe(1.33);
    expect(await step(false)).toEqual([]);
    expect(await step(true)).toEqual([[FRAME_VERSION_SIZE, 1330, 0, 0]]);
    expect(await step(true)).toEqual([]);
    expect(await connect(4)).toEqual([[FRAME_VERSION_SIZE, 1330, 0, 0]]); // a game started meanwhile
    expect(await step(false)).toEqual([[FRAME_VERSION_SIZE, 1000, 0, 0]]);
    expect(await connect(4)).toEqual([]);
    expect(older).toEqual([]);
  });

  it("a hidden HUD's pictures are not copied and sent; back in sight every page is painted anew", async () => {
    const { pipe, fake, cockpit, drawn } = setup();
    cockpit.setSettings({ enabled: true });
    await drawn();
    const w = only(fake.made);
    const game = await dll(pipe, cockpit, 3);
    w.paint!(null, null, picture(1));
    cockpit.setGuiFocus(2);
    const unseen = picture(2);
    w.paint!(null, null, unseen);
    expect(unseen.copied).toBe(0);
    const asked = w.repaints;
    cockpit.setGuiFocus(0);
    expect(w.repaints).toBe(asked + 1);
    w.paint!(null, null, picture(3));
    await until(() => game.pictures().length === 2);
    expect(game.pictures()).toEqual([[0, 1], [0, 3]]);
    // A DLL that cannot hide goes on showing it, so it goes on getting pictures.
    const older = await dll(pipe, cockpit, 2);
    cockpit.setGuiFocus(2);
    w.paint!(null, null, picture(4));
    await until(() => older.pictures().length === 2);
    expect(older.pictures()).toEqual([[0, 3], [0, 4]]);
  });

  it("a slot with nothing in it is a line too thin to see: the DLL would draw its shadow behind a whole clear picture", async () => {
    const { pipe, fake, cockpit, drawn } = setup();
    cockpit.setSettings({ enabled: true });
    await drawn();
    const w = only(fake.made);
    const game = await dll(pipe, cockpit, 3);
    const last = () => game.sizes().at(-1);
    w.paint!(null, null, picture(7, 20));
    await until(() => game.sizes().length === 1);
    w.paint!(null, null, picture(0, 20));
    await until(() => game.sizes().length === 2);
    expect(game.sizes()).toEqual([[20, 20], [4096, 1]]);
    w.paint!(null, null, picture(0, 30)); // as empty as before: nothing new
    // While the slot is being placed the DLL outlines it, so there has to be something to outline.
    const asked = w.repaints;
    cockpit.setSettings({ edit: 1 });
    expect(w.repaints).toBe(asked + 1);
    w.paint!(null, null, picture(0, 20));
    await until(() => game.sizes().length === 3);
    expect(last()).toEqual([20, 20]);
    cockpit.setSettings({ edit: 0 });
    expect(w.repaints).toBe(asked + 2);
    w.paint!(null, null, picture(0, 20));
    await until(() => game.sizes().length === 4);
    expect(last()).toEqual([4096, 1]);
    w.paint!(null, null, picture(7, 20));
    await until(() => game.sizes().length === 5);
    expect(last()).toEqual([20, 20]);
  });

  it("a DLL still busy with the last picture gets no more meanwhile, then the newest", async () => {
    const { pipe, fake, cockpit, drawn } = setup();
    cockpit.setSettings({ enabled: true });
    await drawn();
    const w = only(fake.made);
    const game = await dll(pipe, cockpit, 3, true);
    w.paint!(null, null, picture(1, 1000));
    const meanwhile = picture(2, 1000);
    for (let i = 0; i < 5; ++i) w.paint!(null, null, meanwhile);
    expect(meanwhile.copied).toBe(0); // nobody could take it: not even copied
    const asked = w.repaints;
    game.sock.resume();
    await until(() => w.repaints > asked);
    expect(w.repaints).toBe(asked + 1);
    w.paint!(null, null, picture(3, 1000));
    await until(() => game.pictures().length === 2);
    expect(game.pictures()).toEqual([[0, 1], [0, 3]]);
  });

  it("two games, one of them slow: the quick one gets every picture, the slow one the last of what it missed", async () => {
    const { pipe, fake, cockpit, drawn } = setup();
    cockpit.setSettings({ enabled: true });
    await drawn();
    const w = only(fake.made);
    const quick = await dll(pipe, cockpit, 3);
    const slow = await dll(pipe, cockpit, 3, true);
    for (const n of [1, 2, 3]) {
      w.paint!(null, null, picture(n, 1000));
      await until(() => quick.pictures().length === n);
      await rest(); // its drain is seen
    }
    expect(slow.pictures()).toEqual([]);
    slow.sock.resume();
    await until(() => slow.pictures().length === 2);
    expect(slow.pictures()).toEqual([[0, 1], [0, 3]]);
  });

  /** A picture of `w` x `h` pixels as painted, and a copy of it with the pixels `at` changed. */
  const painted = (px: Buffer, w: number, h: number) => ({ getSize: () => ({ width: w, height: h }), toBitmap: () => Buffer.from(px) });
  const plain = (w: number, h: number) => Buffer.from(Array.from({ length: w * h * 4 }, (_, i) => i % 251));
  const changedAt = (px: Buffer, w: number, ...at: [number, number][]) => {
    const out = Buffer.from(px);
    for (const [x, y] of at) out[(y * w + x) * 4 + 1]! ^= 255;
    return out;
  };

  it("finds the smallest part that holds every changed pixel", () => {
    const was = plain(9, 7);
    expect(changedPart(was, Buffer.from(was), 9, 7)).toBeNull();
    expect(changedPart(was, changedAt(was, 9, [4, 3]), 9, 7)).toEqual({ x: 4, y: 3, width: 1, height: 1 });
    expect(changedPart(was, changedAt(was, 9, [6, 1], [2, 4], [5, 5]), 9, 7)).toEqual({ x: 2, y: 1, width: 5, height: 5 });
    expect(changedPart(was, changedAt(was, 9, [0, 0], [8, 6]), 9, 7)).toEqual({ x: 0, y: 0, width: 9, height: 7 });
    // Not laid out for whole pixels: its rows whole, never too little.
    const odd = Buffer.alloc(was.length + 1).subarray(1);
    changedAt(was, 9, [4, 3]).copy(odd);
    expect(changedPart(was, odd, 9, 7)).toEqual({ x: 0, y: 3, width: 9, height: 1 });
  });

  /** The messages a DLL got, and the picture it has after them, put together as the DLL does (overlay.cpp PipeReader). */
  async function builder(pipe: string, cockpit: ReturnType<typeof createHudCockpit>, version: number, slow = false) {
    const had = cockpit.state().clients;
    const sock = net.connect(pipe);
    let bytes = Buffer.alloc(0);
    const kinds: string[] = [];
    let has: { w: number; h: number; px: Buffer } | null = null;
    sock.on("error", () => {});
    sock.on("data", (d) => {
      bytes = Buffer.concat([bytes, d]);
      while (bytes.length >= 24) {
        const v = bytes.readUInt32LE(4), w = bytes.readUInt32LE(8), h = bytes.readUInt32LE(12), size = bytes.readUInt32LE(20);
        const head = v === FRAME_VERSION_PART ? 44 : v === 2 ? 28 : 24;
        if (bytes.length < head + size) return;
        const px = bytes.subarray(head, head + size);
        if (v === FRAME_VERSION_PART) {
          const [slot, x, y, pw, ph] = [24, 28, 32, 36, 40].map((o) => bytes.readUInt32LE(o)) as [number, number, number, number, number];
          expect([slot, w, h, size]).toEqual([0, has!.w, has!.h, pw * ph * 4]);
          for (let r = 0; r < ph; ++r) px.copy(has!.px, ((y + r) * w + x) * 4, r * pw * 4, (r + 1) * pw * 4);
          kinds.push(`part ${pw}x${ph} at ${x},${y}`);
        } else if (size) {
          has = { w, h, px: Buffer.from(px) };
          kinds.push("whole");
        }
        bytes = bytes.subarray(head + size);
      }
    });
    if (slow) sock.pause();
    const hello = Buffer.alloc(8);
    hello.writeUInt32LE(HELLO_MAGIC, 0);
    hello.writeUInt32LE(version, 4);
    sock.write(hello);
    stops.push(() => sock.destroy());
    await until(() => cockpit.state().clients === had + 1);
    await rest(); // the hello is read
    return { sock, kinds, px: () => has?.px };
  }

  it("a DLL that takes parts gets only what changed in a picture it has; an older one every picture whole", async () => {
    const { pipe, fake, cockpit, drawn } = setup();
    cockpit.setSettings({ enabled: true });
    await drawn();
    const w = only(fake.made);
    const game = await builder(pipe, cockpit, FRAME_VERSION_PART);
    const older = await builder(pipe, cockpit, FRAME_VERSION_SIZE);
    const [a, W, H] = [plain(20, 10), 20, 10];
    const b = changedAt(a, W, [3, 2], [6, 4]);
    const c = changedAt(b, W, [0, 0], [19, 9]); // most of it
    const d = changedAt(c, W, [19, 9]);
    const steps: [Buffer, string | null][] = [
      [a, "whole"],
      [b, "part 4x3 at 3,2"],
      [Buffer.from(b), null], // the same again: nothing to tell
      [c, "whole"],
      [d, "part 1x1 at 19,9"],
    ];
    const want: string[] = [];
    for (const [px, kind] of steps) {
      w.paint!(null, null, painted(px, W, H));
      if (kind) want.push(kind);
      await until(() => older.kinds.length === want.length && game.kinds.length === want.length);
      await rest();
      expect(game.kinds).toEqual(want);
      expect(game.px()!.equals(px)).toBe(true);
      expect(older.px()!.equals(px)).toBe(true);
    }
    expect(older.kinds).toEqual(want.map(() => "whole"));
    // As many bytes in another shape are another picture.
    w.paint!(null, null, painted(d, H, W));
    await until(() => game.kinds.length === want.length + 1);
    expect(game.kinds.at(-1)).toBe("whole");
    // A game started now has none of it.
    const later = await builder(pipe, cockpit, FRAME_VERSION_PART);
    w.paint!(null, null, painted(changedAt(d, H, [1, 1]), H, W));
    await until(() => later.kinds.length > 0 && game.kinds.at(-1) === "part 1x1 at 1,1");
    await rest();
    expect(later.kinds[0]).toBe("whole");
    expect(later.px()!.equals(changedAt(d, H, [1, 1]))).toBe(true);
  });

  it("a DLL that missed a picture gets the next one whole, then parts again", async () => {
    const { pipe, fake, cockpit, drawn } = setup();
    cockpit.setSettings({ enabled: true });
    await drawn();
    const w = only(fake.made);
    const quick = await builder(pipe, cockpit, FRAME_VERSION_PART);
    const slow = await builder(pipe, cockpit, FRAME_VERSION_PART, true);
    const S = 1000;
    let px = plain(S, S);
    for (let n = 0; n < 3; ++n) {
      if (n) px = changedAt(px, S, [n * 10, n]);
      w.paint!(null, null, painted(px, S, S));
      await until(() => quick.kinds.length === n + 1);
      await rest(); // its drain is seen
    }
    expect(quick.kinds).toEqual(["whole", "part 1x1 at 10,1", "part 1x1 at 20,2"]);
    slow.sock.resume();
    await until(() => slow.kinds.length === 2);
    await rest();
    expect(slow.kinds).toEqual(["whole", "whole"]);
    expect(slow.px()!.equals(px)).toBe(true);
    px = changedAt(px, S, [500, 500]);
    w.paint!(null, null, painted(px, S, S));
    await until(() => slow.kinds.length === 3 && quick.kinds.length === 4);
    expect(slow.kinds[2]).toBe("part 1x1 at 500,500");
    expect(slow.px()!.equals(px) && quick.px()!.equals(px)).toBe(true);
  });

  it("a hello of version 1 opens no slots", async () => {
    const { pipe, fake, cockpit, drawn } = setup();
    cockpit.setSettings({ enabled: true, slotMode: true, addSlot: true, taken: ["fss", "jump"] });
    await drawn();
    const game = await dll(pipe, cockpit, 1);
    fake.made[1]!.paint!(null, null, picture(2));
    fake.made[0]!.paint!(null, null, picture(1));
    await until(() => game.pictures().length > 0);
    await rest();
    expect(game.pictures()).toEqual([[0, 1]]);
  });

  it("another EDEXO already serves the game: nothing is drawn, and it is asked again a minute later", async () => {
    const first = setup();
    first.cockpit.setSettings({ enabled: true });
    const said: string[] = [];
    const second = setup({ pipeName: first.pipe, log: (s: string) => said.push(s) });
    const blocked = () => said.filter((s) => s.includes("another EDEXO already serves")).length;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      second.cockpit.setSettings({ enabled: true });
      await until(() => blocked() === 1, 1e12);
      expect(second.fake.made.every((w) => w.destroyed)).toBe(true);
      const made = second.fake.made.length;
      vi.setSystemTime(Date.now() + 59_000);
      second.cockpit.check();
      await rest();
      expect(second.fake.made).toHaveLength(made);
      first.cockpit.dispose();
      vi.setSystemTime(Date.now() + 2_000);
      second.cockpit.check();
      expect(second.fake.made).toHaveLength(made + 1);
      await until(() => said.some((s) => s.includes("the pipe is ours again")), 1e12);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a page loaded again is handed its Look again", async () => {
    const { fake, cockpit } = setup();
    cockpit.setSettings({ enabled: true });
    const w = only(fake.made);
    const looks = () => w.scripts.filter((s) => s.includes("__edexoCockpitLook")).length;
    await until(() => looks() > 0);
    await rest();
    const had = looks();
    cockpit.setSettings({});
    await rest();
    expect(looks()).toBe(had); // the page has it
    w.loaded!();
    await rest();
    expect(looks()).toBe(had + 1);
  });

  it("the pages follow the card order", () => {
    const { cockpit } = setup({ getOrder: () => ["jump", "fss"] });
    cockpit.setSettings({ enabled: true });
    expect(cockpit.state().page).toBe("/hud-overlay.html?s=jump,fss&cockpit=1");
  });

  it("settings that could not be written are said to be so", () => {
    const { ini } = setup();
    writeFileSync(ini, "a file where the folder should be");
    const { cockpit } = setup({ iniPath: path.join(ini, "edexo_hud.ini") });
    const r = cockpit.setSettings({ enabled: true });
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
  });

  it("an outline left from a session that ended while a slot was being placed goes at the start", () => {
    const { ini, cockpit } = setup();
    writeFileSync(ini, cockpitIniText(cleanCockpitSettings({ enabled: true, slotMode: true, edit: 1 })));
    expect(cockpit.getSettings().edit).toBe(1);
    cockpit.start();
    expect(readCockpitSettings(readFileSync(ini, "utf8")).edit).toBe(0);
  });

  it("hiding is on unless the file says no", () => {
    expect(readCockpitSettings("overlay = 1\nimage = live\n").hideFocus).toBe(true);
    expect(COCKPIT_DEFAULTS.hideFocus).toBe(true);
    const off = cleanCockpitSettings({ hideFocus: false });
    expect(readCockpitSettings(cockpitIniText(off)).hideFocus).toBe(false);
    expect(cleanCockpitSettings({ enabled: true }, off).hideFocus).toBe(false);
  });

  it("is as bright as the game's own HUD when asked to, and keeps the commander's own for later", () => {
    let game: number | null = 1;
    const { ini, cockpit } = setup({ getGameLight: () => game });
    const lines = () => [...readFileSync(ini, "utf8").matchAll(/^(\S*brightness) = (\S+)/gm)].map((m) => `${m[1]} ${m[2]}`);
    cockpit.setSettings({ enabled: true, slotMode: true, slots: [{ brightness: 1.2 }, { brightness: 0.8, sections: ["jump"] }] });
    expect(lines()).toEqual(["brightness 1.2", "slot2.brightness 0.8"]);
    expect(cockpit.getSettings().gameLight).toBe(false);
    cockpit.setSettings({ gameLight: true });
    // The DLL is told to take the game's; the brightness beside it is for where it cannot. Every slot, whatever its own is.
    expect(readFileSync(ini, "utf8")).toMatch(/^gamelight = 1\r$/m);
    expect(lines()).toEqual(["brightness 0.46", "ownbrightness 1.2", "slot2.brightness 0.46", "slot2.ownbrightness 0.8"]);
    // Turned down in the game: at the next look. Not to black, and as it was where the game's cannot be told.
    game = 0.5;
    cockpit.check();
    expect(lines()[0]).toBe("brightness 0.23");
    game = 0;
    cockpit.check();
    expect(lines()[0]).toBe("brightness 0.1");
    game = null;
    cockpit.check();
    expect(lines()[0]).toBe("brightness 1.2");
    game = 0.5;
    cockpit.check();
    // The launcher shows and changes the commander's own.
    expect(cockpit.getSettings().slots.map((s) => s.brightness)).toEqual([1.2, 0.8]);
    cockpit.setSettings({ slot: 1, brightness: 1 });
    expect(lines().slice(0, 2)).toEqual(["brightness 0.23", "ownbrightness 1"]);
    // Nothing changed: the file is left alone.
    const kept = readFileSync(ini, "utf8");
    rmSync(ini);
    writeFileSync(ini, kept);
    cockpit.check();
    expect(readFileSync(ini, "utf8")).toBe(kept);
    cockpit.setSettings({ gameLight: false });
    expect(lines()).toEqual(["brightness 1", "slot2.brightness 0.8"]);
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
    const { ini, pipe, fake, cockpit, drawn } = setup();
    writeFileSync(ini, "image = live\n");
    cockpit.check();
    await drawn();
    const sock = net.connect(pipe);
    let bytes = 0;
    sock.on("data", (d) => (bytes += d.length));
    sock.on("error", () => {});
    await until(() => cockpit.state().clients === 1);
    only(fake.made).paint!(null, null, { getSize: () => ({ width: 1, height: 4097 }), toBitmap: () => Buffer.alloc(4097 * 4) });
    await new Promise((r) => setTimeout(r, 50));
    expect(bytes).toBe(0);
    only(fake.made).paint!(null, null, { getSize: () => ({ width: 1, height: 4096 }), toBitmap: () => Buffer.alloc(4096 * 4, 1) });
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
