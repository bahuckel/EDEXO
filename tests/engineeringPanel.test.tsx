// @vitest-environment jsdom
/**
 * The module panel as rolls land and views change (Fable review 2026-12-15, by the reader; 2026-12-13 R4): "Take it to"
 * stayed on a disabled "G4 (done)" after the roll that finished G4; a click on a material opened Inventory and the way
 * back had forgotten the module; and picking the same module again after scrolling away did not bring its panel back.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BlueprintPanel } from "../src/client/engineering/ModulesView";
import { EngineeringScreen } from "../src/client/engineering/EngineeringScreen";
import { click, engData, engModule, engReply, engShip, mount, settle, stubFetch } from "./helpers/engFixture";

const data = engData();
let view: ReturnType<typeof mount>;

beforeEach(() => {
  view = mount();
  localStorage.clear();
});

afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const grade = () => (view.host.querySelector("select[aria-label='Up to grade']") as HTMLSelectElement).value;

describe("the module panel follows a roll", () => {
  it("moves on from a grade the roll finished, and stays on a grade picked further up", () => {
    const panel = (fromGrade: number, quality: number) => (
      <BlueprintPanel key="FSD_LongRange" data={data} reply={engReply()} mtype="cfsd" blueprint="FSD_LongRange" fromGrade={fromGrade} quality={quality} onMaterial={() => {}} />
    );
    view.render(panel(3, 1));
    expect(grade()).toBe("4");
    // The first roll of G4 lands: G4 a fifth done, its rest is the next step.
    view.render(panel(4, 0.2));
    expect(grade()).toBe("4");
    // G4 done: the panel offers G5, not a disabled "G4 (done)".
    view.render(panel(4, 1));
    expect(grade()).toBe("5");
    expect(view.host.textContent).toContain("Rolls: G5");
  });
});

describe("the commander's state that cannot be read", () => {
  it("leaves the ship on screen, and is asked for again by itself", async () => {
    vi.useFakeTimers();
    const reply = engReply();
    reply.state.ships["7"] = engShip(7, [engModule({ level: 3, quality: 1 })]);
    reply.state.currentShipId = 7;
    let up = true;
    const calls = stubFetch((url) => {
      if (url === "/api/engineering/data") return { body: data };
      if (url === "/api/engineering/list") return { body: { items: [] } };
      if (url === "/api/engineering") return up ? { body: reply } : { status: 503, body: {} };
      return { body: {} };
    });
    const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    const asked = () => calls.filter((c) => c.url === "/api/engineering").length;
    const ship = () => view.host.querySelector(".eng-modrow--ship");
    try {
      view.render(<EngineeringScreen rev={1} onClose={() => {}} />);
      await wait(10);
      expect(ship()).not.toBeNull();
      up = false;
      view.render(<EngineeringScreen rev={2} onClose={() => {}} />);
      await wait(1_000);
      expect(asked()).toBe(2);
      expect(ship()).not.toBeNull();
      up = true;
      await wait(10_000);
      // Once more, and then no longer: it was answered.
      expect(asked()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the picked module on the way back from Inventory", () => {
  it("is still open", async () => {
    const reply = engReply();
    const ship = engShip(7, [engModule({ level: 3, quality: 1 })]);
    reply.state.ships["7"] = ship;
    reply.state.currentShipId = 7;
    stubFetch((url) => {
      if (url === "/api/engineering/data") return { body: data };
      if (url === "/api/engineering/list") return { body: { items: [] } };
      if (url === "/api/engineering") return { body: reply };
      return { body: {} };
    });
    view.render(<EngineeringScreen rev={1} onClose={() => {}} />);
    await settle();
    await click([...view.host.querySelectorAll(".eng-modrow--ship")].find((b) => b.textContent?.includes("FSD")));
    expect(view.host.querySelector(".eng-detail h3")?.textContent).toBe("FSD 5A");
    // A material in the panel: Inventory opens on it.
    await click(view.host.querySelector(".eng-ingr .eng-link"));
    expect(view.host.querySelector(".eng-detail h3")).toBeNull();
    await click([...view.host.querySelectorAll("[role=tab]")].find((t) => t.textContent === "Modules"));
    expect(view.host.querySelector(".eng-detail h3")?.textContent).toBe("FSD 5A");
  });
});

describe("picking the same module again", () => {
  it("brings its panel back into view each time", async () => {
    const reply = engReply();
    const ship = engShip(7, [engModule({ level: 3, quality: 1 })]);
    reply.state.ships["7"] = ship;
    reply.state.currentShipId = 7;
    stubFetch((url) => {
      if (url === "/api/engineering/data") return { body: data };
      if (url === "/api/engineering/list") return { body: { items: [] } };
      if (url === "/api/engineering") return { body: reply };
      return { body: {} };
    });
    // The panel under the list and below the window's edge (a narrow window).
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 2000, bottom: 2400, left: 0, right: 400, width: 400, height: 400, x: 0, y: 2000, toJSON: () => ({}) } as DOMRect);
    view.render(<EngineeringScreen rev={1} onClose={() => {}} />);
    await settle();
    const fsd = () => [...view.host.querySelectorAll(".eng-modrow--ship")].find((b) => b.textContent?.includes("FSD"));
    await click(fsd());
    await click(fsd());
    expect(scrolled).toHaveBeenCalledTimes(2);
  });
});
