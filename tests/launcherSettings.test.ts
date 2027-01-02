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

/** What the pages still wait for: they ask again every few seconds while the game runs, and would do so into a later test. */
const timers: ReturnType<typeof setTimeout>[] = [];

beforeEach(() => {
  const start = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (...a: Parameters<typeof setTimeout>) => {
    const t = start(...a);
    timers.push(t);
    return t;
  });
  vi.resetModules();
  localStorage.clear();
  document.body.replaceChildren(...[...html().body.children].filter((c) => c.tagName !== "SCRIPT").map((c) => document.importNode(c, true)));
});
afterEach(() => {
  for (const t of timers.splice(0)) clearTimeout(t);
  vi.unstubAllGlobals();
});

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

describe("Settings, Game", () => {
  const colour = { hex: null, own: false, edhm: null, pending: false, live: false, support: "default" };
  const state = (over: Record<string, unknown> = {}) => ({
    tweaks: { drawDistance: null, sky: "off", planets: "off", lessGlare: false, noFlares: false, noStreaks: false, shotScale: null },
    found: true,
    running: false,
    preset: "Custom",
    draw: "off",
    nextStart: false,
    kept: [],
    copies: [],
    ...over,
  });
  /** The dialog opened on that state; what it sends, and what the server answers to it. */
  const open = async (s: unknown, answers: Record<string, unknown> = {}, hud: () => unknown = () => colour) => {
    const sent: [string, unknown][] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") sent.push([url, JSON.parse(String(init.body))]);
      const now = init?.method === "POST" ? (answers[url] ?? answers["*"] ?? s) : url === "/api/game-settings" ? s : url === "/api/game-hud-colour" ? hud() : null;
      return { ok: now !== null, status: now === null ? 404 : 200, json: async () => now };
    });
    (await load("gameSettings")).start!();
    el("btnGame").click();
    expect(el("gameModal").classList.contains("on")).toBe(true);
    await vi.waitFor(() => expect(el("gameCopies").children.length).toBeGreaterThan(0));
    return sent;
  };
  const pick = (id: string, value: string) => {
    const s = el<HTMLSelectElement>(id);
    s.value = value;
    expect(s.value).toBe(value); // the page has that choice
    s.dispatchEvent(new Event("change"));
  };

  it("shows what is set, and sends each choice alone", async () => {
    const sent = await open(state({ tweaks: { drawDistance: 8, sky: "most", planets: "sharper" } }));
    expect(["gameDraw", "gameSky", "gamePlanets"].map((i) => el<HTMLSelectElement>(i).value)).toEqual(["8", "most", "sharper"]);
    pick("gameDraw", "12");
    pick("gameDraw", "");
    pick("gameSky", "more");
    pick("gamePlanets", "faster");
    await vi.waitFor(() => expect(sent).toHaveLength(4));
    expect(sent.map(([, body]) => body)).toEqual([{ drawDistance: 12 }, { drawDistance: null }, { sky: "more" }, { planets: "faster" }]);
  });

  it("less glare, no flares, no streaks and smaller high-resolution shots, each on its own", async () => {
    const sent = await open(state({ tweaks: { drawDistance: null, sky: "off", planets: "off", lessGlare: true, noFlares: false, noStreaks: true, shotScale: 2 } }));
    const box = (id: string) => el<HTMLInputElement>(id);
    expect(["gameGlare", "gameFlares", "gameStreaks"].map((i) => box(i).checked)).toEqual([true, false, true]);
    expect(el<HTMLSelectElement>("gameShots").value).toBe("2");
    box("gameGlare").click();
    box("gameFlares").click();
    pick("gameShots", "3");
    pick("gameShots", "");
    await vi.waitFor(() => expect(sent).toHaveLength(4));
    expect(sent.map(([, body]) => body)).toEqual([{ lessGlare: false }, { noFlares: true }, { shotScale: 3 }, { shotScale: null }]);
  });

  it("the size of a high-resolution shot is in the Screenshots dialog, with what it waits for", async () => {
    const waiting = state({ running: true, shots: "waiting", tweaks: { ...state().tweaks, shotScale: 2 } });
    await open(waiting);
    const size = el<HTMLSelectElement>("gameShots");
    expect(size.closest(".modal-bg")!.id).toBe("screenshotsModal");
    expect([el("gameShotsNote").hidden, el("gameShotsNote").textContent]).toEqual([false, "The size changes when you close the game, and shows from its next start."]);
    expect(el("gameNote").textContent).not.toMatch(/size/);
    // Asked anew with that dialog too; and nothing under it when it is in.
    const now = (s: unknown) => vi.stubGlobal("fetch", async () => ({ ok: !!s, json: async () => s }));
    now(state({ shots: "in", tweaks: { ...state().tweaks, shotScale: 3 } }));
    el("btnScreenshots").click();
    await vi.waitFor(() => expect(size.value).toBe("3"));
    expect(el("gameShotsNote").hidden).toBe(true);
    // Not on a phone.
    now(null);
    el("btnScreenshots").click();
    await vi.waitFor(() => expect(el("gameShotsRow").hidden).toBe(true));
  });

  describe("who colours the game's HUD", () => {
    /** The dialog with EDHM in the game folder or not; the switch's answers come from `now`. */
    const withHud = async (first: Record<string, unknown>, answers: Record<string, unknown> = {}) => {
      let now: Record<string, unknown> = { ...colour, old: false, ...first };
      const sent = await open(state(), answers, () => now);
      (await load("gameHudColour")).start!();
      el("btnGame").click();
      return { sent, turn: (next: Record<string, unknown>) => (now = { ...now, ...next }) };
    };
    const swatch = (name: string) => el("gameHudSwatches").querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;

    it("is asked only where EDHM is installed", async () => {
      await withHud({ by: null });
      await vi.waitFor(() => expect(swatch("Red").disabled).toBe(false));
      expect(el("gameHudEdhm").hidden).toBe(true);
    });

    it("goes from EDHM to EDEXO and gives the game the colour chosen here before", async () => {
      localStorage.setItem("edexoGameHudColour", JSON.stringify({ mode: "blue" }));
      const by = { ...colour, ok: true, old: false, by: "edexo", edhm: null };
      const { sent, turn } = await withHud({ by: "edhm", edhm: "3.0" }, { "/api/game-hud-colour/by": { ...by, message: "EDEXO colours the HUD." }, "/api/game-hud-colour": { ...by, hex: "#2a8cff" } });
      await vi.waitFor(() => expect(el("gameHudEdhm").hidden).toBe(false));
      expect(el<HTMLSelectElement>("gameHudBy").value).toBe("edhm");
      expect(swatch("Red").disabled).toBe(true);
      expect(el("gameHudEdhm").textContent).toContain("After an EDHM update: with the game closed");
      expect(sent).toEqual([]); // nothing of the game's is touched while EDHM colours it
      turn({ by: "edexo", edhm: null });
      pick("gameHudBy", "edexo");
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(1));
      expect(sent[0]).toEqual(["/api/game-hud-colour/by", { to: "edexo" }]);
      expect(sent[1]).toEqual(["/api/game-hud-colour", { hex: expect.stringMatching(/^#[0-9a-f]{6}$/) }]);
      await vi.waitFor(() => expect(swatch("Red").disabled).toBe(false));
    });

    it("stays with EDHM, and says why, when the game is running", async () => {
      const { sent } = await withHud({ by: "edhm", edhm: "3.0" }, { "/api/game-hud-colour/by": { ...colour, ok: false, old: false, by: "edhm", edhm: "3.0", message: "Close the game first." } });
      await vi.waitFor(() => expect(el("gameHudEdhm").hidden).toBe(false));
      pick("gameHudBy", "edexo");
      await vi.waitFor(() => expect(el("gameHudEdhm").parentElement!.textContent).toContain("Close the game first."));
      expect(el<HTMLSelectElement>("gameHudBy").value).toBe("edhm");
      expect(sent).toHaveLength(1);
    });
  });

  it.each([
    ["waits for the game", { draw: "waiting", running: true }, "when you close the game"],
    ["cannot tell", { draw: "waiting", running: null }, "cannot tell whether the game is closed"],
    ["another preset", { preset: "High" }, 'on its "High" preset'],
    ["no preset of his own", { draw: "missing" }, "change one setting in the game's graphics menu"],
    ["the sky, later", { nextStart: true }, "at the game's next start"],
    ["his own value", { kept: ["Planets/Ultra/WorkPerFrame"] }, "stay as they are: Planets Ultra WorkPerFrame"],
    ["no game here", { found: false }, "settings folder was not found"],
  ])("says when a choice does not show yet: %s", async (_name, over, line) => {
    await open(state({ tweaks: { drawDistance: 12, sky: "more", planets: "off" }, ...over }));
    await vi.waitFor(() => expect(el("gameNote").textContent).toContain(line));
  });

  it("puts one folder of a copy back on the second click, and says why not", async () => {
    const s = state({
      copies: [
        { id: "2026-01-02_100000", at: "2026-01-02T10:00:00Z", differs: [] },
        { id: "2026-01-01_100000", at: "2026-01-01T10:00:00Z", differs: ["Bindings", "Graphics"] },
      ],
    });
    const sent = await open(s, { "/api/game-settings/put-back": { ...s, ok: false, message: "Close the game first." } });
    const buttons = [...el("gameCopies").querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Key binds", "Graphics"]);
    buttons[0]!.click();
    expect(sent).toEqual([]);
    buttons[0]!.click();
    await vi.waitFor(() => expect(el("gameCopyMsg").textContent).toBe("Close the game first."));
    expect(sent).toEqual([["/api/game-settings/put-back", { id: "2026-01-01_100000", folder: "Bindings" }]]);
  });

  it("shows a colour in the running game while it is being picked, and keeps it without a closing word", async () => {
    const sent = await open(state(), { "*": { ...colour, ok: true, hex: "#112233", live: true } });
    (await load("gameHudColour")).start!();
    const p = el<HTMLInputElement>("gameHudHex");
    for (const hex of ["#000011", "#001122", "#112233"]) {
      p.value = hex;
      p.dispatchEvent(new Event("input"));
    }
    await vi.waitFor(() => expect(sent).toContainEqual(["/api/game-hud-colour", { hex: "#112233", preview: true }]));
    expect(sent.filter(([, b]) => (b as { preview?: boolean }).preview).length).toBeLessThan(3); // one at a time: what came in between is skipped
    // the field beside it and the swatch follow at once, whatever the palette does when it closes
    const text = el<HTMLInputElement>("gameHudHexText");
    const chosen = () => el("gameHudSwatches").querySelector('[aria-pressed="true"]')!.getAttribute("aria-label");
    expect([text.value, chosen()]).toEqual(["#112233", "Your own"]);
    p.dispatchEvent(new Event("blur"));
    expect([p.value, text.value]).toEqual(["#112233", "#112233"]);
    await vi.waitFor(() => expect(sent.at(-1)).toEqual(["/api/game-hud-colour", { hex: "#112233" }]));
    await vi.waitFor(() => expect(el("gameHudNote").textContent).toBe("The game shows it now."));
    // pasted, without its #: counts at once too, and half a colour does not
    text.focus();
    for (const v of ["a1b2", "A1B2C3"]) {
      text.value = v;
      text.dispatchEvent(new Event("input"));
    }
    await vi.waitFor(() => expect(sent.at(-1)).toEqual(["/api/game-hud-colour", { hex: "#a1b2c3" }]));
    expect(sent.some(([, b]) => JSON.stringify(b).includes("a1b2\""))).toBe(false);
    text.dispatchEvent(new Event("change"));
    expect([p.value, text.value]).toEqual(["#a1b2c3", "#a1b2c3"]);
    // another swatch and back: one's own colour is still there
    const swatch = (name: string) => el("gameHudSwatches").querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
    swatch("Red").click();
    await vi.waitFor(() => expect(sent.at(-1)).toEqual(["/api/game-hud-colour", { hex: "#ff2a14" }]));
    swatch("Your own").click();
    await vi.waitFor(() => expect(sent.at(-1)).toEqual(["/api/game-hud-colour", { hex: "#a1b2c3" }]));
  });

  it("greys the scanner's switch out where the app's window is not there, and says when it is not saved", async () => {
    await open(state());
    await vi.waitFor(() => expect(el<HTMLInputElement>("ckGiants").disabled).toBe(true));
    vi.stubGlobal("edexoElectron", { getCockpitHud: async () => ({ unavailable: true }), setCockpitHud: async () => ({ ok: false, error: "the file is held" }) });
    (await load("hudCockpitTab")).start!();
    el("btnGame").click();
    await vi.waitFor(() => expect(el<HTMLInputElement>("ckGiants").disabled).toBe(false));
    el("ckGiants").click();
    await vi.waitFor(() => expect(el("gameDllMsg").textContent).toBe("Not saved: the file is held"));
    expect(el("gameDllMsg").hidden).toBe(false);
  });

  it("holds the four things that were under Overlay's Extras, which keeps only what is tested", () => {
    for (const id of ["ckGiants", "hudDllTexFix", "hudDllAa", "hudDllAaStrength", "gameHudSwatches"]) expect(el(id).closest("#gameModal")).not.toBeNull();
    for (const id of ["hudAim", "hudDllReader", "hudPitchReader", "hudDistanceReader", "hudColour"]) expect(el(id).closest('[data-group="experimental"]')).not.toBeNull();
  });

  it("shows what is tested under both kinds of HUD, each with its own readers", async () => {
    (await load("hudCockpitTab")).start!();
    for (const [tab, pane] of [["ovTabD3d", "ovPaneD3d"], ["ovTabElectron", "ovPaneElectron"]] as const) {
      el(tab).click();
      const group = el("hudDllReader").closest('[data-group="experimental"]')!;
      expect(group.closest('[role="tabpanel"]')!.id).toBe(pane);
      expect(el(pane).hidden).toBe(false);
      // Left out of a tab by these classes (launcher.css).
      expect(group.closest(".ov-win-only, .ov-cockpit-only")).toBeNull();
      expect(el("hudAim").closest(".ov-win-only, .ov-cockpit-only")).toBeNull();
      for (const id of ["hudDllReader", "hudReadState"]) expect(el(id).closest(".ov-cockpit-only")).not.toBeNull();
      for (const id of ["hudPitchReader", "hudDistanceReader", "hudColour"]) expect(el(id).closest(".ov-win-only")).not.toBeNull();
    }
  });

  it("gives the app the readers of the HUD in use, from the start and whichever tab is open", async () => {
    for (const ls of ["edexoHudPitchReader", "edexoHudDistanceReader", "edexoHudDllReader"]) localStorage.setItem(ls, "1");
    const slot = { sections: [], hidden: false, surface: "1024x1534", x: 0, y: 0, width: 1, height: 1, depth: 0, turn: 0, tiltMode: "turn", tilt: 0, slant: 0, pitch: 0, yaw: 0, roll: 0, behind: false };
    const cockpit = { enabled: true, shown: false, slotMode: false, edit: 0, slots: [slot] };
    const pushed: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("edexoElectron", {
      getCockpitHud: async () => ({ ...cockpit }),
      setCockpitHud: async (p: object) => ({ ok: true, settings: Object.assign(cockpit, p) }),
      pushHudPrefs: (p: Record<string, unknown>) => pushed.push(p),
    });
    const readers = () => [pushed.at(-1)?.dllReader, pushed.at(-1)?.pitchReader, pushed.at(-1)?.distanceReader];
    (await load("hudCockpitTab")).start!();
    expect(el("ovPaneElectron").hidden).toBe(false);
    await vi.waitFor(() => expect(readers()).toEqual([true, false, false]));
    el<HTMLInputElement>("ckOn").click();
    await vi.waitFor(() => expect(readers()).toEqual([false, true, true]));
    // What is ticked stays ticked, for when that HUD is back.
    expect(localStorage.getItem("edexoHudDllReader")).toBe("1");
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
    ["EDHM went in over it, the game still open", [folder("not-loaded", auto("waiting"))], false, "goes back in when the game closes"],
    ["put back beside EDHM", [folder("installed", auto("restored"))], false, "installed, put back"],
    ["there, but nothing loads it", [folder("not-loaded")], true, "there, but the game does not load it"],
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
