/**
 * @vitest-environment jsdom
 *
 * The browser toolbar's ⋯ menu closes on Escape, like any menu (owner, 2026-10-18: it closed only when the mouse
 * left it), and its "Save password?" window. src/client/BrowserScreen.tsx with a fake main-process bridge.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { BrowserScreen, type BrowserBridge, type BrowserState } from "../src/client/BrowserScreen";

/** The address another screen asked for, and what the main process answers to it. */
const asks = vi.hoisted(() => ({ url: null as string | null, openInara: vi.fn(async (_url: string): Promise<object> => ({ id: 2 })) }));
vi.mock("../src/client/tabs/browserOpen", async (real) => ({
  ...(await real<object>()),
  takePendingBrowserUrl: () => {
    const u = asks.url;
    asks.url = null;
    return u;
  },
}));

let host: HTMLDivElement;
let root: Root;
/** The main process says the state changed. */
let push: (state: BrowserState) => void;
const passwordAnswer = vi.fn();
const downloadAnswer = vi.fn();

const state: BrowserState = {
  tabs: [
    {
      id: 1,
      title: "Example Domain",
      url: "https://example.com/",
      loading: false,
      canBack: false,
      canForward: false,
      blocked: 0,
      domain: "example.com",
      blocking: true,
      remembered: false,
      secure: true,
      startPage: false,
      error: null,
      passwordPrompt: null,
      logins: [],
      loginsLocked: 0,
    },
  ],
  active: 1,
  blocker: { ready: true, haveLists: true, busy: null, progress: null, error: null, fetchedAt: null, bytes: 0, lists: [] },
  downloads: [],
  links: [],
  engines: [{ key: "ddg", label: "DuckDuckGo" }],
  engine: "ddg",
  customSearch: null,
  keepCache: false,
  rememberPasswords: false,
  passwords: { available: true, reason: null, saved: [], savedCount: 0, master: { set: false, unlocked: false }, never: [] },
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  const api = new Proxy({} as BrowserBridge, {
    get: (_t, k) =>
      k === "on"
        ? (cb: (m: { type: "state"; state: BrowserState }) => void) => ((push = (s) => cb({ type: "state", state: s })), () => {})
        : k === "passwordAnswer"
          ? async (...a: unknown[]) => (passwordAnswer(...a), { state })
          : k === "downloadResume" || k === "downloadCancel" ? async (id: number) => downloadAnswer(k, id)
          : k === "openInara" ? asks.openInara : k === "snapshot" ? async () => ({ dataUrl: null }) : vi.fn(async () => state),
  });
  (window as unknown as { edexoElectron: unknown }).edexoElectron = { browser: api };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (window as unknown as { edexoElectron?: unknown }).edexoElectron;
});

describe("a download that stopped on the way", () => {
  const download = { id: 7, name: "map.zip", state: "interrupted", received: 30, total: 120, canResume: true };
  const note = () => host.querySelector<HTMLElement>(".ebr-note");
  const press = (text: string) => act(async () => [...note()!.querySelectorAll("button")].find((b) => b.textContent === text)!.click());
  beforeEach(async () => {
    downloadAnswer.mockClear();
    await act(async () => root.render(<BrowserScreen />));
  });

  it("is said above the page, with a way on and a way out", async () => {
    await act(async () => push({ ...state, downloads: [{ ...download, state: "progressing" }] }));
    expect(note()).toBeNull();
    await act(async () => push({ ...state, downloads: [{ ...download, id: 8, state: "completed" }, download] }));
    expect(note()!.textContent).toContain("Downloading map.zip stopped at 25 %.");
    await press("Go on");
    await press("Cancel");
    expect(downloadAnswer.mock.calls).toEqual([["downloadResume", 7], ["downloadCancel", 7]]);
  });

  it("offers no way on when there is none", async () => {
    await act(async () => push({ ...state, downloads: [{ ...download, canResume: false }] }));
    expect(note()!.textContent).toContain("It cannot go on");
    expect([...note()!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["OK"]);
    await press("OK");
    expect(downloadAnswer.mock.calls).toEqual([["downloadCancel", 7]]);
  });
});

describe("browser toolbar menus", () => {
  it("Escape closes the ⋯ menu", async () => {
    await act(async () => root.render(<BrowserScreen />));
    const more = host.querySelector<HTMLButtonElement>('button[aria-label="More"]')!;
    act(() => more.click());
    expect(host.querySelector(".ebr-menu")).not.toBeNull();
    expect(more.getAttribute("aria-expanded")).toBe("true");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host.querySelector(".ebr-menu")).toBeNull();
    expect(more.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("a page another screen asked for", () => {
  const url = "https://inara.cz/elite/station/?search=Live%20Port%20%5BSys%5D";

  it("is handed to the browser once; when it opens there is nothing to say", async () => {
    asks.openInara.mockClear();
    asks.url = url;
    await act(async () => root.render(<BrowserScreen />));
    expect(asks.openInara).toHaveBeenCalledExactlyOnceWith(url);
    expect(host.textContent).not.toContain("pages are open");
  });

  it("that the browser refuses is said on the screen", async () => {
    asks.openInara.mockResolvedValueOnce({ error: "30 pages are open: close one, then try the link again." });
    asks.url = url;
    await act(async () => root.render(<BrowserScreen />));
    expect(host.textContent).toContain("30 pages are open: close one, then try the link again.");
  });
});

describe('"Save password?"', () => {
  const asked = (loading: boolean, over: object = {}): BrowserState => ({
    ...state,
    tabs: [{ ...state.tabs[0]!, loading, passwordPrompt: { origin: "https://example.com", username: "cmdr", update: false, ...over } }],
  });
  const drop = () => host.querySelector<HTMLElement>('.ebr-menu[role="dialog"]');
  const chip = () => host.querySelector<HTMLButtonElement>(".ebr-chip--ask");
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const say = (s: BrowserState) => act(async () => push(s));

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    passwordAnswer.mockClear();
    await act(async () => root.render(<BrowserScreen />));
  });
  afterEach(() => vi.useRealTimers());

  it("drops from its button once the page after the login has settled, and saves", async () => {
    expect(chip()).toBeNull();
    await say(asked(false));
    expect(chip()!.textContent).toContain("Save password?");
    await wait(300);
    await say(asked(true)); // the login leads to another page
    await wait(3_000);
    expect(drop()).toBeNull();
    await say(asked(false));
    await wait(1_000);
    expect(drop()!.textContent).toMatch(/example\.com.*cmdr/);
    const save = [...drop()!.querySelectorAll("button")].find((b) => b.textContent === "Save")!;
    await act(async () => save.click());
    expect(passwordAnswer).toHaveBeenCalledWith(1, "save");
    expect(chip()).toBeNull();
  });

  it("a click on the page or Escape folds it into its button, where it stays until asked for", async () => {
    await say(asked(false));
    await wait(1_000);
    await act(async () => void host.querySelector(".ebr-box")!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(drop()).toBeNull();
    await say(asked(true));
    await say(asked(false));
    await wait(10_000);
    expect(drop()).toBeNull();
    await act(async () => chip()!.click());
    expect(drop()).not.toBeNull();
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(drop()).toBeNull();
    expect(passwordAnswer).not.toHaveBeenCalled();
    // Another login is another question.
    await say(asked(false, { username: "alt", update: true }));
    await wait(1_000);
    expect(drop()!.textContent).toMatch(/Update password\?.*alt/);
  });

  it("does not wait forever for a page that never stops loading, and leads to the saved passwords", async () => {
    await say(asked(true));
    await wait(6_000);
    await act(async () => drop()!.querySelector<HTMLButtonElement>(".ebr-save__manage")!.click());
    expect(host.querySelector(".ebr-privacy")).not.toBeNull();
    expect(drop()).toBeNull();
  });
});
