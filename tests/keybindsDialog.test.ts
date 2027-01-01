// @vitest-environment jsdom
/** The launcher's Key binds dialog: while the keys for one action are awaited every other key is off, and never longer. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("recording a key", () => {
  let paused: boolean;
  let saved: unknown[];
  const answer = () => ({
    groups: ["Overlay"],
    actions: { hud: { label: "Show the HUD", default: "Alt+H", gameOnly: true, group: "Overlay" } },
    binds: { hud: "Alt+H" },
    status: { hud: "standby" },
  });
  const key = () => document.querySelector<HTMLButtonElement>(".kb-key")!;
  const press = (code: string) => window.dispatchEvent(new KeyboardEvent("keydown", { code, key: code, cancelable: true }));

  beforeEach(async () => {
    vi.resetModules();
    localStorage.clear();
    const page = new DOMParser().parseFromString(readFileSync(resolve("src/client/launcher.html"), "utf8"), "text/html");
    document.body.replaceChildren(...[...page.body.children].filter((c) => c.tagName !== "SCRIPT").map((c) => document.importNode(c, true)));
    paused = false;
    saved = [];
    vi.stubGlobal("fetch", async () => new Response("{}"));
    vi.stubGlobal("edexoElectron", {
      getKeybinds: async () => answer(),
      setKeybinds: async (next: unknown) => (saved.push(next), (paused = false), answer()),
      pauseKeybinds: async (o: { on: boolean }) => ((paused = o.on), answer()),
    });
    const name = "keybinds";
    ((await import(`../src/client/launcher/${name}.js`)) as { start: () => void }).start();
    document.getElementById("btnKeybinds")!.click();
    await settle();
    key().click();
    await settle();
    expect(paused).toBe(true);
    expect(key().textContent).toContain("Press the keys");
  });
  afterEach(() => {
    window.dispatchEvent(new Event("blur"));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ["the commander goes to another window", () => window.dispatchEvent(new Event("blur"))],
    [
      "the launcher goes to the tray",
      () => {
        vi.spyOn(document, "hidden", "get").mockReturnValue(true);
        document.dispatchEvent(new Event("visibilitychange"));
      },
    ],
    ["the dialog is closed", () => document.getElementById("kbClose")!.click()],
  ])("ends when %s, and the keys work again", async (_when, leave) => {
    leave();
    await settle();
    expect(paused).toBe(false);
    expect(key().textContent).toBe("Alt + H");
    press("KeyK");
    await settle();
    expect(saved).toEqual([]);
  });

  it("takes the key pressed while it waits", async () => {
    press("KeyK");
    await settle();
    expect(saved).toEqual([{ hud: "K" }]);
    expect(paused).toBe(false);
  });
});
