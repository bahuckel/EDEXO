// @vitest-environment jsdom
/**
 * The d3d11 tab's position arrows (src/client/launcher/hudCockpitTab.js): one at each end of every position slider, for
 * the picked slot, a step of 0.01 each (a degree for the angles). The main process is electron/hudCockpit.cjs's own
 * check of the settings, answering a little later, as the real one does.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { cleanCockpitSettings } = createRequire(import.meta.url)("../electron/hudCockpit.cjs") as {
  cleanCockpitSettings: (patch: Record<string, unknown>, base?: unknown) => { slots: Record<string, unknown>[] };
};
const ANSWER_MS = 40;
let settings: ReturnType<typeof cleanCockpitSettings>;
let sent: Record<string, unknown>[];

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** The arrow left (-1) or right (1) of a slider. */
const arrow = (id: string, way: -1 | 1) => {
  const input = el(id);
  return (way < 0 ? input.previousElementSibling : input.nextElementSibling) as HTMLButtonElement;
};
const press = (b: HTMLElement) => b.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
const release = (b: HTMLElement) => {
  b.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
  b.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, detail: 1 }));
};
const click = (b: HTMLElement) => {
  press(b);
  release(b);
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  localStorage.setItem("edexoOverlayTab", "d3d11");
  const page = new DOMParser().parseFromString(readFileSync(resolve("src/client/launcher.html"), "utf8"), "text/html");
  document.body.replaceChildren(document.importNode(page.getElementById("overlayPickModal")!, true));
  settings = cleanCockpitSettings({ enabled: true, slotMode: true, addSlot: true });
  settings = cleanCockpitSettings({ slot: 1, x: 0.3, y: 0.01, width: 0.15, depth: -0.62, tiltMode: "rotate", yaw: -13, edit: 0 }, settings);
  sent = [];
  Object.assign(window, {
    edexoElectron: {
      getCockpitHud: async () => ({ ...settings, file: "edexo_hud.ini", fileFound: true }),
      setCockpitHud: async (patch: Record<string, unknown>) => {
        sent.push(patch);
        settings = cleanCockpitSettings(patch, settings);
        const answer = { ok: true, settings };
        await new Promise((r) => setTimeout(r, ANSWER_MS));
        return answer;
      },
    },
  });
  // @ts-expect-error a launcher script, plain JavaScript without a declaration file
  const tab = (await import("../src/client/launcher/hudCockpitTab.js")) as { start: () => void };
  tab.start();
  await vi.advanceTimersByTimeAsync(500);
  sent = [];
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  Reflect.deleteProperty(window, "edexoElectron");
});

describe("the arrows of the cockpit HUD's position", () => {
  it("stand at both ends of every position slider, and at no other", () => {
    for (const id of ["ckX", "ckY", "ckWidth", "ckHeight", "ckDepth", "ckTilt", "ckSlant", "ckPitch", "ckYaw", "ckRoll"]) {
      expect(arrow(id, -1).className).toBe("ck-arrow");
      expect(arrow(id, 1).className).toBe("ck-arrow ck-arrow--more");
    }
    expect(document.querySelectorAll(".ck-arrow")).toHaveLength(20);
    expect(arrow("ckX", -1).getAttribute("aria-label")).toBe("Left / right: −0.01");
    expect(arrow("ckYaw", 1).getAttribute("aria-label")).toBe("Yaw: +1°");
  });

  it("move the picked slot by 0.01, an angle by a degree", async () => {
    click(arrow("ckX", 1));
    expect(el("ckXOut").textContent).toBe("0.31"); // at once
    click(arrow("ckY", -1));
    click(arrow("ckDepth", -1));
    click(arrow("ckYaw", 1));
    await vi.advanceTimersByTimeAsync(400);
    expect(settings.slots[0]).toMatchObject({ x: 0.31, y: 0, depth: -0.63, yaw: -12 });
    expect(sent.every((p) => p.slot === 1)).toBe(true);
    const other = settings.slots[1]!.x as number;
    (document.querySelectorAll("#ckSlotBar button")[1] as HTMLButtonElement).click();
    click(arrow("ckX", -1));
    await vi.advanceTimersByTimeAsync(400);
    expect(settings.slots[1]!.x).toBeCloseTo(other - 0.01, 6);
    expect(settings.slots[0]!.x).toBe(0.31);
  });

  it("count every quick click, also while an earlier one is still being answered", async () => {
    for (let i = 0; i < 12; ++i) {
      click(arrow("ckWidth", 1));
      await vi.advanceTimersByTimeAsync(50); // the answers come in between
    }
    await vi.advanceTimersByTimeAsync(400);
    expect(settings.slots[0]!.width).toBe(0.27);
    expect(el("ckWidthOut").textContent).toBe("0.27");
  });

  it("go on while held down, the HUD moving along, and stop when let go", async () => {
    press(arrow("ckX", 1));
    await vi.advanceTimersByTimeAsync(400 + 60 * 9);
    expect(sent.length).toBeGreaterThan(2);
    release(arrow("ckX", 1));
    await vi.advanceTimersByTimeAsync(2000);
    expect(settings.slots[0]!.x).toBe(0.41); // the press and ten more
    expect(el<HTMLInputElement>("ckX").value).toBe("0.41");
  });

  it("stop at the slider's ends; the keyboard's click counts too", async () => {
    settings = cleanCockpitSettings({ slot: 1, x: 2.99 }, settings);
    el("ovTabD3d").click();
    await vi.advanceTimersByTimeAsync(400);
    for (let i = 0; i < 3; ++i) arrow("ckX", 1).click(); // detail 0, as Enter and Space make it
    await vi.advanceTimersByTimeAsync(400);
    expect(settings.slots[0]!.x).toBe(3);
  });

  it("the slot goes behind the game's HUD, and back", async () => {
    el("ckBehind").click();
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toEqual([{ slot: 1, behind: true }]);
    expect(settings.slots.map((s) => s.behind)).toEqual([true, false]);
    el("ckBehind").click();
    await vi.advanceTimersByTimeAsync(100);
    expect(settings.slots[0]!.behind).toBe(false);
  });
});
