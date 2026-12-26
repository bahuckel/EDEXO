// @vitest-environment jsdom
/** Ticking cards of the HUD over the game faster than their windows open (src/client/launcher/hudOverlays.js). */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let open: string[];
let pickOverlay: (section: string, on: boolean) => Promise<void>;
const later = () => new Promise((r) => setTimeout(r, 5));

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  vi.stubGlobal("fetch", async () => new Response("{}"));
  const page = new DOMParser().parseFromString(readFileSync(resolve("src/client/launcher.html"), "utf8"), "text/html");
  document.body.replaceChildren(...[...page.body.children].map((c) => document.importNode(c, true)));
  open = [];
  Object.assign(window, {
    edexoElectron: {
      getHudOverlayState: async () => ({ paths: [...open] }),
      setHudOverlay: async () => ({ ok: true }),
      toggleHudOverlay: async ({ pathname }: { pathname: string }) => {
        await later();
        open = open.includes(pathname) ? open.filter((p) => p !== pathname) : [...open, pathname];
        return { ok: true };
      },
      closeHudOverlay: async ({ pathname }: { pathname: string }) => {
        await later();
        open = open.filter((p) => p !== pathname);
      },
    },
  });
  // @ts-expect-error a launcher script, plain JavaScript without a declaration file
  ({ pickOverlay } = (await import("../src/client/launcher/hudOverlays.js")) as { pickOverlay: typeof pickOverlay });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "edexoElectron");
});

it("a card ticked and unticked while another one still opens stays off", async () => {
  await Promise.all([pickOverlay("fss", true), pickOverlay("distance", true), pickOverlay("distance", false)]);
  expect(open).toEqual(["/fss-scan-overlay.html"]);
});

it("unticked and ticked again it stays on, and a later tick still counts", async () => {
  open = ["/distance-overlay.html"];
  await Promise.all([pickOverlay("fss", true), pickOverlay("distance", false), pickOverlay("distance", true)]);
  expect([...open].sort()).toEqual(["/distance-overlay.html", "/fss-scan-overlay.html"]);
  await pickOverlay("distance", false);
  expect(open).toEqual(["/fss-scan-overlay.html"]);
});
