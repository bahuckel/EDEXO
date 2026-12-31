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
  lanLinks: [
    { url: "http://192.168.1.20:7111/?k=not-a-key", name: "LAN", reach: "lan" },
    { url: "http://10.0.0.5:7111/?k=not-a-key", name: "ZeroTier", reach: "vpn" },
  ],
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

describe("the journals' page", () => {
  it("says so while an update has every log read again, and that they are read otherwise", async () => {
    const shown = async (journalRebuilding?: boolean) => {
      rememberSection("journals");
      await s.show(createElement(MapOptionsModal, { snap: { ...snap, journalFileCount: 412, journalRebuilding } as AppSnapshot, plusMinCr: 1, plusPlusMinCr: 2, onClose: () => {} }));
      return document.querySelector('[data-testid="options-install"]')?.textContent ?? "";
    };
    expect(await shown(true)).toContain("412 logs being read again for this version, figures may still change");
    expect(await shown()).toContain("412 logs read");
  });
});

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

describe("Keep it readable", () => {
  it("is on until switched off", async () => {
    rememberSection("look");
    await options();
    await s.click([...document.querySelectorAll<HTMLElement>(".opt-more__toggle")].find((b) => b.textContent?.startsWith("Your own colour")));
    const box = () => [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Keep it readable"))!.querySelector("input")!;
    expect(box().checked).toBe(true);
    await s.click(box());
    expect(box().checked).toBe(false);
    expect(JSON.parse(localStorage.getItem("edexo.appContrast")!)).toEqual({ readable: false, text: null });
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
  it("follows what to open and over which network, the LAN first, and shows neither key nor address", async () => {
    await s.show(createElement(PhonePanel, { snap }));
    const app = code()!.innerHTML;
    expect(code()!.getAttribute("aria-label")).toBe("QR code: The app over LAN");
    expect(s.text()).toContain("home network");
    await s.click(s.button("Second screen"));
    const second = code()!.innerHTML;
    await s.click(s.button("ZeroTier"));
    expect(s.text()).toContain("signed in to the same ZeroTier network");
    expect(new Set([app, second, code()!.innerHTML]).size).toBe(3);
    expect(document.body.innerHTML).not.toContain("not-a-key");
    // The address is there for whoever has to type it, on hover only.
    expect(s.text()).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    expect(s.button("ZeroTier")!.title).toBe("10.0.0.5:7111");
  });

  it("says how to switch LAN access on when no other device can reach this PC", async () => {
    for (const none of [{ mode: "server", lanLinks: [] }, { mode: "local", lanLinks: snap.lanLinks }]) {
      await s.show(createElement(PhonePanel, { snap: none as never }));
      expect(code()).toBeNull();
      expect(s.text()).toContain("LAN access is off");
    }
  });
});
