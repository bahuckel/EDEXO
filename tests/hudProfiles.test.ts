// @vitest-environment jsdom
/**
 * HUD profiles (src/client/launcher/hudProfiles.js) on the launcher's own page: each ship and vehicle with its own HUDs.
 * The app behind it is a stand-in that keeps the windows, their layout and the cockpit's settings (checked by
 * electron/hudCockpit.cjs, as in the app); the server's word comes over a stand-in socket.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Cockpit = { enabled: boolean; shown: boolean; slotMode: boolean; slots: { sections: string[]; width: number; hidden?: boolean }[] };
const { cleanCockpitSettings } = createRequire(import.meta.url)("../electron/hudCockpit.cjs") as {
  cleanCockpitSettings: (patch: Record<string, unknown>, base?: unknown) => Cockpit;
};
const html = readFileSync(resolve("src/client/launcher.html"), "utf8");
const ARTEMIS = { key: "suit:explorationsuit", name: "Artemis suit" };
const MAVERICK = { key: "suit:utilitysuit", name: "Maverick suit" };
const FSS = { key: "screen:fss", name: "System scanner (FSS)" };
const DSS = { key: "screen:dss", name: "Surface scanner (DSS)" };
const NAMES: Record<string, string> = { explorer_nx: "Caspian Explorer", smallcombat01_nx: "Kestrel Mk II", lander01: "Nomad", mev_rhino: "Rhino" };
const some = (...keys: string[]) => keys.map((key) => ({ key, name: NAMES[key]! }));

let onFoot: boolean[];
/** The app says that the cockpit HUD's key was pressed. */
let byKey: (s: Cockpit) => void;
let app: { open: string[]; restoring: boolean; layout: Record<string, unknown>; cockpit: Cockpit; screens: unknown[]; calls: { what: string; quiet?: boolean }[]; breakAt: string | null };
let push: (part: Record<string, unknown>) => void;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const shown = (id: string) => !el(id).closest("[hidden]");
const settle = () => new Promise((r) => setTimeout(r, 40));
const click = async (id: string) => {
  el(id).click();
  await settle();
};
const profile = () => el<HTMLSelectElement>("hudProf").selectedOptions[0]!.text;
const pick = async (id: string, name: string) => {
  const box = el<HTMLSelectElement>(id);
  box.value = [...box.options].find((o) => o.text === name)!.value;
  box.dispatchEvent(new Event("change"));
  await settle();
};
/** The commander gets into this ship or vehicle, or out on foot (null), in `suit`; `screen`: a scanner in front. */
const enter = async (key: string | null, more: { suit?: typeof ARTEMIS; screen?: typeof FSS } = {}) => {
  push({ hudVessels: { now: key ? some(key)[0] : null, suit: null, screen: null, ...more, ships: some("explorer_nx", "smallcombat01_nx"), vehicles: some("lander01", "mev_rhino") } });
  await settle();
};
const create = async (name?: string, forShip = true) => {
  await click("hudProfNew");
  if (name !== undefined) el<HTMLInputElement>("hudProfName").value = name;
  el<HTMLInputElement>("hudProfUse").checked = forShip;
  await click("hudProfOk");
};
const size = (v?: number) => {
  if (v !== undefined) {
    el<HTMLInputElement>("hudScale").value = String(v);
    el("hudScale").dispatchEvent(new Event("input"));
    el("hudScale").dispatchEvent(new Event("change"));
  }
  return Math.round(Number(localStorage.getItem("edexoHudScale") ?? 1) * 100);
};
const slot = (sections: string[], width: number) => ({ ...cleanCockpitSettings({}).slots[0]!, sections, width });

async function openLauncher() {
  vi.resetModules();
  const page = new DOMParser().parseFromString(html, "text/html");
  document.body.replaceChildren(...[...page.body.children].map((c) => document.importNode(c, true)));
  const part = async (name: string) => (await import(`../src/client/launcher/${name}.js`)) as { start(): void; connectWs(): void };
  for (const name of ["options", "hudOverlays", "hudSettings", "hudCockpitTab", "hudCockpitLook", "hudSettingsFile", "hudProfiles"]) (await part(name)).start();
  (await part("status")).connectWs();
  await settle();
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("edexoHudMerge", "1");
  vi.stubGlobal("fetch", async () => new Response("{}"));
  vi.stubGlobal(
    "WebSocket",
    class {
      onmessage: ((ev: { data: string }) => void) | null = null;
      constructor() {
        push = (part) => this.onmessage?.({ data: JSON.stringify({ type: "state", payload: part }) });
      }
      close() {}
    },
  );
  onFoot = [];
  app = {
    open: ["/hud-overlay.html?s=jump,fss"],
    restoring: false,
    layout: { corner: "tr", order: [], freeOn: false, free: null, freeEach: {}, hidden: true, count: 1, hideUnfocused: true },
    cockpit: cleanCockpitSettings({ enabled: true, slotMode: true, slots: [slot(["jump"], 0.4)] }),
    screens: [],
    calls: [],
    breakAt: null,
  };
  const did = (what: string, quiet?: boolean) => {
    if (app.breakAt === what) throw new Error("closed");
    app.calls.push({ what, quiet });
  };
  Object.assign(window, {
    edexoElectron: {
      getHudOverlayState: async () => ({ paths: [...app.open], restoring: app.restoring }),
      setHudOverlay: async ({ pathname, quiet }: { pathname: string; quiet?: boolean }) => {
        did("open", quiet);
        const key = (p: string) => p.split("?")[0];
        app.open = [...app.open.filter((p) => key(p) !== key(pathname)), pathname];
        return { opened: true };
      },
      closeHudOverlay: async ({ pathname }: { pathname: string }) => {
        app.open = app.open.filter((p) => p !== pathname);
        return { closed: true };
      },
      getHudLayout: async () => ({ ...app.layout }),
      setHudLayout: async (l: Record<string, unknown>) => {
        did("layout");
        return { ...(app.layout = { ...app.layout, ...l }) };
      },
      setHudOnFoot: async ({ on }: { on: boolean }) => {
        did(on ? "on foot" : "off foot");
        onFoot.push(on);
      },
      setAimOverlay: async ({ on }: { on: boolean }) => ({ on }),
      getCockpitHud: async () => ({ ...app.cockpit }),
      onCockpitHud: (cb: typeof byKey) => void (byKey = cb),
      setCockpitHud: async (patch: Record<string, unknown>) => {
        if ("hold" in patch) app.calls.push({ what: patch.hold ? "out of sight" : "back" });
        if (patch.slots) did("cockpit");
        if ("screen" in patch) app.screens.push(patch.screen);
        app.cockpit = cleanCockpitSettings(patch, app.cockpit);
        return { ok: true, settings: app.cockpit };
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  Reflect.deleteProperty(window, "edexoElectron");
});

describe("All capitals, the HUD's easier reading", () => {
  const ticks = () => ["hudCaps", "ckLookCaps"].map((id) => el<HTMLInputElement>(id).checked);
  const hudPage = async () => {
    (await import("../src/client/hud/theme.js")).applyTheme({ quiet: true });
    return document.documentElement.classList.contains("hud-caps");
  };

  it("is on for a new installation, over the game and in the cockpit", async () => {
    await openLauncher();
    expect(ticks()).toEqual([true, true]);
    expect(await hudPage()).toBe(true);
  });

  it("is on too where a cockpit look was kept before there was the tick, and off only where it was switched off", async () => {
    localStorage.setItem("edexoCockpitLook", JSON.stringify({ hudType: "elite", opacity: 0.3 }));
    await openLauncher();
    expect(ticks()).toEqual([true, true]);
    localStorage.setItem("edexoCockpitLook", JSON.stringify({ hudType: "elite", caps: false }));
    localStorage.setItem("edexoHudCaps", "0");
    await openLauncher();
    expect(ticks()).toEqual([false, false]);
    expect(await hudPage()).toBe(false);
  });
});

describe("a HUD profile for each ship and vehicle", () => {
  it("brings each its own sizes, cards, places and cockpit slots, and leaves hidden HUDs hidden", async () => {
    await openLauncher();
    await enter("explorer_nx");
    expect(shown("hudProfiles")).toBe(true);
    expect(profile()).toBe("Default");
    // With Default alone there is nothing to choose for a ship.
    expect([shown("hudProfHere"), shown("hudProfOwned"), shown("hudProfShipsFold"), shown("hudProfRename")]).toEqual([false, false, false, false]);

    await click("hudProfNew");
    expect(el<HTMLInputElement>("hudProfName").value).toBe("Caspian Explorer");
    await click("hudProfOk");
    expect(profile()).toBe("Caspian Explorer");
    size(130);

    await enter("lander01");
    expect(profile()).toBe("Default");
    expect(size()).toBe(100);
    await create();
    size(70);
    app.open = ["/hud-overlay.html?s=distance"];
    app.layout = { ...app.layout, corner: "bl", freeOn: true, free: { x: 5, y: 6, bottom: false } };
    app.cockpit = cleanCockpitSettings({ slots: [slot(["distance"], 0.2), slot(["ship"], 0.3)] }, app.cockpit);

    await enter("explorer_nx");
    expect(profile()).toBe("Caspian Explorer");
    expect(size()).toBe(130);
    expect(app.open).toEqual(["/hud-overlay.html?s=jump,fss"]);
    expect(app.layout).toMatchObject({ corner: "tr", freeOn: false, free: null });
    expect(app.cockpit.slots.map((s) => [s.sections, s.width])).toEqual([[["jump"], 0.4]]);

    await enter("lander01");
    expect(profile()).toBe("Nomad");
    expect(size()).toBe(70);
    expect(app.open).toEqual(["/hud-overlay.html?s=distance"]);
    expect(app.layout).toMatchObject({ corner: "bl", freeOn: true, free: { x: 5, y: 6, bottom: false } });
    expect(app.cockpit.slots.map((s) => [s.sections, s.width])).toEqual([[["distance"], 0.2], [["ship"], 0.3]]);

    // A ship without its own takes Default, which is as it was before the first profile.
    await enter("smallcombat01_nx");
    expect([profile(), size(), app.open[0]]).toEqual(["Default", 100, "/hud-overlay.html?s=jump,fss"]);
    expect(app.calls.filter((c) => c.what === "open").every((c) => c.quiet === true)).toBe(true);
    expect(app.layout.hidden).toBe(true);
  });

  it("stays as it is on foot, and keeps a profile picked by hand until the next change of ship", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    await enter("lander01");
    await create();
    await enter(null);
    expect(profile()).toBe("Nomad");
    await pick("hudProf", "Caspian Explorer");
    expect(el<HTMLInputElement>("hudProfHere").closest("[hidden]")).not.toBeNull(); // in nothing
    await enter("lander01");
    expect(profile()).toBe("Caspian Explorer"); // the same Nomad as before the walk
    expect(el<HTMLInputElement>("hudProfHere").checked).toBe(false);
    await enter("explorer_nx");
    await enter("lander01");
    expect(profile()).toBe("Nomad");
  });

  it("gives a ship its profile by the tick and by the list, at once when they are in it", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create("Big", false);
    expect(el<HTMLInputElement>("hudProfHere").checked).toBe(false);
    await click("hudProfHere");
    await enter("smallcombat01_nx");
    expect(profile()).toBe("Default");
    expect(el<HTMLInputElement>("hudProfHere").checked && el<HTMLInputElement>("hudProfHere").disabled).toBe(true);
    await pick("hudProfShip-smallcombat01_nx", "Big");
    expect(profile()).toBe("Big");
    await pick("hudProfShip-mev_rhino", "Big");
    expect(el("hudProfShipsOut").textContent).toBe("1 with its own"); // of those in the fold: the ships are seen
    await click("hudProfHere"); // off again: from the next time
    expect(profile()).toBe("Big");
    await enter("explorer_nx");
    expect(profile()).toBe("Big");
    await enter("smallcombat01_nx");
    expect(profile()).toBe("Default");
  });

  it("keeps all capitals to the profile they were ticked in, also beside one kept before there was such a tick", async () => {
    const tick = (id: string, on?: boolean) => {
      const box = el<HTMLInputElement>(id);
      if (on !== undefined) {
        box.checked = on;
        box.dispatchEvent(new Event("change"));
      }
      return box.checked;
    };
    const caps = () => [tick("hudCaps"), tick("ckLookCaps")];
    await openLauncher();
    await enter("explorer_nx");
    await create();
    await enter("lander01"); // Default, and the Caspian's is kept
    const kept = JSON.parse(localStorage.getItem("edexoHudProfiles")!) as { profiles: { settings: { electron: { prefs: { caps?: boolean } }; d3d11: { look: { caps?: boolean }; hud: { gameLight?: boolean } } } | null }[] };
    for (const { settings } of kept.profiles) {
      delete settings?.electron.prefs.caps;
      delete settings?.d3d11.look.caps;
      delete settings?.d3d11.hud.gameLight;
    }
    localStorage.setItem("edexoHudProfiles", JSON.stringify(kept));
    await openLauncher();
    await enter("lander01");
    tick("hudCaps", false);
    tick("ckLookCaps", false);
    tick("ckGameLight", true);
    await settle();
    await enter("explorer_nx");
    expect(profile()).toBe("Caspian Explorer");
    expect([...caps(), tick("ckGameLight")]).toEqual([true, true, false]);
    await enter("lander01");
    expect([...caps(), tick("ckGameLight")]).toEqual([false, false, true]);
  });

  it("changes nothing where nothing differs, so that no HUD blinks", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    app.calls = [];
    await enter("lander01");
    await enter("explorer_nx");
    expect(profile()).toBe("Caspian Explorer");
    expect(app.calls).toEqual([]);
    size(120);
    await enter("lander01");
    expect(app.calls.some((c) => c.what === "cockpit")).toBe(false); // only the HUD over the game differs
    expect(size()).toBe(100);
  });
});

describe("the cockpit HUD's slots and its Show / Hide", () => {
  const bar = () => [...el("ckSlotBar").children].filter((b) => !(b as HTMLElement).hidden).map((b) => b.textContent);
  const three = async () => {
    await openLauncher();
    app.cockpit = cleanCockpitSettings({ slots: [slot(["jump"], 0.4), slot(["fss"], 0.3), slot(["notices"], 0.2)] }, app.cockpit);
    await click("ovTabD3d"); // read again
  };

  it("an eye hides the picked slot, and Show hidden gets it back", async () => {
    await three();
    const eye = () => el("ckSlotEye").getAttribute("aria-pressed");
    expect([bar(), shown("ckSlotHidden"), eye()]).toEqual([["Slot 1", "Slot 2", "Slot 3"], false, "false"]);
    (el("ckSlotBar").children[1] as HTMLElement).click();
    await click("ckSlotEye");
    expect(app.cockpit.slots.map((s) => s.hidden)).toEqual([undefined, true, undefined]);
    // still the picked one: pressed by mistake, the eye is pressed again
    expect([bar(), el("ckSectionsTitle").textContent, eye(), el("ckSlotHidden").textContent]).toEqual([["Slot 1", "Slot 2", "Slot 3"], "Slot 2 (hidden)", "true", "Show hidden (1)"]);
    (el("ckSlotBar").children[2] as HTMLElement).click();
    expect([bar(), el("ckSectionsTitle").textContent, eye()]).toEqual([["Slot 1", "Slot 3"], "Shown in slot 3", "false"]);
    await click("ckSlotHidden");
    expect(bar()).toEqual(["Slot 1", "Slot 2", "Slot 3"]);
    (el("ckSlotBar").children[1] as HTMLElement).click();
    await click("ckSlotEye");
    expect([bar(), app.cockpit.slots.some((s) => s.hidden), shown("ckSlotHidden")]).toEqual([["Slot 1", "Slot 2", "Slot 3"], false, false]);
  });

  it("opens on a slot that is there to be seen, and has no eye with one HUD alone", async () => {
    await three();
    await click("ckSlotEye"); // slot 1
    await click("ovTabElectron");
    await click("ovTabD3d");
    expect([bar(), el("ckSectionsTitle").textContent]).toEqual([["Slot 2", "Slot 3"], "Shown in slot 2"]);
    app.cockpit = cleanCockpitSettings({ slotMode: false }, app.cockpit);
    await click("ovTabD3d");
    expect([shown("ckSlotEye"), el("ckSectionsTitle").textContent]).toEqual([false, "Shown in the cockpit"]);
  });

  it("belongs to the profile; Show / Hide for all of it is the same in every one and follows the key", async () => {
    await three();
    await enter("explorer_nx");
    await click("ckSlotEye");
    await create("Mine");
    await click("ckSlotEye"); // shown in this one
    await click("ckHide");
    expect([app.cockpit.shown, el("ckShownText").textContent]).toEqual([false, "The cockpit HUD is hidden"]);
    await pick("hudProf", "Default");
    expect([app.cockpit.slots[0]!.hidden, app.cockpit.shown]).toEqual([true, false]);
    await pick("hudProf", "Mine");
    expect([app.cockpit.slots[0]!.hidden, app.cockpit.shown]).toEqual([undefined, false]);
    byKey({ ...app.cockpit, shown: true });
    expect([el("ckShow").getAttribute("aria-pressed"), el("ckHide").getAttribute("aria-pressed")]).toEqual(["true", "false"]);
  });
});

describe("a HUD profile on foot, for a suit and for a scanner", () => {
  it("has the cockpit HUD out of sight from before its slots change until after, also when they could not be set", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await enter("explorer_nx", { screen: DSS });
    await create();
    const cockpit = () => app.calls.splice(0).map((c) => c.what).filter((w) => ["out of sight", "cockpit", "back"].includes(w));
    cockpit();
    await enter("explorer_nx");
    expect(cockpit()).toEqual(["out of sight", "cockpit", "back"]);
    app.breakAt = "cockpit";
    await enter("explorer_nx", { screen: DSS });
    expect(cockpit()).toEqual(["out of sight", "back"]);
  });

  const box = (key: string) => el<HTMLSelectElement>("hudProfShip-" + key);
  const chosen = (key: string) => box(key).selectedOptions[0]!.text;

  it("changes nothing on foot or in a scanner until one is picked", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    app.calls = [];
    for (const more of [{ screen: FSS }, { screen: DSS }, {}]) {
      await enter("explorer_nx", more);
      expect(profile()).toBe("Caspian Explorer");
    }
    await enter(null, { suit: ARTEMIS });
    expect(profile()).toBe("Caspian Explorer");
    expect([app.calls, app.screens]).toEqual([[], []]);
    expect(["suit", "suit:explorationsuit", "suit:flightsuit", "screen:fss", "screen:dss"].map(chosen)).toEqual(["Off", "Same as any suit", "Same as any suit", "Off", "Off"]);
  });

  it("tells the app when a suit's is in use: after it is there on the way in, before the ship's on the way out", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create("Walk", false);
    size(150);
    await pick("hudProf", "Default");
    await enter(null, { suit: ARTEMIS });
    expect(onFoot).toEqual([false]); // none picked for it: as in the ship
    await enter("explorer_nx");
    await pick("hudProfShip-suit", "Walk");
    app.calls = [];
    await enter(null, { suit: ARTEMIS });
    expect(app.calls.at(-1)!.what).toBe("on foot");
    app.calls = [];
    await enter("explorer_nx");
    expect(app.calls[0]!.what).toBe("off foot");
    expect(onFoot).toEqual([false, true, false]);
    // and with the launcher loaded again while they are on foot
    await enter(null, { suit: ARTEMIS });
    onFoot = [];
    await openLauncher();
    await enter(null, { suit: ARTEMIS });
    expect(onFoot).toEqual([true]);
  });

  it("says in the d3d11 tab that a suit's profile shows over the game", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create("Walk", false);
    await pick("hudProfShip-explorer_nx", "Walk");
    await click("ovTabD3d");
    expect(shown("ckFootHint")).toBe(false); // a ship's own
    await pick("hudProfShip-suit:explorationsuit", "Walk");
    expect(shown("ckFootHint")).toBe(true);
    await pick("hudProf", "Default");
    expect(shown("ckFootHint")).toBe(false);
  });

  it("brings a suit its own, any other suit the one for on foot, and goes back to the one from before, picked by hand too", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create("Walk", false);
    app.open = ["/hud-overlay.html?s=distance"];
    await create("Artemis", false);
    app.open = ["/hud-overlay.html?s=candidates"];
    await pick("hudProf", "Default");
    await pick("hudProfShip-suit", "Walk");
    await pick("hudProfShip-suit:explorationsuit", "Artemis");
    expect(profile()).toBe("Default"); // still in the ship

    await enter(null, { suit: MAVERICK });
    expect([profile(), app.open[0]]).toEqual(["Walk", "/hud-overlay.html?s=distance"]);
    await enter(null, { suit: ARTEMIS });
    expect([profile(), app.open[0]]).toEqual(["Artemis", "/hud-overlay.html?s=candidates"]);
    await enter("explorer_nx");
    expect([profile(), app.open[0]]).toEqual(["Default", "/hud-overlay.html?s=jump,fss"]);

    await pick("hudProf", "Walk"); // by hand, in the ship that has Default
    await enter(null, { suit: MAVERICK });
    await enter(null, { suit: ARTEMIS }); // changed on foot: still the ship's to go back to
    await enter("explorer_nx");
    expect(profile()).toBe("Walk");
    await enter(null, { suit: ARTEMIS });
    await enter("smallcombat01_nx"); // another ship than the one they left: its own
    expect(profile()).toBe("Default");

    // Off again while on foot in it: the HUDs from before.
    await enter(null, { suit: MAVERICK });
    expect(profile()).toBe("Walk");
    await pick("hudProfShip-suit", "Off");
    expect(profile()).toBe("Default");
  });

  it("made in a scanner it goes with the scanner, with a slot where a scanner has a panel, and the app hears of it", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await enter("explorer_nx", { screen: DSS });
    await click("hudProfNew");
    expect([el<HTMLInputElement>("hudProfName").value, el("hudProfUseName").textContent]).toEqual(["Surface scanner (DSS)", "in the Surface scanner (DSS)"]);
    await click("hudProfOk");
    expect(profile()).toBe("Surface scanner (DSS)");
    expect(el<HTMLInputElement>("hudProfHere").checked).toBe(true);
    expect(app.cockpit.slots).toMatchObject([{ surface: "1024x1534", sections: ["candidates"], tiltMode: "turn" }]);
    expect(app.cockpit.enabled).toBe(true);
    expect(app.screens).toEqual([10]);

    await enter("explorer_nx");
    expect([profile(), app.cockpit.slots.map((s) => s.sections)]).toEqual(["Default", [["jump"]]]);
    await enter("explorer_nx", { screen: FSS }); // the other scanner has none
    expect(profile()).toBe("Default");
    await enter("explorer_nx", { screen: DSS });
    expect([profile(), app.cockpit.slots.map((s) => s.sections)]).toEqual(["Surface scanner (DSS)", [["candidates"]]]);
    expect(app.screens).toEqual([10, 0, 10]);

    // Started again in the middle of the scanner: the app has to be told again.
    await openLauncher();
    await enter("explorer_nx", { screen: DSS });
    expect([profile(), app.screens.at(-1), app.screens.length]).toEqual(["Surface scanner (DSS)", 10, 4]);
    // The tick off: at once back at what was before it, and the next time nothing.
    await click("hudProfHere");
    expect([profile(), app.screens.at(-1)]).toEqual(["Default", 0]);
    await enter("explorer_nx");
    await enter("explorer_nx", { screen: DSS });
    expect(profile()).toBe("Default");
  });

  it("does not show the ship's HUD in a scanner whose own could not be set", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await enter("explorer_nx", { screen: DSS });
    await create();
    await enter("explorer_nx");
    app.breakAt = "cockpit";
    await enter("explorer_nx", { screen: DSS });
    expect([el("hudProfMsg").textContent, app.screens.at(-1)]).toEqual(["closed", 0]);
    app.breakAt = null;
    await enter("explorer_nx", { screen: DSS }); // the next word from the server
    expect([app.cockpit.slots[0]!.sections, app.screens.at(-1)]).toEqual([["candidates"], 10]);
  });

  it("keeps the slots that a scanner shows, and says so where a profile has none", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create("Big", false);
    await pick("hudProfShip-screen:fss", "Big");
    expect(el("hudProfMsg").textContent).toBe(
      "The System scanner (FSS) has only the game's Comms and Info panels, so the cockpit HUD of Big shows under Comms there. Move it while you are in the scanner, and it stays where you put it.",
    );
    expect(app.cockpit.slots[0]!.sections).toEqual(["jump"]); // nothing of theirs is moved
    app.cockpit = cleanCockpitSettings({ slots: [{ ...slot(["jump"], 0.4), surface: "3072x660" } as never] }, app.cockpit);
    await pick("hudProfShip-screen:dss", "Big");
    expect(shown("hudProfMsg")).toBe(false);
    await pick("hudProfShip-screen:dss", "Off");
    await enter("explorer_nx", { screen: DSS });
    await create();
    expect(app.cockpit.slots.map((s) => s.sections)).toEqual([["jump"]]);
  });

  it("says in the d3d11 tab what a scanner does with its slots, for as long as it is so", async () => {
    await openLauncher();
    await enter("explorer_nx");
    const line = () => (shown("ckScannerHint") ? el("ckScannerHint").textContent : "");
    const slots = (...surfaces: string[]) => surfaces.map((surface, i) => ({ ...slot(["jump"], i), surface }) as never);
    const set = async (...surfaces: string[]) => {
      app.cockpit = cleanCockpitSettings({ slots: slots(...surfaces) }, app.cockpit);
      await click("ovTabD3d"); // read again
    };
    await set("2048x1280", "2048x1280");
    expect(line()).toBe("");
    await create("Big", false);
    await pick("hudProfShip-screen:fss", "Big");
    expect(line()).toBe(
      "In the FSS, these slots show side by side under Comms: a scanner has only the game's Comms and Info panels. Move one while you are in there, and they stay where they are then.",
    );
    await pick("hudProfShip-screen:dss", "Big");
    expect(line()).toMatch(/^In the FSS and the DSS, these slots/);
    await pick("hudProfShip-explorer_nx", "Big"); // what is moved for the scanner would be moved in the ship too
    expect(line()).toMatch(/To choose the place yourself, give the scanner a profile of its own\.$/);
    await set("1024x1534", "2048x1280", "2200x1800");
    expect(line()).toBe("In the FSS and the DSS, slots 2 and 3 do not show: a scanner has only the game's Comms and Info panels (Position, Placed on).");
    await set("1024x1534", "3072x660");
    expect(line()).toBe("");
    await set("2048x1280");
    expect(line()).toMatch(/^In the FSS and the DSS, this shows under Comms/);
    await pick("hudProf", "Default");
    expect(line()).toBe("");
  });

  it("a ship given another profile meanwhile has that one afterwards; a deleted one is off and leaves the one before", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    await enter("explorer_nx", { screen: FSS });
    await create();
    expect(profile()).toBe("System scanner (FSS)");
    await pick("hudProfShip-explorer_nx", "Default");
    expect(profile()).toBe("System scanner (FSS)");
    await enter("explorer_nx");
    expect(profile()).toBe("Default");

    await enter("explorer_nx", { screen: FSS });
    await click("hudProfDelete");
    expect(el("hudProfAskText").textContent).toBe("Delete System scanner (FSS)? For the suits and scanners that have it, it is off.");
    await click("hudProfGone");
    expect([profile(), chosen("screen:fss"), app.screens.at(-1)]).toEqual(["Default", "Off", 0]);

    // The one to come back to is deleted while on foot.
    await enter("explorer_nx");
    await pick("hudProf", "Caspian Explorer");
    await pick("hudProfShip-suit", "Default");
    await enter(null, { suit: ARTEMIS });
    expect(profile()).toBe("Default");
    await pick("hudProf", "Caspian Explorer");
    await click("hudProfDelete");
    await click("hudProfGone");
    await enter("explorer_nx");
    expect(profile()).toBe("Default");
  });

  it("deleting one takes the ship back to its own, not to Default, and a suit's own with it", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    await create("Walk", false);
    await pick("hudProfShip-suit", "Walk"); // and in use in the ship, by hand
    await enter(null, { suit: ARTEMIS });
    await click("hudProfDelete");
    await click("hudProfGone");
    expect([profile(), chosen("suit")]).toEqual(["Caspian Explorer", "Off"]);

    // Another picked while the question stands: with the suit's own gone, the HUDs are the ship's again.
    await enter("explorer_nx");
    await create("Walk", false);
    await pick("hudProf", "Caspian Explorer");
    await pick("hudProfShip-suit", "Walk");
    await enter(null, { suit: ARTEMIS });
    expect(profile()).toBe("Walk");
    await click("hudProfDelete");
    await pick("hudProf", "Default");
    await click("hudProfGone");
    expect(profile()).toBe("Caspian Explorer");
  });
});

describe("starting and stopping in the middle", () => {
  it("waits for the last run's windows before it takes them for the profile's", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    await enter("lander01");
    await create("Small");
    app.open = ["/hud-overlay.html?s=distance"];

    // Closed in the Nomad, started again in the Caspian: its windows are not back yet.
    const were = app.open;
    app.open = [];
    app.restoring = true;
    await openLauncher();
    await enter("explorer_nx");
    expect(profile()).toBe("Small");
    app.open = were;
    app.restoring = false;
    await enter("explorer_nx");
    expect(profile()).toBe("Caspian Explorer");
    await enter("lander01");
    expect(app.open).toEqual(["/hud-overlay.html?s=distance"]);
  });

  it("finishes at the next start what was broken off, with both profiles whole", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    size(130);
    app.cockpit = cleanCockpitSettings({ slots: [slot(["fss"], 0.5)] }, app.cockpit);
    await enter("lander01");
    await create();
    size(70);
    app.breakAt = "cockpit";
    await enter("explorer_nx");
    expect(el("hudProfMsg").textContent).toBe("closed");
    expect(app.cockpit.slots[0]!.sections).toEqual(["jump"]); // the Nomad's still

    app.breakAt = null;
    await openLauncher();
    await enter("explorer_nx");
    expect([profile(), size(), app.cockpit.slots[0]!.sections[0]]).toEqual(["Caspian Explorer", 130, "fss"]);
    await enter("lander01");
    expect([profile(), size(), app.cockpit.slots[0]!.sections[0]]).toEqual(["Nomad", 70, "jump"]);
  });

  it("another profile picked after a broken-off change does not take what stands for the broken-off one's", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    app.cockpit = cleanCockpitSettings({ slots: [slot(["fss"], 0.5)] }, app.cockpit);
    await enter("lander01"); // Default: the jump card
    app.breakAt = "cockpit";
    await enter("explorer_nx");
    app.breakAt = null;
    await pick("hudProf", "Default");
    expect(app.cockpit.slots[0]!.sections).toEqual(["jump"]);
    await pick("hudProf", "Caspian Explorer");
    expect(app.cockpit.slots[0]!.sections).toEqual(["fss"]);
  });

  it("does not undo what they change after a part could not be set, and leaves that part's kept settings alone", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    size(130);
    app.cockpit = cleanCockpitSettings({ slots: [slot(["fss"], 0.5)] }, app.cockpit);
    await enter("lander01"); // Default: the jump card
    app.breakAt = "cockpit";
    await enter("explorer_nx");
    expect([profile(), size()]).toEqual(["Caspian Explorer", 130]);
    size(150);
    for (let i = 0; i < 6; i++) {
      push({ lastJournalEventIso: `2026-12-20T10:00:0${i}Z`, hudVessels: { now: some("explorer_nx")[0], ships: some("explorer_nx"), vehicles: [] } });
      await settle();
    }
    expect(size()).toBe(150);
    app.breakAt = null;
    await enter("lander01");
    expect([profile(), size()]).toEqual(["Default", 100]);
    await enter("explorer_nx");
    expect([profile(), size(), app.cockpit.slots[0]!.sections[0]]).toEqual(["Caspian Explorer", 150, "fss"]);
  });

  it("keeps the open HUDs as they are when a change to them is done, not in the middle of it", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    const { inHudQueue } = (await import(`../src/client/launcher/${"hudOverlays"}.js`)) as { inHudQueue(task: () => Promise<void>): Promise<void> };
    void inHudQueue(async () => {
      app.open = []; // "Merge into one panel": closed, and open again in the other form
      await new Promise((r) => setTimeout(r, 20));
      app.open = ["/hud-overlay.html?s=jump,fss,ship"];
    });
    await enter("lander01");
    await settle();
    expect(app.open).toEqual(["/hud-overlay.html?s=jump,fss"]);
    await enter("explorer_nx");
    expect(app.open).toEqual(["/hud-overlay.html?s=jump,fss,ship"]);
  });

  it("gives a slider moved just before a change of ship to the profile it was moved in", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    await enter("lander01"); // Default
    const slider = el<HTMLInputElement>("ckBrightness");
    slider.value = "0.5";
    slider.dispatchEvent(new Event("input"));
    await enter("explorer_nx");
    await new Promise((r) => setTimeout(r, 200));
    const brightness = () => (app.cockpit.slots[0] as unknown as { brightness: number }).brightness;
    expect([profile(), brightness()]).toEqual(["Caspian Explorer", 1]);
    await enter("lander01");
    expect([profile(), brightness()]).toEqual(["Default", 0.5]);
  });

  it("rests the brightness slider while the HUD is as bright as the game's own", async () => {
    await openLauncher();
    const slider = el<HTMLInputElement>("ckBrightness");
    const said = () => el("ckBrightnessOut").textContent;
    const tick = el<HTMLInputElement>("ckGameLight");
    for (const on of [false, true, false]) {
      tick.checked = on;
      tick.dispatchEvent(new Event("change"));
      await settle();
      expect([slider.disabled, said()]).toEqual([on, on ? "the game's" : "100 %"]);
    }
  });

  it("starts with Default from settings that cannot be read", async () => {
    localStorage.setItem("edexoHudProfiles", "{");
    await openLauncher();
    await enter("explorer_nx");
    expect(profile()).toBe("Default");
    localStorage.setItem("edexoHudProfiles", JSON.stringify({ active: "p9", profiles: [{ id: "p1", name: "One" }, 5], ships: { lander01: "p9", asp: "p1" } }));
    await openLauncher();
    expect([...el<HTMLSelectElement>("hudProf").options].map((o) => o.text)).toEqual(["Default", "One"]);
    await enter("explorer_nx");
    expect(JSON.parse(localStorage.getItem("edexoHudProfiles")!).ships).toEqual({ asp: "p1" });
    expect(profile()).toBe("Default");
  });
});

describe("the profiles themselves", () => {
  it("renames, refuses a name twice, and deletes with its ships going to Default", async () => {
    await openLauncher();
    await enter("explorer_nx");
    size(110);
    await create();
    size(130);
    await create("  caspian explorer ");
    expect(el("hudProfMsg").textContent).toBe('There is a profile "Caspian Explorer" already.');
    expect(shown("hudProfForm")).toBe(true);
    el<HTMLInputElement>("hudProfName").value = "  ";
    await click("hudProfOk");
    expect(el("hudProfMsg").textContent).toBe("Give the profile a name.");
    await click("hudProfCancel");
    await click("hudProfRename");
    el<HTMLInputElement>("hudProfName").value = "Long hauls";
    await click("hudProfOk");
    expect([profile(), shown("hudProfForm")]).toEqual(["Long hauls", false]);
    await click("hudProfDelete");
    expect(el("hudProfAskText").textContent).toBe("Delete Long hauls? The ship or vehicle that has it takes Default.");
    await click("hudProfKeep");
    expect(profile()).toBe("Long hauls");
    await click("hudProfDelete");
    await click("hudProfGone");
    expect([profile(), size()]).toEqual(["Default", 110]);
    expect(shown("hudProfShipsFold")).toBe(false);
  });

  it("renames and deletes the one asked about, also when they got into another ship meanwhile", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    await enter("lander01");
    await create();
    const names = () => [...el<HTMLSelectElement>("hudProf").options].map((o) => o.text);
    await click("hudProfRename");
    el<HTMLInputElement>("hudProfName").value = "Hopper";
    await enter("explorer_nx");
    await click("hudProfOk");
    expect([names(), profile()]).toEqual([["Default", "Caspian Explorer", "Hopper"], "Caspian Explorer"]);
    await click("hudProfDelete");
    await enter("lander01");
    expect(profile()).toBe("Hopper");
    size(70);
    await click("hudProfGone");
    expect([names(), profile(), size()]).toEqual([["Default", "Hopper"], "Hopper", 70]);
    await enter("explorer_nx");
    expect(profile()).toBe("Default");
  });

  it("keeps the saved colours for all, and an import's Undo for its own profile only", async () => {
    await openLauncher();
    await enter("explorer_nx");
    await create();
    localStorage.setItem("edexoHudSchemes", JSON.stringify([{ name: "Mine", accent: "#112233", text: "#445566" }]));
    localStorage.setItem("edexoHudTheme", JSON.stringify({ preset: "custom", accent: "#112233", text: "#445566" }));
    const file = JSON.stringify({ kind: "edexo-hud-settings", version: 1, electron: { prefs: { scale: 1.5 }, open: ["/jump-overlay.html"] } });
    Object.defineProperty(el("hudFileInput"), "files", { configurable: true, value: [new File([file], "a.json")] });
    el("hudFileInput").dispatchEvent(new Event("change"));
    await settle();
    await click("hudFileUse");
    expect([size(), shown("hudFileUndo")]).toEqual([150, true]);
    await enter("lander01");
    expect([size(), shown("hudFileUndo")]).toEqual([100, false]);
    expect(JSON.parse(localStorage.getItem("edexoHudTheme")!)).toEqual({});
    expect(localStorage.getItem("edexoHudSchemes")).toContain("Mine");
    await enter("explorer_nx");
    expect(size()).toBe(150);
    expect(JSON.parse(localStorage.getItem("edexoHudTheme")!).accent).toBe("#112233");
  });

  it("is not offered without the app, and no fold's title holds an <output> (Chrome ignores a click on one)", async () => {
    Reflect.deleteProperty(window, "edexoElectron");
    await openLauncher();
    expect(shown("hudProfiles")).toBe(false);
    expect(document.querySelector("summary output")).toBeNull();
  });
});

describe("the server's live word", () => {
  it("leaves standing what it does not carry", async () => {
    await openLauncher();
    push({ radarRadius: { minM: 50, maxM: 2000, radiusM: 400 }, live: { systemName: "Test" } });
    expect([shown("radarRadiusRow"), el("lsSystem").textContent]).toEqual([true, "Test"]);
    push({ lastJournalEventIso: "2026-12-20T10:00:00Z" });
    expect([shown("radarRadiusRow"), el("lsSystem").textContent, el<HTMLInputElement>("radarRadiusM").value]).toEqual([true, "Test", "400"]);
  });
});
