// @vitest-environment jsdom
/**
 * "Same as the game" in the app's colour scheme and the HUDs' (GitHub issue 6): the colour of the game's own HUD, kept
 * from one page to the next, asked for only by a page that follows it, and never both ways round with the game's
 * "Same as EDEXO's HUD".
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_HUD_PRESETS } from "../src/shared/gameHudColour";

/** What the server answers for the game's colour; undefined: no answer. */
let hex: string | null | undefined;
let asked: string[];
/** Everything sent to the game's colour (POST /api/game-hud-colour). */
let sent: unknown[];
let status: Record<string, unknown>;
/** The window outlives a test's modules: what they listen to goes with them. */
let leave: AbortController;

beforeEach(() => {
  vi.resetModules();
  leave = new AbortController();
  const listen = window.addEventListener.bind(window) as (type: string, l: EventListener, o?: object) => void;
  vi.spyOn(window, "addEventListener").mockImplementation(((type: string, l: EventListener) => listen(type, l, { signal: leave.signal })) as typeof window.addEventListener);
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  hex = "#3d9cff";
  asked = [];
  sent = [];
  status = { ok: true, hex: null, own: false, old: false, edhm: null, pending: false, live: true, support: "undo" };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/game-colour")) {
      asked.push(url);
      if (hex === undefined) throw new Error("no server");
      return new Response(JSON.stringify({ hex }));
    }
    if (url.endsWith("/api/game-hud-colour")) {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { hex: string | null };
        sent.push(body);
        status = { ...status, hex: body.hex };
      }
      return new Response(JSON.stringify(status));
    }
    return new Response("{}");
  });
});
afterEach(() => {
  leave.abort();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const rootVar = (name: string) => document.documentElement.style.getPropertyValue(name);

describe("the app's colour scheme", () => {
  it("takes the game's colour, follows a change, and opens in the last one heard", async () => {
    vi.useFakeTimers();
    let theme = await import("../src/client/appTheme");
    theme.setAppTheme({ preset: "game" });
    await vi.advanceTimersByTimeAsync(10);
    expect(rootVar("--accent-rgb")).toBe("61, 156, 255");
    hex = "#ffd21f"; // another EDHM theme
    await vi.advanceTimersByTimeAsync(5_000);
    expect(rootVar("--accent-rgb")).toBe("255, 210, 31");
    hex = undefined; // the server gone for a moment
    await vi.advanceTimersByTimeAsync(5_000);
    expect(rootVar("--accent-rgb")).toBe("255, 210, 31");
    // The next start, before any answer.
    vi.resetModules();
    document.documentElement.removeAttribute("style");
    theme = await import("../src/client/appTheme");
    expect(theme.readAppTheme()).toEqual({ preset: "game" });
    theme.applyAppTheme();
    expect(rootVar("--accent-rgb")).toBe("255, 210, 31");
  });

  it("follows a change that a swatch heard of first", async () => {
    vi.useFakeTimers();
    const theme = await import("../src/client/appTheme");
    const { askGameColour } = await import("../src/client/gameColour");
    theme.setAppTheme({ preset: "game" });
    await vi.advanceTimersByTimeAsync(10);
    hex = "#ffd21f";
    await askGameColour(); // the scheme's panel opens
    await vi.advanceTimersByTimeAsync(5_000);
    expect(rootVar("--accent-rgb")).toBe("255, 210, 31");
  });

  it("is EDEXO's orange while the game has its own, and lightens a colour too dark to read", async () => {
    vi.useFakeTimers();
    const theme = await import("../src/client/appTheme");
    hex = null;
    theme.setAppTheme({ preset: "game" });
    await vi.advanceTimersByTimeAsync(10);
    expect(rootVar("--accent-rgb")).toBe("");
    expect(theme.backdropAccentRgb()).toBeNull();
    hex = "#200040";
    await vi.advanceTimersByTimeAsync(5_000);
    expect(theme.themeColours({ preset: "game" })).toMatchObject({ key: "game", lifted: true });
    expect(rootVar("--accent-rgb")).not.toBe("32, 0, 64");
    expect(theme.themeColours({ preset: "game" }, false).rgb).toBe("32, 0, 64");
  });

  it("does not ask with any other scheme, and stops when one is picked", async () => {
    vi.useFakeTimers();
    const theme = await import("../src/client/appTheme");
    theme.setAppTheme({ preset: "blue" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toEqual([]);
    theme.setAppTheme({ preset: "game" });
    theme.applyAppTheme(); // drawn again: still one page asking
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked).toHaveLength(2);
    theme.setAppTheme({ preset: "blue" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toHaveLength(2);
    expect(rootVar("--accent-rgb")).toBe("72, 150, 255");
  });
});

describe("a HUD's colour", () => {
  it("takes the game's colour with a pale tint for the text, follows it, and keeps a text colour of one's own", async () => {
    vi.useFakeTimers();
    const theme = await import("../src/client/hud/theme");
    const drawn = vi.fn();
    theme.onThemeApplied(drawn);
    localStorage.setItem("edexoHudTheme", JSON.stringify({ preset: "game" }));
    theme.applyTheme();
    expect(rootVar("--hud")).toBe("#ff8a1f"); // not heard yet
    expect(rootVar("--hud-text")).toBe("#ffe6cf");
    await vi.advanceTimersByTimeAsync(10);
    expect(rootVar("--hud")).toBe("#3d9cff");
    expect(rootVar("--hud-text")).toBe("#d4e9ff");
    expect(drawn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20_000); // the same colour again: nothing drawn for it
    expect(drawn).toHaveBeenCalledTimes(2);
    localStorage.setItem("edexoHudTheme", JSON.stringify({ preset: "game", text: "#ffffff" }));
    hex = "#ff2a14";
    await vi.advanceTimersByTimeAsync(5_000);
    expect(rootVar("--hud")).toBe("#ff2a14");
    expect(rootVar("--hud-text")).toBe("#ffffff");
    localStorage.setItem("edexoHudTheme", JSON.stringify({ preset: "green" }));
    theme.applyTheme();
    asked = [];
    await vi.advanceTimersByTimeAsync(20_000);
    expect(asked).toEqual([]);
    expect(rootVar("--hud")).toBe("#5fe07a");
  });
});

describe("the launcher", () => {
  const open = async () => {
    const page = new DOMParser().parseFromString(readFileSync(resolve("src/client/launcher.html"), "utf8"), "text/html");
    document.body.replaceChildren(...[...page.body.children].map((c) => document.importNode(c, true)));
    const part = async (name: string) => (await import(`../src/client/launcher/${name}.js`)) as { start(): void; loadHudSettingsIntoModal(): Promise<void> };
    (await part("hudCockpitLook")).start();
    (await part("gameHudColour")).start();
    await (await part("hudSettings")).loadHudSettingsIntoModal();
    await settle();
  };
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const button = (box: string, label: string) => document.querySelector<HTMLButtonElement>(`#${box} button[aria-label="${label}"]`)!;
  const theme = () => JSON.parse(localStorage.getItem("edexoHudTheme") || "{}") as Record<string, unknown>;

  it("offers it for the HUD over the game and for the cockpit HUD, each its own", async () => {
    await open();
    const swatch = () => button("hudSwatches", "Same as the game");
    expect(swatch().style.background).toBe("rgb(61, 156, 255)");
    swatch().click();
    expect(theme().preset).toBe("game");
    expect(swatch().getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector<HTMLInputElement>("#hudThemeText")!.value).toBe("#d4e9ff");
    const preset = document.querySelector<HTMLSelectElement>("#ckLookPreset")!;
    expect(preset.value).toBe("orange"); // its Look was kept at the start, apart from the window HUD's
    preset.value = "game";
    preset.dispatchEvent(new Event("change"));
    expect(preset.value).toBe("game");
    expect(document.querySelector<HTMLInputElement>("#ckLookAccent")!.value).toBe("#3d9cff");
    expect(JSON.parse(localStorage.getItem("edexoCockpitLook")!).theme.preset).toBe("game");
  });

  it("ends the game's \"Same as EDEXO's HUD\" and leaves the game in the colour it has", async () => {
    localStorage.setItem("edexoHudTheme", JSON.stringify({ preset: "cyan" }));
    localStorage.setItem("edexoGameHudColour", JSON.stringify({ mode: "follow", hex: GAME_HUD_PRESETS.red }));
    await open();
    expect(sent).toEqual([{ hex: "#3fe0e0" }]);
    const follow = () => button("gameHudSwatches", "Same as EDEXO's HUD");
    expect(follow().disabled).toBe(false);
    button("hudSwatches", "Same as the game").click();
    await settle();
    expect(JSON.parse(localStorage.getItem("edexoGameHudColour")!)).toEqual({ mode: "custom", hex: "#3fe0e0" });
    expect(sent).toHaveLength(1);
    expect(follow().disabled).toBe(true);
    expect(follow().title).toContain("Same as the game");
    document.querySelector<HTMLButtonElement>('#hudSwatches button[title="green"]')!.click();
    await settle();
    expect(follow().disabled).toBe(false);
    expect(sent).toHaveLength(1); // the game keeps its own colour
  });

  it("settles a circle found at the start (settings taken from a file)", async () => {
    localStorage.setItem("edexoHudTheme", JSON.stringify({ preset: "game" }));
    localStorage.setItem("edexoGameHudColour", JSON.stringify({ mode: "follow", hex: GAME_HUD_PRESETS.red }));
    await open();
    expect(JSON.parse(localStorage.getItem("edexoGameHudColour")!).mode).toBe("off");
    expect(sent).toEqual([]);
  });
});
