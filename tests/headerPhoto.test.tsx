/**
 * @vitest-environment jsdom
 *
 * The camera on the header's picture (src/client/headerArt/HeaderPhoto.tsx): there while there is a landscape, and it
 * pictures the place on show at the moment its sky stands at.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const s = vi.hoisted(() => ({ mode: "turning", motion: "full", drawn: [] as unknown[][], saved: [] as unknown[][], fail: false }));
vi.mock("../src/client/headerArt/mode", () => ({ useHeaderArtMode: () => s.mode, useHeaderArtColours: () => "scheme" }));
vi.mock("../src/client/motionCore", () => ({ motionLevel: () => s.motion }));
vi.mock("../src/client/headerArt/photo", () => ({
  PHOTO: { scale: 2 },
  landscapePhoto: async (...a: unknown[]) => {
    s.drawn.push(a);
    if (s.fail) throw new Error("no canvas");
    return "canvas";
  },
}));
vi.mock("../src/client/panelSnapshot", async (orig) => ({
  ...(await orig<typeof import("../src/client/panelSnapshot")>()),
  brandedPicture: async (...a: unknown[]) => a,
  copyOrSave: async (...a: unknown[]) => (s.saved.push(a), "saved"),
}));
const { HeaderPhoto } = await import("../src/client/headerArt/HeaderPhoto");
const { UiFeedbackProvider } = await import("../src/client/ui/feedback");

let host: HTMLElement;
let root: Root;
const place = { system: "Somewhere", bodyKey: "1", planetClass: "Rocky body", plants: "tussock/divisa:Yellow" };
const show = () => act(async () => root.render(<UiFeedbackProvider><header className="top"><HeaderPhoto {...place} /></header></UiFeedbackProvider>));
const button = () => host.querySelector<HTMLButtonElement>("button.header-photo");
const click = async (shiftKey = false) => {
  await act(async () => void button()!.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey })));
  await act(async () => vi.waitFor(() => expect(button()!.disabled).toBe(false)));
};

beforeEach(() => {
  Object.assign(s, { mode: "turning", motion: "full", drawn: [], saved: [], fail: false });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("is there for a landscape only: not over the calm stars, nor without a picture", async () => {
  for (const [mode, there] of [["turning", true], ["still", true], ["calm", false], ["off", false]] as const) {
    s.mode = mode;
    await show();
    expect(!!button(), mode).toBe(there);
  }
});

it("pictures the place on show in its colours, and saves it with Shift", async () => {
  await show();
  await click(true);
  const [of, colours, turn, header] = s.drawn[0]!;
  expect([of, colours, header]).toEqual([place, "scheme", host.querySelector(".top")]);
  expect(turn).toBeGreaterThan(0);
  const [picture, name, save] = s.saved[0]!;
  expect((picture as unknown[]).slice(0, 2)).toEqual(["canvas", 2]);
  expect(name).toMatch(/^EDEXO-landscape-\d{8}-\d{4}\.png$/);
  expect(save).toBe(true);
});

it("takes the sky where it stands while nothing turns", async () => {
  s.motion = "reduced";
  await show();
  await click();
  s.motion = "full";
  s.mode = "still";
  await show();
  await click();
  expect(s.drawn.map((d) => d[2])).toEqual([0, 0]);
  expect(s.saved.map((d) => d[2])).toEqual([false, false]);
});

it("says so when it could not be drawn, and can be tried again", async () => {
  s.fail = true;
  await show();
  await click();
  expect(document.body.textContent).toContain("Snapshot failed: no canvas");
  expect(s.saved).toEqual([]);
  expect(button()!.disabled).toBe(false);
});
