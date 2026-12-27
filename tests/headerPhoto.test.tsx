/**
 * @vitest-environment jsdom
 *
 * The menu on a right-click on the header's picture (src/client/headerArt/HeaderPhoto.tsx): there while there is a
 * landscape and only where nothing lies over it; it pictures the place on show at the moment its sky stands at.
 */
import { act, useRef } from "react";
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
function Header() {
  const ref = useRef<HTMLElement | null>(null);
  return (
    <header className="top" ref={ref}>
      <HeaderPhoto {...place} header={ref} />
      <div id="free">
        <button id="bell">!</button>
        <div id="card" style={{ border: "1px solid red" }}><i id="in-card" /></div>
        <span id="name">CMDR Somebody</span>
        <ul id="list" style={{ position: "absolute" }}><li id="in-list" /></ul>
      </div>
    </header>
  );
}
const show = () => act(async () => root.render(<UiFeedbackProvider><Header /></UiFeedbackProvider>));
/** A right-click there; whether the app took it. */
const rightClick = async (id: string) => {
  const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 30 });
  await act(async () => void host.querySelector(`#${id}`)!.dispatchEvent(ev));
  return ev.defaultPrevented;
};
const entries = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const pick = async (name: string) => {
  await rightClick("free");
  await act(async () => entries().find((b) => b.textContent!.startsWith(name))!.click());
};
/** Until it is drawn and can be asked for again. */
const ready = () =>
  act(async () =>
    vi.waitFor(async () => {
      await rightClick("free");
      expect(entries()[0]!.disabled).toBe(false);
    }),
  );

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
    expect(await rightClick("free"), mode).toBe(there);
    expect(entries().length, mode).toBe(there ? 2 : 0);
  }
});

it("leaves a right-click on a button, a card, text or a list alone", async () => {
  await show();
  for (const id of ["bell", "card", "in-card", "name", "list", "in-list"]) expect(await rightClick(id), id).toBe(false);
  expect(entries()).toEqual([]);
});

it("closes on Escape without a picture", async () => {
  await show();
  await rightClick("free");
  await act(async () => void entries()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect([entries(), s.drawn]).toEqual([[], []]);
});

it("pictures the place on show in its colours, and saves it", async () => {
  await show();
  await pick("Save");
  await ready();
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
  await pick("Copy");
  await ready();
  s.motion = "full";
  s.mode = "still";
  await show();
  await pick("Copy");
  await ready();
  expect(s.drawn.map((d) => d[2])).toEqual([0, 0]);
  expect(s.saved.map((d) => d[2])).toEqual([false, false]);
});

it("says so when it could not be drawn, and can be tried again", async () => {
  s.fail = true;
  await show();
  await pick("Copy");
  await ready();
  expect(document.body.textContent).toContain("Snapshot failed: no canvas");
  expect(s.saved).toEqual([]);
});
