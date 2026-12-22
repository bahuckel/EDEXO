/** @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

/** The launcher's Open Compare / Open Colonize buttons, their menus and remembered choices (launcher/openUi.js). */
const posted: { url: string; body: unknown }[] = [];
let saved: Record<string, string | undefined>;

async function launcher() {
  const html = readFileSync("src/client/launcher.html", "utf8");
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, "");
  vi.resetModules();
  // @ts-expect-error the launcher's scripts are plain JS (tsconfig.launcher.json)
  const { start } = (await import("../src/client/launcher/openUi.js")) as { start: () => void };
  start();
  await vi.waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThanOrEqual(2));
  await Promise.resolve();
}
const click = (id: string) => document.getElementById(id)!.click();
const item = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const hidden = (id: string) => document.getElementById(id)!.hidden;

beforeEach(() => {
  posted.length = 0;
  saved = {};
  localStorage.clear();
  vi.stubGlobal("open", vi.fn());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") posted.push({ url: String(url), body: JSON.parse(String(init.body)) });
      const mode = saved[String(url).includes("app=colonize") ? "colonize" : "compare"];
      return { ok: true, statusText: "OK", json: async () => ({ ok: true, mode }) };
    }),
  );
});

it("keeps one choice per app and opens what was chosen", async () => {
  await launcher();
  click("btnColonizeMenu");
  expect([hidden("colonizeMenu"), hidden("mainUiMenu")]).toEqual([false, true]);
  click("btnMainUiMenu");
  expect([hidden("colonizeMenu"), hidden("mainUiMenu")]).toEqual([true, false]);
  item('[data-open-mode="phone"]').click();
  expect(hidden("mainUiMenu")).toBe(true);
  expect(posted.map((p) => p.body)).toEqual([{ mode: "phone" }, { view: "phone" }]);
  expect(localStorage.getItem("edexo.launcher.colonizeOpenMode")).toBeNull();
  // Colonize still opens its window: no Electron here, so a new tab.
  click("btnColonize");
  expect(window.open).toHaveBeenCalledWith("/?screen=colonize", "_blank", "noopener");
});

it("takes the choice saved in user data over this profile's", async () => {
  saved = { compare: "browser", colonize: "phone" };
  await launcher();
  await vi.waitFor(() => expect(item('[data-open-mode="browser"]').getAttribute("aria-current")).toBe("true"));
  await vi.waitFor(() => expect(item('[data-colonize-mode="phone"]').getAttribute("aria-current")).toBe("true"));
  expect(document.getElementById("btnMainUiSub")!.textContent).toBe("In your browser");
});

it("closes a menu on Escape and on a click outside it", async () => {
  await launcher();
  for (const leave of [
    () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
    () => document.body.click(),
  ]) {
    click("btnMainUiMenu");
    expect(hidden("mainUiMenu")).toBe(false);
    leave();
    expect(hidden("mainUiMenu")).toBe(true);
  }
});

it("opens a streamer view and says its address", async () => {
  await launcher();
  click("btnColonizeStreamLink");
  expect(posted.at(-1)?.body).toEqual({ view: "colonize-stream" });
  expect(document.getElementById("launcherActionMsg")!.textContent).toContain("/?screen=colonize&view=stream — in OBS");
});
