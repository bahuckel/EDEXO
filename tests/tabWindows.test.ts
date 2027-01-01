/**
 * Tab view's windows (electron/tabWindows.cjs; owner, 2026-10-06): a tab dragged out opens a window of
 * its own, a tab dropped on another window moves there, opening a screen another window holds brings
 * that window forward, and the detached windows come back with the app window.
 */
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createTabWindows } = require("../electron/tabWindows.cjs") as {
  createTabWindows: (d: unknown) => {
    attachMain(w: unknown): void;
    attachColonize(w: unknown): void;
    attachTrader(w: unknown): void;
    freeze(): void;
    restore(): void;
    sendToMain(cmd: unknown): void;
    sendToFocused(cmd: unknown): void;
    focusedKey(): string;
  };
};

type Handler = (ev: { sender: FakeContents }, arg?: unknown) => unknown;

class FakeContents {
  sent: [string, unknown][] = [];
  url = "";
  send(ch: string, v: unknown) {
    this.sent.push([ch, v]);
  }
  setWindowOpenHandler() {}
}
class FakeWindow {
  static made: FakeWindow[] = [];
  webContents = new FakeContents();
  events = new Map<string, (() => void)[]>();
  destroyed = false;
  focused = false;
  constructor(public opts: Record<string, unknown>) {
    FakeWindow.made.push(this);
  }
  on(ev: string, cb: () => void) {
    this.events.set(ev, [...(this.events.get(ev) ?? []), cb]);
  }
  emit(ev: string) {
    for (const cb of this.events.get(ev) ?? []) cb();
  }
  isDestroyed() {
    return this.destroyed;
  }
  isMinimized() {
    return false;
  }
  restore() {}
  show() {}
  focus() {
    this.focused = true;
  }
  maximize() {}
  loadURL(u: string) {
    this.webContents.url = u;
    return Promise.resolve();
  }
  close() {
    this.emit("close");
    this.destroyed = true;
    this.emit("closed");
  }
}

function setup(states: Record<string, unknown> = {}, openMain = true) {
  FakeWindow.made = [];
  const linked: unknown[] = [];
  const on = new Map<string, Handler>();
  const handle = new Map<string, Handler>();
  let written: Record<string, unknown> = { ...states };
  const tw = createTabWindows({
    BrowserWindow: FakeWindow,
    ipcMain: {
      on: (c: string, h: Handler) => on.set(c, h),
      handle: (c: string, h: Handler) => handle.set(c, h),
    },
    baseUrl: () => "http://127.0.0.1:7111",
    preloadPath: undefined,
    partition: "persist:app-window",
    icon: undefined,
    readWindowStates: () => ({ ...written }),
    readWindowState: () => null,
    writeWindowStates: (all: Record<string, unknown>) => (written = all),
    trackWindowState: () => {},
    enableZoom: () => {},
    attachLinks: (w: unknown) => linked.push(w),
  });
  const main = new FakeWindow({});
  if (openMain) tw.attachMain(main);
  return { tw, main, on, handle, states: () => written, linked };
}

describe("tab windows", () => {
  it("drags a tab out into a new window, which the app window lets go of and remembers", async () => {
    const { main, handle, states } = setup();
    expect(
      await handle.get("edexo:tab-detach")!({ sender: main.webContents }, { kind: "boxels", x: 900, y: 300 }),
    ).toBe(true);
    const win = FakeWindow.made[1]!;
    expect(win.webContents.url).toMatch(/\?tabwin=w[0-9a-z]+&open=boxels$/);
    expect(win.opts).toMatchObject({ x: 780, y: 284 });
    expect(main.webContents.sent).toContainEqual(["edexo:tab-remove", "boxels"]);
    expect(states().tabWindows).toEqual([new URL(win.webContents.url).searchParams.get("tabwin")]);
  });

  it("brings the window holding a tab forward instead of opening it twice", async () => {
    const { main, on, handle } = setup();
    await handle.get("edexo:tab-detach")!({ sender: main.webContents }, { kind: "galaxy", x: 0, y: 0 });
    const win = FakeWindow.made[1]!;
    on.get("edexo:tabs-report")!({ sender: win.webContents }, ["galaxy"]);
    const key = new URL(win.webContents.url).searchParams.get("tabwin")!;
    expect(main.webContents.sent.at(-1)).toEqual(["edexo:tab-registry", { [key]: ["galaxy"] }]);
    expect(await handle.get("edexo:tab-focus")!({ sender: main.webContents }, "galaxy")).toBe(true);
    expect(win.focused).toBe(true);
    expect(win.webContents.sent).toContainEqual(["edexo:tab-activate", "galaxy"]);
    expect(await handle.get("edexo:tab-focus")!({ sender: main.webContents }, "stats")).toBe(false);
  });

  it("a tab dropped on another window's strip leaves the window it came from; an empty window closes", async () => {
    const { main, on, handle, states } = setup();
    await handle.get("edexo:tab-detach")!({ sender: main.webContents }, { kind: "poi", x: 0, y: 0 });
    const win = FakeWindow.made[1]!;
    const key = new URL(win.webContents.url).searchParams.get("tabwin")!;
    // A page that is not one of the tab windows is not listened to (review 2026-11-07 §7).
    on.get("edexo:tab-moved")!({ sender: {} as never }, { kind: "poi", from: key });
    expect(win.webContents.sent).not.toContainEqual(["edexo:tab-remove", "poi"]);
    on.get("edexo:tab-moved")!({ sender: main.webContents }, { kind: "poi", from: key });
    expect(win.webContents.sent).toContainEqual(["edexo:tab-remove", "poi"]);
    on.get("edexo:tab-window-empty")!({ sender: win.webContents });
    expect(win.destroyed).toBe(true);
    expect(states().tabWindows).toEqual([]);
  });

  // Review 2026-12-18: the app windows were saved as torn-off ones, so a start opened an empty window keyed "trader".
  it("remembers torn-off windows only, never Colonize's or Trader's own window", async () => {
    const { tw, main, handle, states } = setup();
    tw.attachColonize(new FakeWindow({}));
    tw.attachTrader(new FakeWindow({}));
    await handle.get("edexo:tab-detach")!({ sender: main.webContents }, { kind: "stats", x: 0, y: 0 });
    const key = new URL(FakeWindow.made.at(-1)!.webContents.url).searchParams.get("tabwin")!;
    expect(states().tabWindows).toEqual([key]);
    // An older build's list with the app keys in it: only the torn-off one comes back.
    const again = setup({ tabWindows: ["trader", "colonize", key] });
    again.tw.restore();
    // made[0] is the app window setup() makes
    expect(FakeWindow.made.slice(1).map((w) => w.webContents.url)).toEqual([`http://127.0.0.1:7111/?tabwin=${key}`]);
  });

  it("moves tabs between Compare's and Colonize's windows; closing Colonize leaves the others (owner, 2026-10-22)", async () => {
    const { tw, main, on, handle } = setup();
    const colonize = new FakeWindow({});
    tw.attachColonize(colonize);
    // Colonize holds the Encyclopedia: opening it from Compare brings Colonize's window forward.
    on.get("edexo:tabs-report")!({ sender: colonize.webContents }, ["encyclopedia"]);
    expect(main.webContents.sent.at(-1)).toEqual(["edexo:tab-registry", { colonize: ["encyclopedia"] }]);
    expect(await handle.get("edexo:tab-focus")!({ sender: main.webContents }, "encyclopedia")).toBe(true);
    expect(colonize.focused).toBe(true);
    // Dropped on Compare's strip: Colonize lets go of it.
    on.get("edexo:tab-moved")!({ sender: main.webContents }, { kind: "encyclopedia", from: "colonize" });
    expect(colonize.webContents.sent).toContainEqual(["edexo:tab-remove", "encyclopedia"]);
    // Dragged out of Colonize into space: a detached window, and Colonize lets go.
    await handle.get("edexo:tab-detach")!({ sender: colonize.webContents }, { kind: "galaxy", x: 10, y: 10 });
    const det = FakeWindow.made.at(-1)!;
    expect(det.webContents.url).toMatch(/\?tabwin=w[0-9a-z]+&open=galaxy$/);
    expect(colonize.webContents.sent).toContainEqual(["edexo:tab-remove", "galaxy"]);
    // Colonize closes: it leaves the registry, and the detached window stays.
    colonize.close();
    expect(main.webContents.sent.at(-1)).toEqual(["edexo:tab-registry", {}]);
    expect(det.destroyed).toBe(false);
  });

  it("closing the app window closes its detached windows but keeps them listed; they come back", async () => {
    const first = setup();
    await first.handle.get("edexo:tab-detach")!(
      { sender: first.main.webContents },
      { kind: "stats", x: 0, y: 0 },
    );
    const key = new URL(FakeWindow.made[1]!.webContents.url).searchParams.get("tabwin")!;
    first.main.close();
    expect(FakeWindow.made[1]!.destroyed).toBe(true);
    expect(first.states().tabWindows).toEqual([key]);
    const again = setup({ tabWindows: [key] });
    again.tw.restore();
    expect(FakeWindow.made[1]!.webContents.url).toBe(`http://127.0.0.1:7111/?tabwin=${key}`);
  });

  const keyOf = (w: FakeWindow) => new URL(w.webContents.url).searchParams.get("tabwin")!;
  const tearOff = async (handle: Map<string, Handler>, from: FakeWindow, kind: string) => {
    await handle.get("edexo:tab-detach")!({ sender: from.webContents }, { kind, x: 0, y: 0 });
    return FakeWindow.made.at(-1)!;
  };

  it("closing the app window leaves Colonize, Trader and what was torn off them open", async () => {
    const { tw, main, handle, states } = setup();
    const colonize = new FakeWindow({});
    const trader = new FakeWindow({});
    tw.attachColonize(colonize);
    tw.attachTrader(trader);
    const own = await tearOff(handle, main, "stats");
    const ownToo = await tearOff(handle, own, "poi");
    const theirs = await tearOff(handle, colonize, "galaxy");
    main.close();
    expect([own, ownToo, colonize, trader, theirs].map((w) => w.destroyed)).toEqual([true, true, false, false, false]);
    // All three come back with the next app window.
    expect([...(states().tabWindows as string[])].sort()).toEqual([own, ownToo, theirs].map(keyOf).sort());
    theirs.close();
    expect([...(states().tabWindows as string[])].sort()).toEqual([own, ownToo].map(keyOf).sort());
    const before = FakeWindow.made.length;
    tw.attachMain(new FakeWindow({}));
    tw.restore();
    expect(FakeWindow.made.slice(before + 1).map(keyOf).sort()).toEqual([own, ownToo].map(keyOf).sort());
  });

  it("goes on remembering torn-off windows after the app window's close was called off", async () => {
    const { main, handle, states } = setup();
    const first = await tearOff(handle, main, "stats");
    main.emit("close"); // the question came up, and the answer was Cancel: no "closed" follows
    first.close();
    expect(states().tabWindows).toEqual([]);
    const second = await tearOff(handle, main, "galaxy");
    expect(states().tabWindows).toEqual([keyOf(second)]);
  });

  it("a tab dragged out of Colonize, with the app window not opened yet, keeps the windows from last time", async () => {
    const { tw, main, handle, states } = setup({ tabWindows: ["wlast1", "trader", "wlast2"] }, false);
    const colonize = new FakeWindow({});
    tw.attachColonize(colonize);
    const torn = await tearOff(handle, colonize, "galaxy");
    expect(states().tabWindows).toEqual(["wlast1", "wlast2", keyOf(torn)]);
    tw.attachMain(main);
    tw.restore();
    expect(FakeWindow.made.slice(-2).map(keyOf)).toEqual(["wlast1", "wlast2"]);
  });

  it("quitting keeps the list, whichever window closes first", async () => {
    const { tw, main, handle, states } = setup();
    const own = await tearOff(handle, main, "stats");
    tw.freeze();
    own.close();
    main.close();
    expect(states().tabWindows).toEqual([keyOf(own)]);
  });

  // Review 2026-11-10 D4 / D6: a detached window gets the app window's links and navigation guard; the tab channels
  // answer the tab windows only.
  it("gives a detached window the app window's links, and ignores a page that is not a tab window", async () => {
    const { main, on, handle, linked } = setup();
    await handle.get("edexo:tab-detach")!({ sender: main.webContents }, { kind: "galaxy", x: 0, y: 0 });
    const win = FakeWindow.made[1]!;
    expect(linked).toEqual([win]);
    on.get("edexo:tabs-report")!({ sender: win.webContents }, ["galaxy"]);
    const stranger = { sender: new FakeContents() };
    expect(await handle.get("edexo:tab-focus")!(stranger, "galaxy")).toBe(false);
    expect(win.focused).toBe(false);
    expect(await handle.get("edexo:tab-show-main")!(stranger, "main")).toBe(false);
    expect(main.webContents.sent.some(([c]) => c === "edexo:tab-show")).toBe(false);
    on.get("edexo:tab-dragging")!(stranger, true);
    expect(win.webContents.sent.some(([c]) => c === "edexo:tab-dragging")).toBe(false);
    expect(await handle.get("edexo:tab-show-main")!({ sender: win.webContents }, "main")).toBe(true);
  });

  // Key binds reach the app window's page over IPC, not through the server's socket (owner, 2026-10-07).
  it("hands a key bind's command to the app window only", async () => {
    const { tw, main, handle } = setup();
    await handle.get("edexo:tab-detach")!({ sender: main.webContents }, { kind: "boxels", x: 900, y: 300 });
    const other = FakeWindow.made.at(-1)!;
    tw.sendToMain({ cmd: "screenTab", dir: 1 });
    expect(main.webContents.sent).toContainEqual(["edexo:ui-command", { cmd: "screenTab", dir: 1 }]);
    expect(other.webContents.sent.some(([c]) => c === "edexo:ui-command")).toBe(false);
  });

  // The screen-tab keys (owner, 2026-10-07/08): to a window with tabs to step through, the one clicked
  // last when several have; a window with a single tab is skipped.
  it("hands the screen-tab keys to the window with tabs to step, the one clicked last of those", async () => {
    const { tw, main, on, handle } = setup();
    const report = (w: FakeWindow, tabs: string[]) =>
      on.get("edexo:tabs-report")!({ sender: w.webContents }, tabs);
    const cmd = { cmd: "screenTab", dir: -1 };
    const got = (w: FakeWindow) => w.webContents.sent.filter(([c]) => c === "edexo:ui-command").length;
    // Window 1: Main + Galaxy map; window 2: Boxels alone. Clicking Boxels last still steps window 1.
    report(main, ["galaxy"]);
    await handle.get("edexo:tab-detach")!({ sender: main.webContents }, { kind: "boxels", x: 900, y: 300 });
    const other = FakeWindow.made.at(-1)!;
    report(other, ["boxels"]);
    other.emit("focus");
    expect(tw.focusedKey()).toBe("main");
    tw.sendToFocused(cmd);
    expect([got(main), got(other)]).toEqual([1, 0]);
    // Main alone; Galaxy map + Boxels in window 2: window 2, even with Main clicked last.
    report(main, []);
    report(other, ["galaxy", "boxels"]);
    main.emit("focus");
    tw.sendToFocused(cmd);
    expect([got(main), got(other)]).toEqual([1, 1]);
    // Both with tabs to step: the one clicked last.
    report(main, ["statistics"]);
    tw.sendToFocused(cmd);
    expect([got(main), got(other)]).toEqual([2, 1]);
    other.emit("focus");
    tw.sendToFocused(cmd);
    expect([got(main), got(other)]).toEqual([2, 2]);
    // When that window closes the keys go home.
    other.close();
    expect(tw.focusedKey()).toBe("main");
  });
});
