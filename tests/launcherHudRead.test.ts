// @vitest-environment jsdom
/** The numbers on the game's HUD beside each other in the launcher (client/launcher/hudReadNow.js). */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HudReadDTO } from "../src/shared/types.js";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const NONE = { pitchDeg: null, rollDeg: null, headingDeg: null, latitude: null, longitude: null, altitudeM: null, gravityG: null, distanceLs: null };
const answer = (more: Partial<HudReadDTO> = {}): HudReadDTO => ({ state: "on", dll: NONE, game: NONE, perSecond: 4, readMs: 23.6, ...more });

let asked: string[] = [];
let says: HudReadDTO | null = null;
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  asked = [];
  says = answer();
  const page = new DOMParser().parseFromString(readFileSync(resolve("src/client/launcher.html"), "utf8"), "text/html");
  document.body.replaceChildren(document.importNode(page.getElementById("hudDllReader")!, true), document.importNode(page.getElementById("hudReadBox")!, true));
  // jsdom lays nothing out: shown unless hidden.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (this: HTMLElement) {
    return (this.hidden ? [] : [{}]) as unknown as DOMRectList;
  });
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return says ? { ok: true, json: async () => says } : { ok: false, status: 503 };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
interface Readers {
  start: () => void;
  followHudReader: () => void;
  setCockpitInUse: (on: boolean) => boolean;
  withReadersInUse: (prefs: Record<string, unknown>) => Record<string, unknown>;
}
const readers = () => {
  const name = "hudReadNow"; // a plain script, without types
  return import(`../src/client/launcher/${name}.js`) as Promise<Readers>;
};
const start = async (on: boolean, cockpit = true) => {
  el<HTMLInputElement>("hudDllReader").checked = on;
  const m = await readers();
  m.setCockpitInUse(cockpit);
  m.start();
  await vi.advanceTimersByTimeAsync(10);
};
const row = (name: string) => [...document.querySelectorAll("#hudReadRows tr")].map((tr) => [...tr.children].map((c) => c.textContent)).find((r) => r[0] === name);

describe("the numbers read through the DLL, in the launcher", () => {
  it("are not asked for, nor shown, while the option is off", async () => {
    await start(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked).toEqual([]);
    expect(el("hudReadBox").hidden).toBe(true);
    el("hudDllReader").click();
    await vi.advanceTimersByTimeAsync(900);
    expect(asked.length).toBeGreaterThan(1);
    expect(el("hudReadBox").hidden).toBe(false);
  });

  it("come and go with the option also where a profile or a settings file sets it", async () => {
    await start(false);
    const { followHudReader } = await readers();
    for (const on of [true, false]) {
      el<HTMLInputElement>("hudDllReader").checked = on;
      followHudReader();
      await vi.advanceTimersByTimeAsync(10);
      expect(el("hudReadBox").hidden).toBe(!on);
    }
  });

  it("are read with the cockpit HUD only, and it says so without it", async () => {
    await start(true, false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked).toEqual([]);
    expect(el("hudReadState").textContent).toContain("switch it on above");
    (await readers()).setCockpitInUse(true);
    await vi.advanceTimersByTimeAsync(900);
    expect(asked.length).toBeGreaterThan(1);
    expect(el("hudReadState").textContent).toContain("Read 4 times");
  });

  it("stand beside the game file's", async () => {
    says = answer({
      dll: { ...NONE, pitchDeg: -12.34, headingDeg: 247.4, latitude: -12.3456, altitudeM: 1230, gravityG: 0.21, distanceLs: 1957 },
      game: { ...NONE, headingDeg: 247, latitude: -12.345612, altitudeM: 12345 },
    });
    await start(true);
    expect(row("Pitch")).toEqual(["Pitch", "-12.3°", "–"]);
    expect(row("Heading")).toEqual(["Heading", "247.4°", "247.0°"]);
    expect(row("Latitude")).toEqual(["Latitude", "-12.3456", "-12.3456"]);
    expect(row("Height")).toEqual(["Height", "1,230 m", "12.3 km"]);
    expect(row("Target")).toEqual(["Target", "1,957 ls", "–"]);
    expect(el("hudReadState").textContent).toBe("Read 4 times in the last second, 24 ms each.");
    expect(document.querySelectorAll("#hudReadTable thead th").length).toBe(3);
  });

  it.each([
    ["waiting", "Waiting for the game."],
    ["busy", "Another EDEXO on this PC reads the HUD."],
    ["failed", "Reading stopped."],
  ] as const)("say what is wrong instead: %s", async (state, line) => {
    says = answer({ state });
    await start(true);
    expect(el("hudReadState").textContent).toContain(line);
    expect(el("hudReadTable").hidden).toBe(true);
  });

  it("are not asked for while nobody can see them, and say so when EDEXO does not answer", async () => {
    await start(true);
    const before = asked.length;
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked.length).toBe(before);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    says = null;
    await vi.advanceTimersByTimeAsync(900);
    expect(el("hudReadState").textContent).toBe("EDEXO does not answer.");
  });
});

describe("the readers in use", () => {
  const ticked = { pitchReader: true, distanceReader: true, dllReader: true, radarAlways: true };
  it("are the screen's for the HUD over the game, the DLL's for the cockpit HUD, and never both", async () => {
    const m = await readers();
    expect(m.withReadersInUse(ticked)).toEqual({ ...ticked, dllReader: false });
    expect(m.setCockpitInUse(true)).toBe(true);
    expect(m.setCockpitInUse(true)).toBe(false);
    expect(m.withReadersInUse(ticked)).toEqual({ ...ticked, pitchReader: false, distanceReader: false });
  });

  it("switches nothing on that is not ticked", async () => {
    const m = await readers();
    const none = { pitchReader: false, distanceReader: false, dllReader: false };
    expect(m.withReadersInUse(none)).toEqual(none);
    m.setCockpitInUse(true);
    expect(m.withReadersInUse(none)).toEqual(none);
  });
});
