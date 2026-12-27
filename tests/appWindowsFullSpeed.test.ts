/**
 * Compare, Colonize and Trader are read beside the game (electron/appWindows.cjs): none of their windows is slowed down
 * while the game is in front (owner 2026-10-07 for Compare, 2026-12-22 for the other two).
 */
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { createAppWindows } = require("../electron/appWindows.cjs") as {
  createAppWindows: (deps: Record<string, unknown>) => Record<string, (icon: unknown) => { opened: boolean }>;
};

type WindowOptions = { title: string; webPreferences: { backgroundThrottling?: boolean } };

/** Answers every call and every field, so that a window can be opened without Electron. */
const anything = (): unknown =>
  new Proxy(function () {}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => "" : anything()), apply: () => anything() });

/** What the page of the window opened last was told, and the window itself to say what happens to it. */
let told: unknown[][] = [];
let happens: (event: string, minimised: boolean) => void = () => {};

function openWith(opener: string): WindowOptions {
  const made: WindowOptions[] = [];
  told = [];
  class BrowserWindow {
    minimised = false;
    handlers = new Map<string, (() => void)[]>();
    webContents = new Proxy({}, { get: (_t, key) => (key === "send" ? (...a: unknown[]) => void told.push(a) : anything()) });
    constructor(options: WindowOptions) {
      made.push(options);
      happens = (event, minimised) => {
        this.minimised = minimised;
        for (const h of this.handlers.get(event) ?? []) h();
      };
    }
    on(event: string, handler: () => void) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
    }
    isDestroyed() {
      return false;
    }
    isMinimized() {
      return this.minimised;
    }
    loadURL() {
      return Promise.resolve();
    }
  }
  const windows = createAppWindows({
    electron: {
      BrowserWindow,
      screen: { getPrimaryDisplay: () => ({ workArea: { width: 1920, height: 1080 } }) },
      shell: {},
    },
    getRuntime: () => ({ getLocalBaseUrl: () => "http://127.0.0.1:1" }),
    getMainWindow: () => null,
    getDiag: () => null,
    tabWindows: { attachMain() {}, attachColonize() {}, attachTrader() {}, restore() {} },
    windowState: {
      readWindowStates: () => ({}),
      readWindowState: () => null,
      trackWindowState() {},
      windowStatePath: () => "",
    },
    ownBase: () => "http://127.0.0.1:1",
  });
  expect(windows[opener]!(null).opened).toBe(true);
  expect(made).toHaveLength(1);
  return made[0]!;
}

describe("page windows beside the game", () => {
  it.each([
    ["openAppUiWindow", "EDEXO Compare"],
    ["openColonizeWindow", "EDEXO Colonize"],
    ["openTraderWindow", "EDEXO Trader"],
  ])("%s keeps its full speed behind another window", (opener, title) => {
    const options = openWith(opener);
    expect(options.title).toBe(title);
    expect(options.webPreferences.backgroundThrottling).toBe(false);
  });

  it("tells its page when it is minimised and when it is back, maximised or not", () => {
    openWith("openAppUiWindow");
    const said = (event: string, minimised: boolean) => {
      told = [];
      happens(event, minimised);
      return told.filter(([channel]) => channel === "edexo:window-minimised").map(([, on]) => on);
    };
    expect(said("minimize", true)).toEqual([true]);
    expect(said("restore", false)).toEqual([false]);
    expect(said("minimize", true)).toEqual([true]);
    expect(said("maximize", false)).toEqual([false]);
  });
});
