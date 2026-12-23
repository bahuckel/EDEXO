// @vitest-environment jsdom
/**
 * What moves the cockpit HUD (src/client/launcher/hudCockpitTab.js, hudCockpitPad.js), for the picked slot: a joystick for
 * the position and one for the angle, and an arrow at each end of every slider under them. An arrow is a step of 0.01 (a
 * degree for the angles); a joystick's dragged middle goes faster the nearer it is to the edge. The main process is electron/hudCockpit.cjs's own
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
/** An arrow of a joystick. */
const padArrow = (pad: "ckPadPlace" | "ckPadAngle", dir: "up" | "down" | "left" | "right") =>
  el(pad).querySelector<HTMLButtonElement>(`.ck-pad-arrow--${dir}`)!;
/** A joystick's middle: taken at 100,100, dragged `dx`,`dy` px from there (52 px is the edge) and let go. */
const knob = (pad: "ckPadPlace" | "ckPadAngle") => el(pad).querySelector<HTMLButtonElement>(".ck-knob")!;
const pointer = (b: HTMLElement, type: string, dx = 0, dy = 0, buttons = 1) =>
  b.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, buttons, clientX: 100 + dx, clientY: 100 + dy }));
const drag = (b: HTMLElement, dx: number, dy: number) => {
  pointer(b, "pointerdown");
  pointer(b, "pointermove", dx, dy);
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
  it("stand at both ends of every position slider, round both joysticks, and nowhere else", () => {
    for (const id of ["ckWidth", "ckHeight", "ckDepth", "ckRoll"]) {
      expect(arrow(id, -1).className).toBe("ck-arrow");
      expect(arrow(id, 1).className).toBe("ck-arrow ck-arrow--more");
    }
    expect(document.querySelectorAll(".ck-arrow")).toHaveLength(8);
    expect(document.querySelectorAll(".ck-pad-arrow")).toHaveLength(8);
    expect(document.querySelectorAll(".ck-knob")).toHaveLength(2);
    expect(arrow("ckWidth", -1).getAttribute("aria-label")).toBe("Size: −0.01");
    expect(padArrow("ckPadPlace", "left").getAttribute("aria-label")).toBe("Position: left 0.01");
    expect(padArrow("ckPadAngle", "right").getAttribute("aria-label")).toBe("Angle: right 1°");
  });

  it("move the picked slot by 0.01, an angle by a degree", async () => {
    click(padArrow("ckPadPlace", "right"));
    expect(el<HTMLInputElement>("ckX").value).toBe("0.31"); // at once
    click(padArrow("ckPadPlace", "up"));
    click(arrow("ckDepth", -1));
    click(padArrow("ckPadAngle", "right"));
    click(padArrow("ckPadAngle", "down"));
    await vi.advanceTimersByTimeAsync(400);
    expect(settings.slots[0]).toMatchObject({ x: 0.31, y: 0, depth: -0.63, yaw: -12, pitch: 1 });
    expect(sent.every((p) => p.slot === 1)).toBe(true);
    const other = settings.slots[1]!.x as number;
    (document.querySelectorAll("#ckSlotBar button")[1] as HTMLButtonElement).click();
    click(padArrow("ckPadPlace", "left"));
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
    press(padArrow("ckPadPlace", "right"));
    await vi.advanceTimersByTimeAsync(400 + 60 * 9);
    expect(sent.length).toBeGreaterThan(2);
    release(padArrow("ckPadPlace", "right"));
    await vi.advanceTimersByTimeAsync(2000);
    expect(settings.slots[0]!.x).toBe(0.41); // the press and ten more
    expect(el<HTMLInputElement>("ckX").value).toBe("0.41");
  });

  it("stop at the ends; the keyboard's click counts too", async () => {
    settings = cleanCockpitSettings({ slot: 1, x: 2.99 }, settings);
    el("ovTabD3d").click();
    await vi.advanceTimersByTimeAsync(400);
    for (let i = 0; i < 3; ++i) padArrow("ckPadPlace", "right").click(); // detail 0, as Enter and Space make it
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

describe("the joysticks' dragged middle", () => {
  const xy = () => [settings.slots[0]!.x, settings.slots[0]!.y];

  it("moves the slot while it is held, both ways in one change, and stops when let go", async () => {
    const k = knob("ckPadPlace");
    drag(k, 40, -30); // to the edge or nearly
    await vi.advanceTimersByTimeAsync(500);
    expect(el<HTMLInputElement>("ckX").value).not.toBe("0.30");
    expect(sent.length).toBeGreaterThan(3); // along the way, not at the end
    expect(sent.every((p) => p.slot === 1 && "x" in p && "y" in p)).toBe(true);
    pointer(k, "pointerup", 40, -30, 0);
    await vi.advanceTimersByTimeAsync(400);
    const [x, y] = xy();
    expect(x).toBeGreaterThan(0.6);
    expect(y).toBeLessThan(-0.15);
    expect([k.style.transform, k.className]).toEqual(["", "ck-knob"]); // back in the middle
    await vi.advanceTimersByTimeAsync(3000);
    expect(xy()).toEqual([x, y]);
  });

  it("goes faster the nearer it is to the edge, no faster past it, and not at all in the middle", async () => {
    const went = async (dx: number) => {
      const from = settings.slots[0]!.x as number;
      const k = knob("ckPadPlace");
      drag(k, dx, 0);
      await vi.advanceTimersByTimeAsync(500);
      pointer(k, "pointerup", dx, 0, 0);
      await vi.advanceTimersByTimeAsync(400);
      return Math.round(((settings.slots[0]!.x as number) - from) * 100) / 100;
    };
    expect(await went(4)).toBe(0);
    const [slow, half, edge] = [await went(14), await went(26), await went(52)];
    expect(slow).toBeGreaterThan(0);
    expect(half).toBeGreaterThan(slow * 3);
    expect(edge).toBeGreaterThan(half * 3);
    expect(edge).toBeCloseTo(0.6, 1); // 1.2 a second
    expect(await went(-500)).toBeCloseTo(-edge, 6);
  });

  it("turns the HUD: yaw and pitch in 3D rotate, left and right only for the swing and the slant", async () => {
    const hold = async (dx: number, dy: number) => {
      const k = knob("ckPadAngle");
      drag(k, dx, dy);
      await vi.advanceTimersByTimeAsync(500);
      pointer(k, "pointerup", dx, dy, 0);
      await vi.advanceTimersByTimeAsync(400);
      return settings.slots[0]!;
    };
    let s = await hold(37, 37);
    expect(s.yaw).toBeGreaterThan(0);
    expect(s.pitch).toBeGreaterThan(10);
    const { yaw, pitch } = s;
    for (const [mode, key] of [["turn", "tilt"], ["slant", "slant"]] as const) {
      el<HTMLSelectElement>("ckTiltMode").value = mode;
      el("ckTiltMode").dispatchEvent(new Event("change"));
      await vi.advanceTimersByTimeAsync(400);
      expect(el("ckPadAngle").classList.contains("ck-pad--sideways")).toBe(true);
      s = await hold(-52, 30);
      expect(s[key]).toBeLessThan(-10);
      expect([s.yaw, s.pitch]).toEqual([yaw, pitch]);
    }
  });

  it.each([
    ["the pointer let go where the page did not hear it", (k: HTMLElement) => pointer(k, "pointermove", 52, 0, 0)],
    ["another window came in front", () => window.dispatchEvent(new Event("blur"))],
    ["the pointer was taken away", (k: HTMLElement) => pointer(k, "pointercancel")],
  ])("never runs off by itself: %s", async (_name, end) => {
    drag(knob("ckPadPlace"), 52, 0);
    await vi.advanceTimersByTimeAsync(200);
    end(knob("ckPadPlace"));
    await vi.advanceTimersByTimeAsync(400);
    const x = settings.slots[0]!.x;
    await vi.advanceTimersByTimeAsync(2000);
    expect(settings.slots[0]!.x).toBe(x);
  });

  it("takes a typed value too, within its ends", async () => {
    const x = el<HTMLInputElement>("ckX");
    const type = async (v: string) => {
      x.value = v;
      x.dispatchEvent(new Event("change"));
      await vi.advanceTimersByTimeAsync(400);
      return [x.value, settings.slots[0]!.x];
    };
    expect(await type("1.2")).toEqual(["1.20", 1.2]);
    expect(await type("99")).toEqual(["3.00", 3]);
    expect(await type("")).toEqual(["3.00", 3]);
  });
});
