// @vitest-environment jsdom
/**
 * The launcher sorted anew (owner, 2026-12-23: "the launcher options are a bit overwhelming"): one Settings button that
 * speaks up when a tile behind it needs a look, folds that start closed and remember themselves, a DLL box that opens by
 * itself only when it needs him, and no control lost from the page while others still look for it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DIR = "src/client/launcher";
const html = () => new DOMParser().parseFromString(readFileSync(resolve("src/client/launcher.html"), "utf8"), "text/html");
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const load = async (name: string) => (await import(`../src/client/launcher/${name}.js`)) as Record<string, (...a: unknown[]) => void>;

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  document.body.replaceChildren(...[...html().body.children].filter((c) => c.tagName !== "SCRIPT").map((c) => document.importNode(c, true)));
});
afterEach(() => vi.unstubAllGlobals());

describe("the page", () => {
  it("has every element its scripts ask for by name, each once", () => {
    const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    const asked = new Set<string>();
    for (const f of readdirSync(DIR).filter((n) => n.endsWith(".js")))
      for (const m of readFileSync(resolve(DIR, f), "utf8").matchAll(/(?:getElementById|\bel|\binput)\(\s*"([A-Za-z][\w-]*)"/g)) asked.add(m[1]!);
    expect(asked.size).toBeGreaterThan(200);
    expect([...asked].filter((id) => !ids.includes(id))).toEqual([]);
  });

  it("has each dialog after the one that opens it: only the last open one is shown (launcher.css)", () => {
    const dialogs = [...document.querySelectorAll(".modal-bg")].map((d) => d.id);
    expect(dialogs[0]).toBe("settingsModal");
    for (const id of ["importModal", "visitedModal"]) expect(dialogs.indexOf(id)).toBeGreaterThan(dialogs.indexOf("exomasteryModal"));
    // The first-run card, and the folder dialog it can open, lie over everything.
    expect(dialogs.slice(-2)).toEqual(["wizardModal", "modal"]);
  });

  it("starts with every fold closed, each with a name of its own to remember itself by", () => {
    const folds = [...document.querySelectorAll<HTMLDetailsElement>("details")];
    expect(folds.length).toBeGreaterThan(15);
    expect(folds.filter((d) => d.open)).toEqual([]);
    const names = [...document.querySelectorAll("details.hud-group")].map((d) => d.getAttribute("data-group"));
    expect(names.filter((n, i) => !n || names.indexOf(n) !== i)).toEqual([]);
  });
});

describe("the Settings button", () => {
  it("says what is behind it, or what in there needs a look, red before yellow", async () => {
    const { noteOnSettings } = await load("settings");
    const sub = el("settingsSub");
    const plain = sub.textContent;
    expect(plain).toContain("Journal folder");
    noteOnSettings!("backups", "Choose a backup folder");
    expect([sub.textContent, sub.className]).toEqual(["Choose a backup folder", "subline backup-sub--yellow"]);
    noteOnSettings!("import", "Something failed", "red");
    expect([sub.textContent, sub.className]).toEqual(["Something failed", "subline backup-sub--red"]);
    noteOnSettings!("import", "");
    expect(sub.textContent).toBe("Choose a backup folder");
    noteOnSettings!("backups", "");
    expect([sub.textContent, sub.className]).toEqual([plain, "subline"]);
  });

  it("opens the dialog, and closes it by its button or a click beside it", async () => {
    (await load("settings")).start!();
    const on = () => el("settingsModal").classList.contains("on");
    el("btnSettings").click();
    expect(on()).toBe(true);
    el("btnBackups").click(); // inside it: stays open under the dialog the tile opens
    expect(on()).toBe(true);
    el("settingsClose").click();
    expect(on()).toBe(false);
    el("btnSettings").click();
    el("settingsModal").click();
    expect(on()).toBe(false);
  });
});

describe("EDEXO's DLL in the game", () => {
  type Auto = { state: string; at: string | null; note: string } | null;
  const folder = (state: string, auto: Auto = null) => ({ dir: "D:\\game", state, way: "alone", note: "", auto });
  const auto = (state: string): Auto => ({ state, at: null, note: "no write access" });
  const shown = async (folders: unknown[], aa: string | null = null) => {
    const answer = { ok: true, textureFix: true, antialiasing: { on: aa !== null, strength: "strong", other: aa }, bundled: { file: "x", bytes: 1, sha256: "a" }, folders };
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => answer }));
    (await load("hudDllInstall")).start!();
    await vi.waitFor(() => expect(el("hudDllSum").textContent).not.toBe(""));
    return { open: el<HTMLDetailsElement>("hudDllBox").open, line: el("hudDllSum").textContent };
  };

  it.each([
    ["installed", [folder("installed")], false, "installed, up to date"],
    ["one of two game folders", [folder("not-installed"), folder("installed")], false, "installed, up to date"],
    ["an update that waits for the game", [folder("outdated", auto("waiting"))], false, "the new one goes in when the game closes"],
    ["a build he keeps", [folder("outdated", auto("kept-extra"))], false, "installed, a developer's build"],
    ["not installed", [folder("not-installed")], true, "not installed"],
    ["no game folder", [], true, "no game folder found"],
    ["an update that failed", [folder("installed"), folder("outdated", auto("failed"))], true, "could not update by itself"],
    ["another mod's file", [folder("installed"), folder("blocked")], true, "install it by hand"],
  ])("stays closed when all is well, opens when it needs him: %s", async (_name, folders, open, line) => {
    expect(await shown(folders)).toEqual({ open, line });
  });

  it("shows the antialiasing's switch, and whose it is when another mod has its own", async () => {
    await shown([folder("installed")]);
    expect(el<HTMLInputElement>("hudDllAa").checked).toBe(false);
    expect(el("hudDllAaNote").hidden).toBe(true);
    await shown([folder("installed")], "ED-UP");
    await vi.waitFor(() => expect(el("hudDllAaNote").hidden).toBe(false));
    expect(el("hudDllAaNote").textContent).toContain("ED-UP");
    expect(el<HTMLInputElement>("hudDllAa").checked).toBe(true);
  });

  it("shows the antialiasing's strength, to be chosen while it is on, and sends the choice", async () => {
    await shown([folder("installed")]);
    const strength = el<HTMLSelectElement>("hudDllAaStrength");
    expect([strength.value, strength.disabled]).toEqual(["strong", true]);
    await shown([folder("installed")], "EDAA");
    await vi.waitFor(() => expect(strength.disabled).toBe(false));
    const sent: unknown[] = [];
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") sent.push([url, JSON.parse(String(init.body))]);
      return answer(url, init);
    });
    strength.value = "light";
    strength.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(sent).toContainEqual(["/api/hud-dll/antialiasing", { strength: "light" }]));
  });

  it("stays closed once he closed it, until something else comes up", async () => {
    await shown([folder("not-installed")]);
    const box = el<HTMLDetailsElement>("hudDllBox");
    box.open = false;
    el("hudDllRefresh").click();
    await new Promise((r) => setTimeout(r, 20));
    expect(box.open).toBe(false);
  });
});
