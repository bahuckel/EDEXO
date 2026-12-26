// @vitest-environment jsdom
/** Options: its pages for each app, the page it opens on, the way in from elsewhere, and the phone's code. */
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MapOptionsModal } from "../src/client/OptionsModal";
import { OptionsLink } from "../src/client/options/OptionsLink";
import { PhonePanel } from "../src/client/options/PhonePanel";
import { lastSection, OPTIONS_SECTIONS, openOptions, optionsSections, rememberSection, useOpenOptions } from "../src/client/options/sections";
import { DEFAULT_NOTIFY_PREFS } from "../src/shared/notices";
import type { AppSnapshot } from "../src/shared/types";
import { answerWith, screen, type Screen } from "./helpers/screen";

let s: Screen;
beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollTo ??= () => {};
  answerWith((url) => (url === "/api/settings/notify" ? { prefs: DEFAULT_NOTIFY_PREFS, jumpLy: null, poiDataReady: false, carrierDataReady: false } : { files: [] }));
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

const off = { enabled: false, sent: 0, failed: 0 };
const snap = {
  mode: "server",
  lanUrls: ["http://192.168.1.20:7111/?k=not-a-key", "http://10.0.0.5:7111/?k=not-a-key"],
  journalFilesAvailable: [],
  photoStamp: { system: false, coordinates: false, date: false },
  edexoApiUpload: { ...off, down: false, pending: 0 },
  eddnUpload: off,
  canonnUpload: off,
  edsmAutoFetch: { enabled: false, commanderName: null, hasKey: false, keyHint: null },
  edsmUpload: { enabled: false, live: false, progress: null, ledger: { eventsAccepted: 0, lastRunAt: null, lastError: null } },
} as unknown as AppSnapshot;
const options = (app?: "colonize" | "trader") =>
  s.show(createElement(MapOptionsModal, { snap, plusMinCr: 1, plusPlusMinCr: 2, onClose: () => {}, app }));
const tabs = () => [...document.querySelectorAll<HTMLElement>("[data-options-tab]")];
const tab = (key: string) => tabs().find((t) => t.dataset.optionsTab === key);

describe("the pages", () => {
  it("are all there in Compare; Colonize and Trader leave out exobiology and the developer tools", () => {
    expect(optionsSections("compare")).toEqual(OPTIONS_SECTIONS);
    for (const app of ["colonize", "trader"] as const)
      expect(optionsSections(app).map((x) => x.key)).toEqual(["look", "notices", "online", "phone", "journals"]);
  });

  it("each open with something on them", async () => {
    await options();
    for (const { key, label } of OPTIONS_SECTIONS) {
      await s.click(tab(key));
      expect(tab(key)!.getAttribute("aria-selected")).toBe("true");
      const page = document.getElementById("opt-page")!;
      expect([key, page.getAttribute("aria-labelledby")]).toEqual([key, `opt-tab-${key}`]);
      expect(page.querySelectorAll(".opt-group h4").length, label).toBeGreaterThan(0);
    }
    expect(tabs().filter((t) => t.tabIndex === 0)).toHaveLength(1);
  });

  it("say so when the notices' settings cannot be read, rather than stay blank", async () => {
    answerWith(() => 500);
    await options();
    await s.click(tab("notices"));
    expect(document.getElementById("opt-page")!.textContent).toContain("Could not read these settings");
  });

  it("open where they were left, and on Look when that page is not in this app", async () => {
    await options();
    await s.click(tab("developer"));
    expect(lastSection("compare")).toBe("developer");
    expect(lastSection("colonize")).toBe("look");
    localStorage.setItem("edexo.options.section", "gone");
    expect(lastSection("compare")).toBe("look");
  });
});

describe("the way in from elsewhere", () => {
  it("a named place opens Options on its page", async () => {
    let opened = 0;
    const Host = () => {
      useOpenOptions(() => opened++);
      return createElement(OptionsLink, { to: "notices" });
    };
    rememberSection("look");
    await s.show(createElement(Host));
    await s.click(s.button("Options → Notices"));
    expect([opened, lastSection("compare")]).toEqual([1, "notices"]);
    openOptions("online");
    expect([opened, lastSection("compare")]).toEqual([2, "online"]);
  });
});

describe("the phone's code", () => {
  const code = () => document.querySelector('[data-testid="phone-qr"]');
  it("follows what to open and on which address, and names neither key nor link in words", async () => {
    await s.show(createElement(PhonePanel, { snap }));
    const app = code()!.innerHTML;
    expect(code()!.getAttribute("aria-label")).toBe("QR code: The app at 192.168.1.20:7111");
    await s.click(s.button("Second screen"));
    const second = code()!.innerHTML;
    await s.click(s.button("10.0.0.5:7111"));
    expect(new Set([app, second, code()!.innerHTML]).size).toBe(3);
    expect(document.body.innerHTML).not.toContain("not-a-key");
  });

  it("says how to switch LAN access on when no other device can reach this PC", async () => {
    for (const none of [{ mode: "server", lanUrls: [] }, { mode: "local", lanUrls: snap.lanUrls }]) {
      await s.show(createElement(PhonePanel, { snap: none as never }));
      expect(code()).toBeNull();
      expect(s.text()).toContain("LAN access is off");
    }
  });
});
