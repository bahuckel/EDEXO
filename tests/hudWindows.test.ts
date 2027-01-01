/**
 * The HUD overlay windows (electron/hudWindows.cjs), driven with a fake Electron.
 *
 * Split out of electron/main.cjs on 2026-09-28. main.cjs required Electron at the top and kept all
 * of this in module state, so none of it could run outside the app; the factory takes Electron's
 * `app`, `BrowserWindow` and `screen` as arguments, and these fakes record what it asks of them.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { HUD_PATH_BY_SECTION, HUD_SECTION_BY_PATH } = require("../electron/hudGeometry.cjs") as {
  HUD_PATH_BY_SECTION: Record<string, string>;
  HUD_SECTION_BY_PATH: Record<string, string>;
};
const hw = require("../electron/hudWindows.cjs") as {
  createHudWindows: (deps: unknown) => Huds;
  hudPathFrom: (o: unknown, fallback?: string) => string;
  hudWidthFrom: (o: unknown) => number;
  hudHeightFrom: (o: unknown) => number;
  hudSlotKey: (p: string) => string;
  MAX_HUD_OVERLAYS: number;
  HUD_MIN_HEIGHT: number;
  HUD_MAX_HEIGHT: number;
};

type Huds = {
  paths: () => string[];
  count: () => number;
  isHidden: () => boolean;
  setOnFoot: (on: boolean) => void;
  layout: () => { corner: string; order: string[]; hidden: boolean; shortcut: string };
  setLayout: (o: unknown) => { corner: string; order: string[] };
  request: (
    p: string,
    w: number,
    h: number,
    icon: unknown,
    mode: "open" | "toggle" | "set" | "swap",
  ) => Promise<{ opened: boolean; paths: string[]; error?: string }>;
  close: (p: string) => { closed: boolean; paths: string[] };
  toggleVisibility: (force?: boolean) => boolean;
  setGameAway: (away: boolean) => void;
  isGameAway: () => boolean;
  setFocusAway: (away: boolean) => void;
  isFocusAway: () => boolean;
  idlePaths: () => string[];
  restore: (icon: unknown) => Promise<void>;
  isRestoring: () => boolean;
  destroyAll: () => void;
  dispose: () => void;
  pushPrefs: (p: unknown) => void;
  resizeFromPage: (win: unknown, o: unknown) => { ok: boolean };
  setLayoutPathResolver: (fn: () => string) => void;
  setMoveMode: (on: boolean) => boolean;
  setGamePoint: (p: { x: number; y: number } | null) => void;
  raiseVisible: () => void;
  isMoving: () => boolean;
  dragFromPage: (win: unknown, phase: string) => { ok: boolean };
  chainFromPage: (win: unknown, dir: string) => Promise<{ ok: boolean; path?: string }>;
  unchainFromPage: (win: unknown) => Promise<{ ok: boolean }>;
  loadLayout: () => void;
  relayout: () => void;
};

const WORK = { x: 0, y: 0, width: 1920, height: 1080 };
/** A second monitor to the right of the primary, for free move. */
const SECOND = { x: 1920, y: 0, width: 2560, height: 1440 };
let cursor = { x: 0, y: 0 };
function nearestDisplay(p: { x: number; y: number }) {
  const dist = (b: typeof WORK) =>
    Math.hypot(Math.max(b.x - p.x, 0, p.x - (b.x + b.width - 1)), Math.max(b.y - p.y, 0, p.y - (b.y + b.height - 1)));
  const b = dist(SECOND) < dist(WORK) ? SECOND : WORK;
  return { bounds: b, workArea: b };
}

class FakeWindow {
  static all: FakeWindow[] = [];
  bounds: { x: number; y: number; width: number; height: number };
  visible = false;
  destroyed = false;
  url = "";
  sent: [string, unknown][] = [];
  private handlers: Record<string, (() => void)[]> = {};
  webContents = {
    on: () => {},
    once: () => {},
    send: (ch: string, v: unknown) => this.sent.push([ch, v]),
  };
  constructor(opts: { width: number; height: number }) {
    this.bounds = { x: 0, y: 0, width: opts.width, height: opts.height };
    FakeWindow.all.push(this);
  }
  on(ev: string, fn: () => void) {
    (this.handlers[ev] ??= []).push(fn);
  }
  once(ev: string, fn: () => void) {
    this.on(ev, fn);
  }
  /** A load waits while its URL holds a gate (`FakeWindow.gates`), so a test can order two loads. */
  static gates = new Map<string, Promise<void>>();
  private loadSeq = 0;
  async loadURL(url: string) {
    if (url.includes("/missing")) throw new Error("ERR_FAILED (-2)");
    // As Chromium does: a newer load aborts the one still in flight.
    const seq = ++this.loadSeq;
    for (const [part, gate] of FakeWindow.gates) if (url.includes(part)) await gate;
    if (seq !== this.loadSeq) throw new Error("ERR_ABORTED (-3)");
    this.url = url;
  }
  isDestroyed() {
    return this.destroyed;
  }
  /** What Electron does when the page has painted (`ready-to-show`), which may come late. */
  paint() {
    for (const fn of this.handlers["ready-to-show"] ?? []) fn();
  }
  destroy() {
    this.destroyed = true;
    for (const fn of this.handlers.closed ?? []) fn();
  }
  close() {
    this.destroy();
  }
  getSize() {
    return [this.bounds.width, this.bounds.height];
  }
  getBounds() {
    return { ...this.bounds };
  }
  /**
   * Windows with monitors at different scaling: Electron's setBounds on the other monitor can land
   * at a size scaled by the ratio of the two (a commander's report, 2026-10-02). 1 = no distortion.
   */
  static secondScreenSizeFactor = 1;
  /**
   * The other way Windows does it (2026-10-03, the tall HUD at 125 %): the size lands as asked, and the
   * window grows by the ratio a moment later, once, when it has crossed onto the other monitor.
   */
  static lateDpiGrowFactor = 1;
  setBounds(b: Partial<FakeWindow["bounds"]>) {
    const wasSecond = this.bounds.x >= SECOND.x;
    this.bounds = { ...this.bounds, ...b };
    if (b.height != null && this.bounds.x >= SECOND.x) {
      this.bounds.height = Math.round(b.height * FakeWindow.secondScreenSizeFactor);
    }
    if (FakeWindow.lateDpiGrowFactor !== 1 && !wasSecond && this.bounds.x >= SECOND.x) {
      const f = FakeWindow.lateDpiGrowFactor;
      setTimeout(() => {
        this.bounds.height = Math.round(this.bounds.height * f);
        this.bounds.width = Math.round(this.bounds.width * f);
      }, 20);
    }
  }
  hide() {
    this.visible = false;
  }
  show() {
    this.visible = true;
  }
  shows = 0;
  showInactive() {
    this.visible = true;
    this.shows += 1;
  }
  isVisible() {
    return this.visible;
  }
  setAlwaysOnTop() {}
  raised = 0;
  moveTop() {
    this.raised += 1;
  }
  ignoresMouse = true;
  setIgnoreMouseEvents(v: boolean) {
    this.ignoresMouse = v;
  }
  setVisibleOnAllWorkspaces() {}
}

let dir: string;
let layoutFile: string;
let runtime: { getLocalBaseUrl: () => string } | null;
let changes: number;

function make(): Huds {
  const huds = hw.createHudWindows({
    electron: {
      app: { getPath: () => dir },
      BrowserWindow: FakeWindow,
      screen: {
        getPrimaryDisplay: () => ({ workArea: WORK }),
        getDisplayNearestPoint: nearestDisplay,
        getCursorScreenPoint: () => ({ ...cursor }),
        on: () => {},
      },
    },
    getRuntime: () => runtime,
    preloadPath: "preload.cjs",
    onChange: () => (changes += 1),
  });
  huds.setLayoutPathResolver(() => layoutFile);
  return huds;
}
const live = () => FakeWindow.all.filter((w) => !w.destroyed);

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "edexo-hudwin-"));
  layoutFile = path.join(dir, "hud-layout.json");
  runtime = { getLocalBaseUrl: () => "http://127.0.0.1:7111" };
  changes = 0;
  FakeWindow.all = [];
  FakeWindow.secondScreenSizeFactor = 1;
  FakeWindow.gates = new Map();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("reading an overlay request", () => {
  it("fills the same defaults for the IPC channels and the HTTP bridge", () => {
    expect(hw.hudPathFrom({})).toBe("/distance-overlay.html");
    expect(hw.hudPathFrom({ pathname: "fss-scan-overlay.html" })).toBe("/fss-scan-overlay.html");
    expect(hw.hudPathFrom({}, "/hud-overlay.html")).toBe("/hud-overlay.html");
    expect(hw.hudWidthFrom({ width: "512.7" })).toBe(512);
    expect(hw.hudWidthFrom({ width: -3 })).toBe(404);
    expect(hw.hudHeightFrom(null)).toBe(330);
    expect(hw.hudSlotKey("/hud-overlay.html?s=fss,distance")).toBe("/hud-overlay.html");
  });
});

describe("the stack", () => {
  it("opens windows at the server's URL and stacks them in the top-right corner, one width", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 380, 120, null, "open");
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    expect(huds.paths()).toEqual(["/fss-scan-overlay.html", "/distance-overlay.html"]);
    const [a, b] = live();
    expect(a!.url).toBe("http://127.0.0.1:7111/fss-scan-overlay.html");
    // The widest asked for sets the column; right-aligned 14 px in, 6 px between windows.
    expect(a!.bounds).toMatchObject({ x: 1920 - 14 - 404, y: 14, width: 404 });
    expect(b!.bounds).toMatchObject({ x: 1920 - 14 - 404, y: 14 + 120 + 6, width: 404 });
    expect(changes).toBeGreaterThan(0);
  });

  /*
    Owner, 2026-10-04: on a 125 % screen every panel is a quarter taller, the stack ran past the bottom
    and the windows there were pushed up over the ones above. Past the screen's height it goes on in a
    second column, inwards.
  */
  it("a stack taller than the screen goes on in a second column instead of overlapping", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 404, 500, null, "open");
    await huds.request("/distance-overlay.html", 404, 500, null, "open");
    await huds.request("/hud-overlay.html", 404, 500, null, "open");
    const [a, b, c] = live();
    const right = 1920 - 14 - 404;
    expect(a!.bounds).toMatchObject({ x: right, y: 14 });
    expect(b!.bounds).toMatchObject({ x: right, y: 14 + 500 + 6 });
    expect(c!.bounds).toMatchObject({ x: right - 404 - 6, y: 14 });
    huds.setLayout({ corner: "bl" });
    expect(a!.bounds).toMatchObject({ x: 14, y: 1080 - 14 - 500 });
    expect(c!.bounds).toMatchObject({ x: 14 + 404 + 6, y: 1080 - 14 - 500 });
    huds.setLayout({ freeOn: true, free: { x: 100, y: 300 } });
    // Free: each column as high as it fits, the second to the right of the first.
    expect(a!.bounds).toMatchObject({ x: 100, y: 1080 - 1006 });
    expect(c!.bounds).toMatchObject({ x: 100 + 410, y: 300 });
  });

  it("follows the chosen corner and order, and keeps the column on screen", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 404, 120, null, "open");
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    huds.setLayout({ corner: "bl", order: ["/distance-overlay.html"] });
    const [fss, dist] = live();
    // Bottom-anchored: the first in `order` is outermost, so it sits at the very bottom.
    expect(dist!.bounds).toMatchObject({ x: 14, y: 1080 - 14 - 330 });
    expect(fss!.bounds.y).toBe(1080 - 14 - 330 - 6 - 120);
    expect(JSON.parse(readFileSync(layoutFile, "utf8")).corner).toBe("bl");
  });

  it("closes a page on a second toggle, and a `set` navigates the open window instead of adding one", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "toggle");
    expect(huds.count()).toBe(1);
    await huds.request("/distance-overlay.html", 404, 330, null, "toggle");
    expect(huds.count()).toBe(0);

    await huds.request("/hud-overlay.html?s=fss", 404, 300, null, "set");
    const r = await huds.request("/hud-overlay.html?s=fss,distance", 404, 500, null, "set");
    expect(r.opened).toBe(true);
    expect(live()).toHaveLength(1);
    expect(live()[0]!.url).toBe("http://127.0.0.1:7111/hud-overlay.html?s=fss,distance");
  });

  it("keeps at most the limit, dropping the oldest", async () => {
    const huds = make();
    for (let i = 0; i <= hw.MAX_HUD_OVERLAYS; i += 1)
      await huds.request(`/p${i}.html`, 404, 100, null, "open");
    expect(huds.count()).toBe(hw.MAX_HUD_OVERLAYS);
    expect(huds.paths()[0]).toBe("/p1.html");
  });

  it("has room for every HUD at once, and brings them all back (the 10th closed the oldest without a word)", async () => {
    const all = Object.keys(HUD_SECTION_BY_PATH);
    const huds = make();
    for (const p of all) await huds.request(p, 404, 100, null, "open");
    expect(huds.paths()).toEqual(all);
    // The merged page beside them takes nobody's place either.
    await huds.request("/hud-overlay.html", 404, 100, null, "open");
    expect(huds.paths()).toEqual([...all, "/hud-overlay.html"]);
    expect(JSON.parse(readFileSync(layoutFile, "utf8")).open).toHaveLength(all.length + 1);
    const next = make();
    next.loadLayout();
    await next.restore(null);
    expect(next.count()).toBe(all.length + 1);
  });

  it("answers 'not ready' before the server is up, and drops a page that will not load", async () => {
    runtime = null;
    const huds = make();
    expect(await huds.request("/distance-overlay.html", 404, 330, null, "open")).toMatchObject({
      opened: false,
      error: "Server not ready yet.",
    });
    runtime = { getLocalBaseUrl: () => "http://127.0.0.1:7111" };
    const r = await huds.request("/missing-overlay.html", 404, 330, null, "open");
    expect(r.opened).toBe(false);
    expect(r.error).toMatch(/ERR_FAILED/);
    expect(huds.count()).toBe(0);
  });

  it("closes one page by path, and all of them at shutdown", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 404, 120, null, "open");
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    expect(huds.close("/fss-scan-overlay.html")).toEqual({ closed: true, paths: ["/distance-overlay.html"] });
    expect(huds.close("/nope.html").closed).toBe(false);
    huds.destroyAll();
    expect(live()).toHaveLength(0);
  });
});

describe("hiding and showing (the hotkey)", () => {
  it("hides every window, and showing puts them back", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    expect(huds.toggleVisibility()).toBe(true);
    expect(live()[0]!.visible).toBe(false);
    expect(huds.toggleVisibility()).toBe(false);
    expect(live()[0]!.visible).toBe(true);
    huds.toggleVisibility(true); // leave no keep-on-top timer running
  });

  it("is a choice of its own on foot: shown there also for who hides them in the ship, and both are kept", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    const seen = () => [huds.isHidden(), live()[0]!.visible];
    huds.toggleVisibility(true);
    expect(seen()).toEqual([true, false]);
    huds.setOnFoot(true);
    expect(seen()).toEqual([false, true]);
    huds.setFocusAway(true); // another program in front: away there as in the ship
    expect(live()[0]!.visible).toBe(false);
    huds.setFocusAway(false);
    huds.setOnFoot(false);
    expect(seen()).toEqual([true, false]);
    huds.setOnFoot(true);
    expect(huds.toggleVisibility()).toBe(true); // the key, on foot
    huds.setOnFoot(false);
    huds.toggleVisibility(false);
    huds.setOnFoot(true);
    expect(seen()).toEqual([true, false]);

    const next = make();
    next.loadLayout();
    expect(next.isHidden()).toBe(false);
    next.setOnFoot(true);
    expect(next.isHidden()).toBe(true);
    huds.toggleVisibility(true);
  });

  it("reopens the remembered set when there is nothing on screen to show", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    huds.destroyAll();
    huds.toggleVisibility(true);
    huds.toggleVisibility(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(huds.paths()).toEqual(["/distance-overlay.html"]);
    huds.toggleVisibility(true);
  });

  it("steps aside while the game is away and comes back with it, without touching the saved choice", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    huds.setGameAway(true);
    expect(live()[0]!.visible).toBe(false);
    expect(huds.isHidden()).toBe(false); // the commander's own choice is unchanged
    expect(JSON.parse(readFileSync(layoutFile, "utf8")).hidden).toBe(false);
    huds.setGameAway(false);
    expect(live()[0]!.visible).toBe(true);
    // Hidden by the hotkey stays hidden when the game comes back.
    huds.toggleVisibility(true);
    huds.setGameAway(true);
    huds.setGameAway(false);
    expect(live()[0]!.visible).toBe(false);
    huds.toggleVisibility(true);
  });

  it("steps aside while another window is in front, unless that option is off (owner, 2026-09-30)", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    const win = live()[0]!;
    huds.setFocusAway(true);
    expect(win.visible).toBe(false);
    huds.setFocusAway(false);
    expect(win.visible).toBe(true);
    // Off: the game losing focus changes nothing; the option is saved with the layout.
    huds.setLayout({ hideUnfocused: false });
    expect(JSON.parse(readFileSync(layoutFile, "utf8")).hideUnfocused).toBe(false);
    huds.setFocusAway(true);
    expect(win.visible).toBe(true);
    // Turning it back on while away hides at once.
    huds.setLayout({ hideUnfocused: true });
    expect(win.visible).toBe(false);
    // The hotkey shows them anyway, and forgets the away state.
    expect(huds.toggleVisibility()).toBe(false);
    expect(win.visible).toBe(true);
    expect(huds.isFocusAway()).toBe(false);
    huds.toggleVisibility(true);
  });

  it("with Elite closed and the HUD shown by hand, it still shows only while the app or the game is in front (owner, 2026-10-21)", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    const win = live()[0]!;
    huds.setGameAway(true);
    huds.toggleVisibility(false);
    expect(win.visible).toBe(true);
    // Another program in front (Discord, a browser, another game): hidden.
    huds.setFocusAway(true);
    expect(win.visible).toBe(false);
    // The launcher or an app window in front again: back.
    huds.setFocusAway(false);
    expect(win.visible).toBe(true);
    // The same once the game runs.
    huds.setGameAway(false);
    huds.setFocusAway(true);
    expect(win.visible).toBe(false);
    huds.setFocusAway(false);
    expect(win.visible).toBe(true);
  });

  it("shows on the hotkey while the game is away (and forgets the away state)", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    huds.setGameAway(true);
    expect(huds.toggleVisibility()).toBe(false);
    expect(live()[0]!.visible).toBe(true);
    expect(huds.isGameAway()).toBe(false);
    huds.toggleVisibility(true);
  });

  it("opens only the HUD picked when all were closed while the game is away, not the last set with it", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 404, 330, null, "open");
    huds.close("/fss-scan-overlay.html");
    huds.setGameAway(true);
    await huds.request("/jump-overlay.html", 404, 330, null, "toggle");
    await new Promise((r) => setTimeout(r, 20));
    expect(huds.paths()).toEqual(["/jump-overlay.html"]);
  });

  it("un-hides when the commander asks for a HUD from the picker", async () => {
    const huds = make();
    huds.toggleVisibility(true);
    await huds.request("/distance-overlay.html", 404, 330, null, "toggle");
    expect(huds.isHidden()).toBe(false);
    huds.toggleVisibility(true);
  });

  it("a profile that changes with the ship points the open panel elsewhere and opens another, all still hidden", async () => {
    const huds = make();
    await huds.request("/hud-overlay.html?s=jump,fss", 404, 330, null, "set");
    huds.toggleVisibility(true);
    await huds.request("/hud-overlay.html?s=ship", 404, 330, null, "swap");
    await huds.request("/jump-overlay.html", 404, 330, null, "swap");
    for (const w of live()) w.paint();
    expect(huds.paths()).toEqual(["/hud-overlay.html?s=ship", "/jump-overlay.html"]);
    expect(live().map((w) => [w.url.split("/").pop(), w.visible])).toEqual([["hud-overlay.html?s=ship", false], ["jump-overlay.html", false]]);
    expect(huds.isHidden()).toBe(true);
    // With the game away they stay away as well.
    huds.toggleVisibility(false);
    huds.setGameAway(true);
    await huds.request("/hud-overlay.html?s=fss", 404, 330, null, "swap");
    expect(huds.isGameAway()).toBe(true);
    expect(live().some((w) => w.visible)).toBe(false);
  });

  it("says while the last run's windows are still coming back, also when there were none", async () => {
    const huds = make();
    await huds.request("/jump-overlay.html", 404, 330, null, "set");
    const next = make();
    next.loadLayout();
    let open = () => {};
    FakeWindow.gates.set("jump-overlay", new Promise((r) => (open = () => r())));
    expect(next.isRestoring()).toBe(true);
    const done = next.restore(null);
    expect(next.isRestoring()).toBe(true);
    open();
    await done;
    expect(next.isRestoring()).toBe(false);
    expect(next.paths()).toEqual(["/jump-overlay.html"]);
    writeFileSync(layoutFile, "{}");
    const fresh = make();
    fresh.loadLayout();
    await fresh.restore(null);
    expect(fresh.isRestoring()).toBe(false);
  });
});

describe("back on top when the game comes to the front (plan 2.1, Fable C10)", () => {
  it("coming back to the game does not show a window that is already up (the blinks, 2026-10-02)", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    const [w] = live();
    huds.toggleVisibility(false);
    const shows = w!.shows;
    huds.setFocusAway(false);
    huds.raiseVisible();
    huds.raiseVisible();
    expect(w!.shows).toBe(shows);
    expect(w!.visible).toBe(true);
  });

  it("raises every visible HUD at once, and none while they are hidden", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 404, 120, null, "open");
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    const [a, b] = live();
    const before = [a!.raised, b!.raised];
    huds.raiseVisible();
    expect([a!.raised - before[0]!, b!.raised - before[1]!]).toEqual([1, 1]);
    huds.toggleVisibility(true);
    const hidden = [a!.raised, b!.raised];
    huds.raiseVisible();
    expect([a!.raised, b!.raised]).toEqual(hidden);
  });

  it("asks for the top again every 15 s while a HUD shows: a game coming to the front pushes it down unsaid", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const huds = make();
      await huds.request("/fss-scan-overlay.html", 404, 120, null, "open");
      await huds.request("/distance-overlay.html", 404, 330, null, "open");
      const [a, b] = live();
      for (const w of [a, b]) w!.paint();
      const before = [a!.raised, b!.raised];
      vi.advanceTimersByTime(30_000);
      expect([a!.raised - before[0]!, b!.raised - before[1]!]).toEqual([2, 2]);
      huds.toggleVisibility(true);
      const hidden = [a!.raised, b!.raised];
      vi.advanceTimersByTime(60_000);
      expect([a!.raised, b!.raised]).toEqual(hidden);
      expect(a!.visible).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      huds.toggleVisibility(false);
      const shown = a!.raised;
      vi.advanceTimersByTime(15_000);
      expect(a!.raised).toBe(shown + 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the corner stack and the game's monitor (plan 2.1, Fable C12)", () => {
  it("goes to the monitor the game's window is on, and stays on the primary until it is known", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    const [w] = live();
    // Not known yet: the primary, top-right as always.
    expect(w!.bounds.x).toBe(WORK.x + WORK.width - 14 - 404);
    // Elite in front on the second screen.
    huds.setGamePoint({ x: SECOND.x + 1280, y: 720 });
    huds.relayout();
    expect(w!.bounds.x).toBe(SECOND.x + SECOND.width - 14 - 404);
    expect(w!.bounds.y).toBe(SECOND.y + 14);
    // Back on the primary.
    huds.setGamePoint({ x: 960, y: 540 });
    huds.relayout();
    expect(w!.bounds.x).toBe(WORK.x + WORK.width - 14 - 404);
  });
});

describe("free move (owner, 2026-10-02: the HUD anywhere, on any screen)", () => {
  const twoHuds = async (huds: Huds) => {
    await huds.request("/fss-scan-overlay.html", 404, 120, null, "open");
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    return live();
  };

  it("switched on, the stack stays where it was and the spot is saved", async () => {
    const huds = make();
    const [a] = await twoHuds(huds);
    const before = { ...a!.bounds };
    huds.setLayout({ freeOn: true });
    expect(a!.bounds).toMatchObject({ x: before.x, y: before.y });
    const file = JSON.parse(readFileSync(layoutFile, "utf8"));
    expect(file.freeOn).toBe(true);
    expect(file.free).toMatchObject({ x: before.x, y: before.y, bottom: false });
  });

  it("placing: the windows take the mouse and show the frame, a drag moves the window grabbed alone, Done ends it", async () => {
    const huds = make();
    const [a, b] = await twoHuds(huds);
    huds.setLayout({ freeOn: true });
    huds.toggleVisibility(true);
    expect(huds.setMoveMode(true)).toBe(true);
    // Shown while placing, whatever hid them; click-through off; the page told.
    expect(a!.visible).toBe(true);
    expect(a!.ignoresMouse).toBe(false);
    expect(b!.sent).toContainEqual(["edexo:hud-move-mode", { on: true }]);
    const startA = { ...a!.bounds };
    const startB = { ...b!.bounds };
    // Unmerged, every HUD moves on its own (owner, 2026-11-01): the one grabbed, the other stays.
    cursor = { x: 1600, y: 40 };
    expect(huds.dragFromPage(b, "start").ok).toBe(true);
    cursor = { x: 900, y: 240 };
    huds.dragFromPage(b, "move");
    expect(b!.bounds).toMatchObject({ x: startB.x - 700, y: startB.y + 200 });
    expect(a!.bounds).toMatchObject({ x: startA.x, y: startA.y });
    huds.dragFromPage(b, "end");
    const file = JSON.parse(readFileSync(layoutFile, "utf8"));
    expect(file.freeEach["/distance-overlay.html"]).toMatchObject({ x: startB.x - 700, y: startB.y + 200, bottom: false });
    // The other one: grabbed next, it moves alone too, and the first keeps its spot.
    cursor = { x: 1600, y: 20 };
    huds.dragFromPage(a, "start");
    cursor = { x: 1500, y: 520 };
    huds.dragFromPage(a, "move");
    huds.dragFromPage(a, "end");
    expect(a!.bounds).toMatchObject({ x: startA.x - 100, y: startA.y + 500 });
    expect(b!.bounds).toMatchObject({ x: startB.x - 700, y: startB.y + 200 });
    huds.dragFromPage(b, "done");
    expect(huds.isMoving()).toBe(false);
    expect(a!.ignoresMouse).toBe(true);
    // Hidden again: the commander's choice was hidden before placing.
    expect(a!.visible).toBe(false);
  });

  it("merged into one window, a drag moves it from the shared spot", async () => {
    const huds = make();
    await huds.request("/hud-overlay.html", 404, 330, null, "open");
    const [w] = live();
    huds.setLayout({ freeOn: true });
    huds.setMoveMode(true);
    const start = { ...w!.bounds };
    cursor = { x: 1600, y: 40 };
    huds.dragFromPage(w, "start");
    cursor = { x: 900, y: 240 };
    huds.dragFromPage(w, "move");
    huds.dragFromPage(w, "end");
    const file = JSON.parse(readFileSync(layoutFile, "utf8"));
    expect(file.free).toMatchObject({ x: start.x - 700, y: start.y + 200, bottom: false });
    expect(file.freeEach ?? {}).toEqual({});
    huds.setMoveMode(false);
  });

  it("a separate HUD keeps its own spot while the other one is idle (code review 2026-11-02)", async () => {
    const huds = make();
    const [a, b] = await twoHuds(huds);
    huds.setLayout({ freeOn: true });
    huds.toggleVisibility(true);
    huds.setMoveMode(true);
    const startB = { ...b!.bounds };
    cursor = { x: 1600, y: 40 };
    huds.dragFromPage(b, "start");
    cursor = { x: 900, y: 240 };
    huds.dragFromPage(b, "move");
    huds.dragFromPage(b, "end");
    huds.dragFromPage(b, "done");
    const own = { x: startB.x - 700, y: startB.y + 200 };
    expect(b!.bounds).toMatchObject(own);
    // The other page has nothing to show: it leaves the stack, and the one left must not go to the shared spot.
    huds.resizeFromPage(a, { height: 200, idle: true });
    expect(b!.bounds).toMatchObject(own);
    huds.resizeFromPage(a, { height: 200, idle: false });
    expect(b!.bounds).toMatchObject(own);
  });

  it("each separate HUD stays inside the screen it is on: one on each screen, none across an edge", async () => {
    const huds = make();
    const [a, b] = await twoHuds(huds);
    huds.setLayout({ freeOn: true });
    huds.setMoveMode(true);
    // b to the second screen, past its right edge: held inside it.
    cursor = { x: 0, y: 0 };
    huds.dragFromPage(b, "start");
    const sb = { ...b!.bounds };
    cursor = { x: SECOND.x + SECOND.width + 300 - sb.x, y: 200 - sb.y };
    huds.dragFromPage(b, "move");
    huds.dragFromPage(b, "end");
    expect(b!.bounds.x).toBe(SECOND.x + SECOND.width - 404);
    expect(b!.bounds.x).toBeGreaterThanOrEqual(SECOND.x);
    // a to the top left of the primary, past its edge: held inside the primary.
    cursor = { x: 0, y: 0 };
    huds.dragFromPage(a, "start");
    const sa = { ...a!.bounds };
    cursor = { x: -500 - sa.x, y: -50 - sa.y };
    huds.dragFromPage(a, "move");
    huds.dragFromPage(a, "end");
    expect(a!.bounds).toMatchObject({ x: WORK.x, y: WORK.y });
    // Each on its own screen.
    expect(a!.bounds.x + a!.bounds.width).toBeLessThanOrEqual(WORK.x + WORK.width);
    expect(b!.bounds.x).toBeGreaterThanOrEqual(SECOND.x);
    huds.setMoveMode(false);
  });

  it("dropped in the lower half of the second screen a HUD hangs from its bottom edge and grows upwards", async () => {
    const huds = make();
    const [a, b] = await twoHuds(huds);
    huds.setLayout({ freeOn: true });
    huds.setMoveMode(true);
    cursor = { x: 0, y: 0 };
    huds.dragFromPage(b, "start");
    const start = { ...b!.bounds };
    cursor = { x: 2400 - start.x, y: 900 - start.y };
    huds.dragFromPage(b, "move");
    huds.dragFromPage(b, "end");
    const own = JSON.parse(readFileSync(layoutFile, "utf8")).freeEach["/distance-overlay.html"];
    expect(own).toEqual({ x: 2400, y: 900 + 330, bottom: true });
    // A taller page keeps the bottom edge where it was dropped.
    huds.resizeFromPage(b, { height: 400 });
    expect(b!.bounds.y + b!.bounds.height).toBe(own.y);
    expect(b!.bounds.x).toBe(2400);
    // The other HUD stayed in the stack.
    expect(a!.bounds.x).not.toBe(2400);
    huds.setMoveMode(false);
  });

  /*
    A commander's report (2026-10-02): moved to another screen, the merged HUD grew taller and taller,
    to the height of the screen; unmerged, the windows piled on top of each other. On that screen
    setBounds landed at a scaled size, and the stack read every window's size back and set it again,
    so each relayout scaled it once more.
  */
  it("on a screen where a set size lands scaled, the merged panel does not keep growing", async () => {
    FakeWindow.secondScreenSizeFactor = 1.25;
    const huds = make();
    await huds.request("/hud-overlay.html", 404, 330, null, "open");
    const [w] = live();
    huds.setLayout({ freeOn: true, free: { x: 2400, y: 100 } });
    const heights: number[] = [];
    for (let i = 0; i < 20; i++) {
      // The page reports its content as it changes (a timer, a distance), and the stack relayouts.
      huds.resizeFromPage(w, { height: 500 + (i % 3) });
      huds.relayout();
      heights.push(w!.bounds.height);
    }
    expect(Math.max(...heights)).toBeLessThanOrEqual(Math.round(502 * 1.25));
    expect(heights.at(-1)).toBeLessThan(SECOND.height);
  });

  it("dragged onto a screen that resizes it a moment later, the HUD goes back to its own size", async () => {
    FakeWindow.lateDpiGrowFactor = 1.25;
    try {
      const huds = make();
      await huds.request("/hud-overlay.html", 404, 330, null, "open");
      const [w] = live();
      huds.resizeFromPage(w, { height: 500 });
      huds.setLayout({ freeOn: true, free: { x: 2400, y: 100 } });
      await new Promise((r) => setTimeout(r, 400));
      expect(w!.bounds.height).toBe(500);
      expect(w!.bounds.width).toBe(404);
    } finally {
      FakeWindow.lateDpiGrowFactor = 1;
    }
  });

  it("on that screen, separate windows do not pile on top of each other", async () => {
    FakeWindow.secondScreenSizeFactor = 1.25;
    const huds = make();
    const [a, b] = await twoHuds(huds);
    huds.setLayout({ freeOn: true, free: { x: 2400, y: 100 } });
    for (let i = 0; i < 5; i++) {
      huds.resizeFromPage(a, { height: 120 });
      huds.resizeFromPage(b, { height: 330 });
      huds.relayout();
    }
    expect(b!.bounds.y).toBeGreaterThanOrEqual(a!.bounds.y + a!.bounds.height);
    expect(a!.bounds.height).toBeLessThanOrEqual(Math.round(120 * 1.25));
    expect(b!.bounds.height).toBeLessThanOrEqual(Math.round(330 * 1.25));
  });

  it("a merged HUD as tall as the screen still follows a drag (owner, 2026-10-02: it would not move)", async () => {
    const huds = make();
    await huds.request("/hud-overlay.html", 404, 330, null, "open");
    const [w] = live();
    huds.resizeFromPage(w, { height: 1300 }); // taller than the 1080 screen
    huds.setLayout({ freeOn: true });
    huds.setMoveMode(true);
    cursor = { x: 1000, y: 500 };
    huds.dragFromPage(w, "start");
    const before = { ...w!.bounds };
    cursor = { x: 700, y: 300 };
    huds.dragFromPage(w, "move");
    expect(w!.bounds.x).toBe(before.x - 300);
    huds.dragFromPage(w, "end");
    huds.setMoveMode(false);
  });

  it("a spot off every screen comes back onto the nearest one", async () => {
    const huds = make();
    const [a] = await twoHuds(huds);
    huds.setLayout({ freeOn: true, free: { x: 9000, y: -500 } });
    expect(a!.bounds.x).toBe(SECOND.x + SECOND.width - 404);
    expect(a!.bounds.y).toBe(0);
  });

  it("listens to drags only while placing and only from a HUD window; no placing without free move", async () => {
    const huds = make();
    const [a] = await twoHuds(huds);
    expect(huds.setMoveMode(true)).toBe(false);
    huds.setLayout({ freeOn: true });
    expect(huds.dragFromPage(a, "start").ok).toBe(false);
    huds.setMoveMode(true);
    expect(huds.dragFromPage({}, "start").ok).toBe(false);
    // Free move off ends placing and returns the stack to its corner.
    huds.setLayout({ freeOn: false });
    expect(huds.isMoving()).toBe(false);
    expect(a!.bounds).toMatchObject({ x: 1920 - 14 - 404, y: 14 });
  });

  it("free move with no spot in the file keeps the corner, and saves no made-up spot (owner, 2026-10-26)", async () => {
    // A layout file the Tauri test shell rewrote: free move on, its own `freePx`, no `free`.
    writeFileSync(layoutFile, JSON.stringify({ corner: "tr", order: [], freeOn: true, freePx: { x: 2996, y: 534 } }));
    const huds = make();
    huds.loadLayout();
    const [a] = await twoHuds(huds);
    expect(a!.bounds).toMatchObject({ x: 1920 - 14 - 404, y: 14 });
    expect(JSON.parse(readFileSync(layoutFile, "utf8")).free ?? null).toBeNull();
  });

  it("comes back from the layout file at the saved spot", async () => {
    writeFileSync(layoutFile, JSON.stringify({ corner: "tr", order: [], freeOn: true, free: { x: 300, y: 200, bottom: false } }));
    const huds = make();
    huds.loadLayout();
    const [a] = await twoHuds(huds);
    expect(a!.bounds).toMatchObject({ x: 300, y: 200 });
  });
});

describe("the layout file", () => {
  const saved = (extra: Record<string, unknown>) =>
    writeFileSync(
      layoutFile,
      "\uFEFF" +
        JSON.stringify({
          corner: "tl",
          order: [],
          open: [{ pathname: "/fss-scan-overlay.html", width: 380, height: 120 }],
          scale: 1.5,
          ...extra,
        }),
      "utf8",
    );

  it("restores last session's HUDs shown when they were left shown, reading a file with a byte-order mark", async () => {
    saved({ hidden: false });
    const huds = make();
    huds.loadLayout();
    expect(huds.layout().corner).toBe("tl");
    await huds.restore(null);
    live()[0]!.paint();
    expect(huds.paths()).toEqual(["/fss-scan-overlay.html"]);
    expect(huds.isHidden()).toBe(false);
    expect(live()[0]!.visible).toBe(true);
    // Scale 1.5 widens the column: 380 × 1.5.
    expect(live()[0]!.bounds).toMatchObject({ x: 14, width: 570 });
    huds.toggleVisibility(true);
  });

  /*
    The owner's report (2026-09-28): after a restart the HUDs were on screen although he had hidden
    them, and the hotkey "sometimes did not work". The window painted after the restore had hidden
    it, and painting raised it — on screen while the app believed it hidden, so the next press only
    flipped the flag. A window that paints while hidden now stays hidden.
  */
  it("keeps them hidden when they were left hidden, however late a window paints", async () => {
    saved({ hidden: true });
    const huds = make();
    huds.loadLayout();
    await huds.restore(null);
    live()[0]!.paint();
    expect(huds.isHidden()).toBe(true);
    expect(live()[0]!.visible).toBe(false);
    // So the hotkey's first press really shows them.
    expect(huds.toggleVisibility()).toBe(false);
    expect(live()[0]!.visible).toBe(true);
    huds.toggleVisibility(true);
    expect(JSON.parse(readFileSync(layoutFile, "utf8")).hidden).toBe(true);
  });

  /*
    The owner's report (2026-09-30): with the game closed the overlays still came up. The process
    check answers before the restore, so the restore is what has to respect "the game is away".
  */
  it("keeps restored HUDs hidden while the game is away, through paint, page reports and relayout", async () => {
    saved({ hidden: false });
    const huds = make();
    huds.loadLayout();
    huds.setGameAway(true);
    await huds.restore(null);
    const win = live()[0]!;
    win.paint();
    huds.resizeFromPage(win, { height: 200, idle: false });
    huds.resizeFromPage(win, { height: 220 });
    huds.relayout();
    expect(win.visible).toBe(false);
    huds.setGameAway(false);
    expect(win.visible).toBe(true);
    huds.toggleVisibility(true);
  });

  it("does not record 'hidden' over a restore that brought nothing back", async () => {
    saved({ hidden: true, open: [{ pathname: "/missing-overlay.html", width: 404, height: 330 }] });
    const huds = make();
    huds.loadLayout();
    await huds.restore(null);
    expect(huds.count()).toBe(0);
    expect(huds.isHidden()).toBe(false);
  });
});

describe("what the pages report", () => {
  it("clamps a page's height, ignores jitter, and a scale change widens the column", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    const win = live()[0]!;
    expect(huds.resizeFromPage(win, { height: 5000 })).toEqual({ ok: true });
    // Asked for more than any screen: held to the screen it is on.
    expect(win.bounds.height).toBe(Math.min(hw.HUD_MAX_HEIGHT, WORK.height));
    huds.resizeFromPage(win, { height: 10 });
    expect(win.bounds.height).toBe(hw.HUD_MIN_HEIGHT);
    huds.resizeFromPage(win, { height: hw.HUD_MIN_HEIGHT + 1 });
    expect(win.bounds.height).toBe(hw.HUD_MIN_HEIGHT); // within 2 px: left alone
    huds.resizeFromPage(win, { height: 200, scale: 1.25 });
    expect(win.bounds.width).toBe(505);
    expect(JSON.parse(readFileSync(layoutFile, "utf8")).scale).toBe(1.25);
    expect(huds.resizeFromPage(null, { height: 200 })).toEqual({ ok: false });
  });

  it("an idle page steps out of the stack and stays out through the hotkey and the game; it returns on its own", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 404, 100, null, "open");
    await huds.request("/distance-overlay.html", 404, 200, null, "open");
    const [fssWin, distWin] = live() as [FakeWindow, FakeWindow];
    huds.relayout();
    const topY = fssWin.bounds.y;
    expect(distWin.bounds.y).toBeGreaterThan(topY);

    expect(huds.resizeFromPage(fssWin, { idle: true })).toEqual({ ok: true });
    expect(fssWin.visible).toBe(false);
    expect(distWin.bounds.y).toBe(topY); // the others close up
    expect(huds.idlePaths()).toEqual(["/fss-scan-overlay.html"]);

    huds.toggleVisibility(true);
    huds.toggleVisibility(false);
    expect(fssWin.visible).toBe(false);
    expect(distWin.visible).toBe(true);
    huds.setGameAway(true);
    huds.setGameAway(false);
    expect(fssWin.visible).toBe(false);

    huds.resizeFromPage(fssWin, { idle: false });
    expect(fssWin.visible).toBe(true);
    expect(fssWin.bounds.y).toBe(topY);
    expect(distWin.bounds.y).toBeGreaterThan(topY);
    // While the stack is hidden a page that wakes up stays hidden.
    huds.resizeFromPage(fssWin, { idle: true });
    huds.toggleVisibility(true);
    huds.resizeFromPage(fssWin, { idle: false });
    expect(fssWin.visible).toBe(false);
    huds.toggleVisibility(true);
  });

  it("placing makes every HUD window again, so a window made before placing never holds the drag (owner, 2026-10-05)", async () => {
    const huds = make();
    huds.setLayout({ freeOn: true });
    await huds.request("/hud-overlay.html?s=fss,jump", 404, 300, null, "open");
    const [old] = live() as [FakeWindow];
    huds.setMoveMode(true);
    for (let i = 0; i < 20 && !old.destroyed; i++) await new Promise((r) => setTimeout(r, 5));
    expect(old.destroyed).toBe(true);
    const [fresh] = live() as [FakeWindow];
    expect(fresh).not.toBe(old);
    expect(fresh.sent).toContainEqual(["edexo:hud-move-mode", { on: true }]);
    expect(huds.dragFromPage(fresh as never, "start")).toEqual({ ok: true });
    expect(huds.dragFromPage(old as never, "start")).toEqual({ ok: false });
    huds.setMoveMode(false);
  });

  it("placing shows an idle HUD too, so there is always something to drag (owner, 2026-10-05)", async () => {
    const huds = make();
    huds.setLayout({ freeOn: true });
    await huds.request("/hud-overlay.html?s=fss,jump,distance", 404, 300, null, "open");
    const [win] = live() as [FakeWindow];
    huds.relayout();
    huds.resizeFromPage(win, { idle: true });
    expect(win.visible).toBe(false);
    huds.setMoveMode(true);
    expect(win.visible).toBe(true);
    expect(huds.dragFromPage(win as never, "start")).toEqual({ ok: true });
    huds.dragFromPage(win as never, "end");
    // A page that goes idle while placing stays up; "Done" puts it away again.
    huds.resizeFromPage(win, { idle: false });
    huds.resizeFromPage(win, { idle: true });
    expect(win.visible).toBe(true);
    huds.setMoveMode(false);
    expect(win.visible).toBe(false);
  });

  it("passes the launcher's HUD settings to every open overlay", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 404, 120, null, "open");
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    huds.pushPrefs({ scale: 1.1 });
    huds.pushPrefs("nonsense");
    for (const w of live()) expect(w.sent).toEqual([["edexo:hud-prefs", { scale: 1.1 }]]);
  });
});

describe("the foreground check (electron/foregroundWatch.cjs)", () => {
  const fg = require("../electron/foregroundWatch.cjs") as { isGameOrOwn: (n: string, own: string[]) => boolean };
  it("the game and this app keep the overlays; anything else does not; unreadable never hides", () => {
    const own = ["edexocompare", "electron"];
    expect(fg.isGameOrOwn("EliteDangerous64", own)).toBe(true);
    expect(fg.isGameOrOwn("EDExoCompare", own)).toBe(true);
    expect(fg.isGameOrOwn("", own)).toBe(true);
    expect(fg.isGameOrOwn("Discord", own)).toBe(false);
    expect(fg.isGameOrOwn("chrome", own)).toBe(false);
  });
});

/** A gate a test opens by hand. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open = () => {};
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
}

describe("loads that finish late (review O-18)", () => {
  it("a HUD whose page loads after quitting began is closed, not left behind", async () => {
    const huds = make();
    const g = gate();
    FakeWindow.gates.set("/distance-overlay.html", g.wait);
    const asked = huds.request("/distance-overlay.html", 404, 330, null, "open");
    huds.dispose();
    g.open();
    const r = await asked;
    expect(r.opened).toBe(false);
    expect(live()).toHaveLength(0);
    expect(huds.count()).toBe(0);
    // And nothing new opens after it.
    await huds.request("/fss-scan-overlay.html", 404, 330, null, "open");
    expect(live()).toHaveLength(0);
  });

  it("two quick section changes end on the second, whichever load finishes first", async () => {
    const huds = make();
    await huds.request("/hud-overlay.html?s=fss", 404, 330, null, "open");
    const slow = gate();
    FakeWindow.gates.set("s=distance", slow.wait);
    const first = huds.request("/hud-overlay.html?s=distance", 404, 330, null, "set");
    const second = huds.request("/hud-overlay.html?s=nsp", 404, 330, null, "set");
    await second;
    slow.open();
    await first;
    const w = live();
    expect(w).toHaveLength(1);
    expect(w[0]!.url).toContain("s=nsp");
    expect(huds.paths()).toEqual(["/hud-overlay.html?s=nsp"]);
  });
});

/*
  Chained HUDs (owner, 2026-11-01): "if two panels of HUD are close to each other, a 'chain' button appears there,
  allowing you to click it and merge only those panels ... Merging is dependent on their initial order".
*/
describe("chaining HUDs while placing", () => {
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const offersOf = (w: { sent: unknown[][] }) =>
    w.sent.filter((m) => m[0] === "edexo:hud-chain-offers").map((m) => m[1] as { below: boolean; right: boolean; group: boolean }).at(-1);

  it("offers a chain between touching HUDs, joins them in the stack's order, and splits them back", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 404, 120, null, "open");
    await huds.request("/jump-overlay.html", 404, 200, null, "open");
    await huds.request("/distance-overlay.html", 404, 150, null, "open");
    // The launcher's order: jump first, then the discovery scan.
    huds.setLayout({ freeOn: true, order: ["/jump-overlay.html", "/fss-scan-overlay.html", "/distance-overlay.html"] });
    huds.setMoveMode(true);
    await settle();
    huds.relayout();
    // Top to bottom on the screen: jump, the discovery scan, the tracker.
    const [top, mid, bottom] = live().filter((w) => w.visible).sort((x, y) => x.bounds.y - y.bounds.y);
    expect(top!.url).toContain("/jump-overlay.html");
    expect(offersOf(top!)).toMatchObject({ below: true, group: false });
    expect(offersOf(bottom!)).toMatchObject({ below: false });
    // Chain the top two: one panel, jump before the discovery scan, where the top one was.
    const at = { ...top!.bounds };
    const r = await huds.chainFromPage(top, "below");
    expect(r.ok).toBe(true);
    expect(r.path).toBe("/hud-overlay.html?s=jump,fss&g=1");
    expect(huds.paths()).toContain("/hud-overlay.html?s=jump,fss&g=1");
    expect(huds.paths()).not.toContain("/jump-overlay.html");
    expect(huds.paths()).toContain("/distance-overlay.html");
    const group = live().find((w) => w.url?.includes("g=1"));
    expect(group!.bounds).toMatchObject({ x: at.x, y: at.y });
    await settle();
    huds.relayout();
    expect(offersOf(group!)).toMatchObject({ group: true });
    // Apart again: separate windows, the first where the group was.
    expect((await huds.unchainFromPage(group)).ok).toBe(true);
    expect(huds.paths()).toEqual(expect.arrayContaining(["/jump-overlay.html", "/fss-scan-overlay.html", "/distance-overlay.html"]));
    expect(huds.paths().some((p) => p.includes("g="))).toBe(false);
    huds.setMoveMode(false);
    void mid;
  });

  it("joins HUDs the saved order does not name in the HUD's own order", async () => {
    const own = Object.keys(HUD_PATH_BY_SECTION).filter((s) => s === "jump" || s === "fss");
    // Whichever of the two stands on top.
    for (const paths of [own, [...own].reverse()].map((l) => l.map((s) => HUD_PATH_BY_SECTION[s]!))) {
      const huds = make();
      for (const p of paths) await huds.request(p, 404, 200, null, "open");
      huds.setLayout({ freeOn: true, order: [] });
      huds.setMoveMode(true);
      await settle();
      huds.relayout();
      const [top] = live().filter((w) => w.visible).sort((x, y) => x.bounds.y - y.bounds.y);
      expect((await huds.chainFromPage(top, "below")).path).toBe(`/hud-overlay.html?s=${own.join(",")}&g=1`);
      huds.setMoveMode(false);
      huds.destroyAll();
    }
  });

  it("offers nothing outside placing, nor for HUDs far apart", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 404, 120, null, "open");
    await huds.request("/jump-overlay.html", 404, 200, null, "open");
    const [a] = live();
    expect(offersOf(a!)?.below ?? false).toBe(false);
    expect((await huds.chainFromPage(a, "below")).ok).toBe(false);
  });
});

describe("the combine buttons follow a drop (owner, 2026-11-01: sometimes none by a HUD dropped next to another)", () => {
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const lastOffers = (w: { sent: unknown[][] }) =>
    w.sent.filter((m) => m[0] === "edexo:hud-chain-offers").map((m) => m[1] as { below: boolean }).at(-1);

  it("offers combining once a HUD is dropped beside another, and stops once it is dragged away", async () => {
    const huds = make();
    await huds.request("/fss-scan-overlay.html", 404, 120, null, "open");
    await huds.request("/jump-overlay.html", 404, 200, null, "open");
    huds.setLayout({ freeOn: true });
    huds.setMoveMode(true);
    await settle();
    huds.relayout();
    const [top, bottom] = live().filter((w) => w.visible).sort((x, y) => x.bounds.y - y.bounds.y);
    expect(lastOffers(top!)?.below).toBe(true);
    // The lower one far off: no offer once it is dropped.
    cursor = { x: 0, y: 0 };
    huds.dragFromPage(bottom, "start");
    cursor = { x: -600, y: 500 };
    huds.dragFromPage(bottom, "move");
    huds.dragFromPage(bottom, "end");
    expect(lastOffers(top!)?.below).toBe(false);
    // Back under it, 30 px apart: offered again the moment it is dropped.
    const t = top!.bounds;
    const b = bottom!.bounds;
    cursor = { x: 0, y: 0 };
    huds.dragFromPage(bottom, "start");
    cursor = { x: t.x - b.x, y: t.y + t.height + 30 - b.y };
    huds.dragFromPage(bottom, "move");
    huds.dragFromPage(bottom, "end");
    expect(lastOffers(top!)?.below).toBe(true);
    huds.setMoveMode(false);
  });
});

// Review 2026-11-07: the screen marker's window was re-placed only on HUD changes, never when the display changed
// under it (a resolution change, the game moving monitors), so its marks and the readers' crop went stale.
describe("a display change", () => {
  it("re-places the HUD stack and tells the screen marker, once per burst", () => {
    vi.useFakeTimers();
    const handlers: Record<string, () => void> = {};
    let displayChanges = 0;
    const huds = hw.createHudWindows({
      electron: {
        app: { getPath: () => dir },
        BrowserWindow: FakeWindow,
        screen: {
          getPrimaryDisplay: () => ({ workArea: WORK }),
          getDisplayNearestPoint: nearestDisplay,
          getCursorScreenPoint: () => ({ ...cursor }),
          on: (ev: string, fn: () => void) => (handlers[ev] = fn),
        },
      },
      getRuntime: () => runtime,
      preloadPath: "preload.cjs",
      onDisplayChange: () => (displayChanges += 1),
    }) as Huds & { watchDisplays: () => void };
    huds.setLayoutPathResolver(() => layoutFile);
    huds.watchDisplays();
    // Windows sends several events for one resolution change.
    handlers["display-metrics-changed"]!();
    handlers["display-metrics-changed"]!();
    handlers["display-added"]!();
    expect(displayChanges).toBe(0);
    vi.advanceTimersByTime(300);
    expect(displayChanges).toBe(1);
    vi.useRealTimers();
  });
});

describe("a caught error leaves a counted line (review 2026-11-10 E6)", () => {
  it("writes the first time and again at 10, with the count, to hud-events.log", async () => {
    const huds = make();
    await huds.request("/distance-overlay.html", 404, 330, null, "open");
    const [w] = live();
    w!.webContents.send = () => {
      throw new Error("Object has been destroyed");
    };
    for (let i = 0; i < 12; i++) huds.pushPrefs({ scale: 1 });
    const log = readFileSync(path.join(dir, "hud-events.log"), "utf8");
    const lines = log.split("\n").filter((l) => l.includes("caught send prefs"));
    expect(lines.map((l) => l.replace(/^\S+ /, ""))).toEqual([
      "caught send prefs (1×): Object has been destroyed",
      "caught send prefs (10×): Object has been destroyed",
    ]);
  });
});
