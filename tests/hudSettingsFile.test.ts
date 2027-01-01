// @vitest-environment jsdom
/**
 * The HUDs' settings to a file and back (src/client/launcher/hudSettingsFile.js), on the launcher's own page. The app
 * behind it is a stand-in that keeps the HUD windows and their layout; the cockpit HUD's settings go through
 * electron/hudCockpit.cjs's own check, as in the app.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Cockpit = { enabled: boolean; giants: boolean; hideFocus: boolean; slotMode: boolean; slots: Record<string, unknown>[] };
const { cleanCockpitSettings } = createRequire(import.meta.url)("../electron/hudCockpit.cjs") as {
  cleanCockpitSettings: (patch: Record<string, unknown>, base?: unknown) => Cockpit;
};
interface FileModule {
  start(): void;
  settingsNow(): Promise<Record<string, unknown>>;
  fileText(s: unknown): string;
  readFileText(text: string): { electron?: Record<string, unknown>; d3d11?: { look: unknown; hud: Record<string, unknown> } };
}

let app: { open: string[]; layout: Record<string, unknown>; cockpit: Cockpit; look: unknown; saved: { defaultName: string; text: string }[] };
let file: FileModule;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const shown = (id: string) => !el(id).hidden;

async function openLauncher() {
  vi.resetModules();
  const page = new DOMParser().parseFromString(readFileSync(resolve("src/client/launcher.html"), "utf8"), "text/html");
  document.body.replaceChildren(...[...page.body.children].map((c) => document.importNode(c, true)));
  const part = async (name: string) => (await import(`../src/client/launcher/${name}.js`)) as FileModule;
  for (const name of ["hudOverlays", "hudSettings", "hudCockpitTab", "hudCockpitLook"]) (await part(name)).start();
  file = await part("hudSettingsFile");
  file.start();
  await settle();
}
const settle = () => new Promise((r) => setTimeout(r, 200)); // the Look goes out 150 ms after its last change

/** A file picked in the Import dialog. */
async function pickFile(text: string, name = "a.json") {
  const input = el<HTMLInputElement>("hudFileInput");
  Object.defineProperty(input, "files", { configurable: true, value: [new File([text], name)] });
  input.dispatchEvent(new Event("change"));
  await settle();
}
const click = async (id: string) => {
  el(id).click();
  await settle();
};
const slot = (over: Record<string, unknown>) => ({ ...cleanCockpitSettings({}).slots[0], ...over });

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", async () => new Response("{}"));
  app = {
    open: ["/jump-overlay.html", "/hud-overlay.html?s=fss,distance&g=1"],
    layout: { corner: "bl", order: ["/jump-overlay.html", "/fss-scan-overlay.html"], freeOn: true, free: { x: 5, y: 6, bottom: false }, freeEach: { "/jump-overlay.html": { x: 1, y: 2, bottom: true } }, hidden: false, count: 2, hideUnfocused: false },
    cockpit: cleanCockpitSettings({ enabled: true, slotMode: true, giants: true, hideFocus: false, slots: [slot({ x: 0.3, behind: true }), slot({ sections: ["jump"], shadow: 0.13 }), slot({ sections: ["distance"], surface: "screen", x: 1, y: 0.07, width: 0.19 })] }),
    look: null,
    saved: [],
  };
  Object.assign(window, {
    edexoElectron: {
      getHudOverlayState: async () => ({ paths: [...app.open] }),
      setHudOverlay: async ({ pathname }: { pathname: string }) => {
        const key = (p: string) => p.replace(/s=[^&]*&?/, "");
        app.open = [...app.open.filter((p) => key(p) !== key(pathname)), pathname];
        return { opened: true };
      },
      closeHudOverlay: async ({ pathname }: { pathname: string }) => {
        app.open = app.open.filter((p) => p !== pathname);
        return { closed: true };
      },
      getHudLayout: async () => ({ ...app.layout }),
      setHudLayout: async (l: Record<string, unknown>) => ({ ...(app.layout = { ...app.layout, ...l }) }),
      setAimOverlay: async ({ on }: { on: boolean }) => ({ on }),
      getCockpitHud: async () => ({ ...app.cockpit, file: "C:\\Users\\somebody\\edexo_hud.ini", fileFound: true }),
      setCockpitHud: async (patch: Record<string, unknown>) => {
        if (patch.look) app.look = patch.look;
        app.cockpit = cleanCockpitSettings(patch, app.cockpit);
        return { ok: true, settings: app.cockpit };
      },
      saveTextFile: async (f: { defaultName: string; text: string }) => {
        app.saved.push(f);
        return { saved: true, path: "D:\\" + f.defaultName };
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  Reflect.deleteProperty(window, "edexoElectron");
});

describe("the HUD settings file", () => {
  it("brings both HUDs back as they were, after everything was changed", async () => {
    localStorage.setItem("edexoHudTheme", JSON.stringify({ preset: "custom", accent: "#112233", text: "#445566" }));
    localStorage.setItem("edexoHudType", "elite");
    localStorage.setItem("edexoHudShadow", "0.35");
    localStorage.setItem("edexoHudRegion", "0");
    localStorage.setItem("edexoHudSchemes", JSON.stringify([{ name: "Mine", accent: "#112233", text: "#445566" }]));
    localStorage.setItem("edexoCockpitLook", JSON.stringify({ theme: { preset: "blue" }, opacity: 0, compact: true, hudType: "title", credit: "top", detail: 1.5 }));
    await openLauncher();
    await click("hudFileExport");
    const text = app.saved[0]!.text;
    expect(el("hudFileMsg").textContent).toBe("Saved: D:\\EDEXO-HUD-settings.json");
    const was = structuredClone({ ...app, saved: 0 });
    const kept = await file.settingsNow();

    localStorage.clear();
    app.open = ["/ship-overlay.html"];
    app.layout = { corner: "tr", order: [], freeOn: false, free: null, freeEach: {}, hidden: false, count: 1, hideUnfocused: true };
    app.cockpit = cleanCockpitSettings({});
    app.look = null;
    await openLauncher();
    expect(await file.settingsNow()).not.toEqual(kept);
    await pickFile(text);
    expect(el("hudFileElectronOut").textContent).toMatch(/^3 on: .*Next jump/);
    expect(el("hudFileD3dOut").textContent).toBe("3 slots");
    await click("hudFileUse");

    expect(await file.settingsNow()).toEqual(kept);
    expect([...app.open].sort()).toEqual([...was.open].sort());
    expect(app.layout).toMatchObject({ corner: "bl", freeOn: true, freeEach: was.layout.freeEach, hideUnfocused: false });
    expect(app.cockpit.slots).toEqual(was.cockpit.slots);
    expect(app.cockpit.hideFocus).toBe(false);
    expect(el<HTMLInputElement>("ckHideFocus").checked).toBe(false);
    await click("ckHideFocus");
    expect(app.cockpit.hideFocus).toBe(true);
    await vi.waitFor(() => expect(app.look).toMatchObject({ hudType: "title", opacity: 0, detail: 1.5 }), 3000);
    // the controls follow
    expect([el<HTMLSelectElement>("hudType").value, el<HTMLInputElement>("hudShadow").value, el<HTMLInputElement>("ckLookShade").value]).toEqual(["elite", "35", "0"]);
    expect(shown("hudShadowRow") && !shown("hudAlphaRow") && shown("ckLookShadeRow")).toBe(true);
  });

  it("holds no path, and never switches the gas giant scanner", async () => {
    await openLauncher();
    const text = file.fileText(await file.settingsNow());
    expect(text).not.toMatch(/Users|somebody|"giants"|"edit"|"file"/);
    app.cockpit = cleanCockpitSettings({ giants: false }, app.cockpit);
    const with_ = JSON.parse(text) as { d3d11: { hud: Record<string, unknown> } };
    with_.d3d11.hud.giants = true;
    await pickFile(JSON.stringify(with_));
    await click("hudFileUse");
    expect(app.cockpit.giants).toBe(false);
  });

  it("takes only the ticked HUD, and Undo puts back what it replaced", async () => {
    localStorage.setItem("edexoHudSchemes", JSON.stringify([{ name: "Mine", accent: "#112233", text: "#445566" }]));
    await openLauncher();
    const before = await file.settingsNow();
    const other = {
      kind: "edexo-hud-settings",
      version: 1,
      electron: { prefs: { hudType: "title", opacity: 0.8 }, schemes: [{ name: "Theirs", accent: "#aabbcc", text: "#ddeeff" }], merged: true, open: ["/fss-scan-overlay.html", "/jump-overlay.html"], layout: { corner: "tl" } },
      d3d11: { look: { hudType: "elite" }, hud: { slotMode: false, slots: [slot({ x: 2 })] } },
    };
    await pickFile(JSON.stringify(other));
    el("hudFileD3d").click();
    await click("hudFileUse");
    expect(app.open).toEqual(["/hud-overlay.html?s=jump,fss"]); // one panel, in the card order
    expect(app.layout.corner).toBe("tl");
    expect(app.cockpit.slots).toHaveLength(3); // not ticked
    expect(((await file.settingsNow()).electron as { schemes: { name: string }[] }).schemes.map((s) => s.name)).toEqual(["Mine", "Theirs"]);
    expect(shown("hudFileUndo")).toBe(true);
    await click("hudFileUndo");
    const after = await file.settingsNow();
    expect(app.open.sort()).toEqual(["/hud-overlay.html?s=fss,distance&g=1", "/jump-overlay.html"]);
    const same = (s: Record<string, unknown>) => ({ ...s, electron: { ...(s.electron as object), open: 0 } });
    expect(same(after)).toEqual(same(before));
    expect(shown("hudFileUndo")).toBe(false);
  });

  it("Undo puts the usual card order back too, and an import says which colours found no room", async () => {
    app.layout.order = []; // never changed
    app.open = [];
    const mine = Array.from({ length: 19 }, (_, i) => ({ name: "Mine " + i, accent: "#112233", text: "#445566" }));
    localStorage.setItem("edexoHudSchemes", JSON.stringify(mine));
    await openLauncher();
    const order = () => [...document.querySelectorAll("#hudCardList li")].map((l) => l.textContent);
    const part = "hudSettings";
    const { loadHudSettingsIntoModal } = (await import(`../src/client/launcher/${part}.js`)) as { loadHudSettingsIntoModal(): Promise<void> };
    await loadHudSettingsIntoModal(); // the HUD settings dialog opened
    const was = order();
    expect(was.length).toBeGreaterThan(5);
    const schemes = ["A", "B", "C"].map((name) => ({ name, accent: "#aabbcc", text: "#ddeeff" }));
    await pickFile(JSON.stringify({ kind: "edexo-hud-settings", version: 1, electron: { prefs: {}, schemes, open: [], layout: { order: ["/ship-overlay.html", "/jump-overlay.html"] } } }));
    await click("hudFileUse");
    expect(order()).not.toEqual(was);
    expect(el("hudFileMsg").textContent).toBe("Settings imported. There is room for 20 colour schemes: 2 of the file's were left out.");
    await click("hudFileUndo");
    expect(order()).toEqual(was);
  });

  it("Cancel changes nothing and puts the question away", async () => {
    await openLauncher();
    const before = await file.settingsNow();
    await pickFile(JSON.stringify({ kind: "edexo-hud-settings", electron: { prefs: { opacity: 0.2 }, open: [], layout: { corner: "tr" } } }));
    expect(shown("hudFileAsk")).toBe(true);
    await click("hudFileCancel");
    expect(shown("hudFileAsk")).toBe(false);
    expect(shown("hudFileUndo")).toBe(false);
    expect(await file.settingsNow()).toEqual(before);
  });

  it("the screen marker and the radar's range follow the file, each told to EDEXO", async () => {
    await openLauncher();
    const marker = el<HTMLInputElement>("hudAim");
    const range = el<HTMLInputElement>("radarRadiusM");
    marker.disabled = false;
    marker.checked = false;
    range.value = "500";
    const told: string[] = [];
    marker.addEventListener("change", () => told.push("marker " + marker.checked));
    range.addEventListener("change", () => told.push("range " + range.value));
    // A byte-order mark, as Windows' editor leaves one.
    await pickFile("\uFEFF" + JSON.stringify({ kind: "edexo-hud-settings", electron: { prefs: {}, open: [], screenMarker: true, radarRangeM: 800 } }));
    await click("hudFileUse");
    expect(told).toEqual(["marker true", "range 800"]);
    // The same again tells nothing: nothing changes.
    await pickFile(JSON.stringify({ kind: "edexo-hud-settings", electron: { prefs: {}, open: [], screenMarker: true, radarRangeM: 800 } }));
    await click("hudFileUse");
    expect(told).toHaveLength(2);
  });

  it("says when the cockpit HUD's settings could not be saved, and offers the way back", async () => {
    await openLauncher();
    const ee = (window as unknown as { edexoElectron: Record<string, unknown> }).edexoElectron;
    ee.setCockpitHud = async () => ({ ok: false, error: "The file could not be written." });
    await pickFile(JSON.stringify({ kind: "edexo-hud-settings", d3d11: { look: {}, hud: { enabled: false } } }));
    await click("hudFileUse");
    expect(el("hudFileMsg").textContent).toBe("The file could not be written.");
    expect(el("hudFileMsg").className).toBe("hud-warn");
    expect(shown("hudFileUndo")).toBe(true);
  });

  it("refuses any other file and changes nothing", async () => {
    await openLauncher();
    const before = await file.settingsNow();
    const large = JSON.stringify({ kind: "edexo-hud-settings", electron: {}, more: "x".repeat(1_000_000) });
    for (const text of ["no json", "null", "[]", "{}", '{"kind":"edexo-hud-settings"}', '{"electron":{}}', large]) {
      await pickFile(text);
      expect(el("hudFileMsg").textContent).toBe("This is not an EDEXO HUD settings file.");
      expect(shown("hudFileAsk")).toBe(false);
    }
    expect(await file.settingsNow()).toEqual(before);
  });

  it("drops what is not valid in a file from elsewhere", async () => {
    await openLauncher();
    const read = file.readFileText(
      JSON.stringify({
        kind: "edexo-hud-settings",
        electron: {
          prefs: { opacity: 9, shadow: -3, hudType: "<b>", theme: { accent: "red" }, evil: 1 },
          schemes: [{ name: " " }, null, { name: "x".repeat(99), accent: "#000000", text: "#ffffff" }],
          open: ["/jump-overlay.html", "https://example.com/", "/hud-overlay.html?s=nothing", "/hud-overlay.html?s=jump&g=1&x=2", 7, "constructor"],
          layout: { corner: "tl", hidden: true, scale: 9 },
          screenMarker: "yes",
          radarRangeM: "far",
        },
        d3d11: { look: { detail: 7, credit: 3, hudType: "elite" }, hud: { giants: true, file: "x", enabled: true } },
      }),
    );
    expect(read.electron).toEqual({
      prefs: { opacity: 1, shadow: 0, theme: {} },
      schemes: [{ name: "x".repeat(24), accent: "#000000", text: "#ffffff" }],
      merged: false,
      open: ["/jump-overlay.html"],
      layout: { corner: "tl" },
    });
    // The game's brightness, which a file of an earlier version does not know, is off and not as it is now.
    expect(read.d3d11).toEqual({ look: { hudType: "elite" }, hud: { enabled: true, gameLight: false } });
  });
});
