// @vitest-environment jsdom
/**
 * SLEF and EDSY links the browser would not copy (Fable review 2026-12-15, by the reader): on an iPhone the copy runs
 * after the fetch, outside the tap, Safari may refuse it, and the text was thrown away. It stays on screen, selected,
 * to copy by hand.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseBuilds } from "../src/client/engineering/planImport";
import type { SavedBuild } from "../src/client/engineering/shipBuilds";
import { BuildExport, ShipExport } from "../src/client/engineering/ShipExport";
import { click, engData, mount, stubFetch } from "./helpers/engFixture";

let view: ReturnType<typeof mount>;
let ok = true;

beforeEach(() => {
  ok = true;
  stubFetch(() => (ok ? { body: { slef: '[{"header":{}}]', edsyUrl: "https://edsy.org/#/I=x", ships: 1 } } : { status: 404, body: { error: "No ship with known modules by that id (board it once)." } }));
  // Plain HTTP on the phone: no Clipboard API, and the old copy refused.
  Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
  document.execCommand = vi.fn(() => false);
  view = mount();
});

afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
});

const button = (name: string) => [...view.host.querySelectorAll("button")].find((b) => b.textContent === name);

describe("a copy the browser refused", () => {
  it("leaves the text on screen, selected, to copy by hand", async () => {
    view.render(<ShipExport shipId={7} />);
    await click(button("Copy SLEF"));
    expect(view.host.querySelector("[role=status]")?.textContent).toBe("The browser refused to copy. Copy it from the box:");
    const box = view.host.querySelector("textarea")!;
    expect(box.value).toBe('[{"header":{}}]');
    expect(box.readOnly).toBe(true);
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, box.value.length]);
    await click(button("Copy EDSY link"));
    expect(view.host.querySelector("textarea")!.value).toBe("https://edsy.org/#/I=x");
  });

  it("shows no box when there was nothing to copy", async () => {
    ok = false;
    view.render(<ShipExport shipId={7} />);
    await click(button("Copy SLEF"));
    expect(view.host.querySelector("[role=status]")?.textContent).toBe("No ship with known modules by that id (board it once).");
    expect(view.host.querySelector("textarea")).toBeNull();
  });
});

describe("open in EDSY and Coriolis", () => {
  const links = () => Object.fromEntries([...view.host.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]));

  it("for an owned ship", () => {
    view.render(<ShipExport shipId={7} />);
    expect(links()).toEqual({ "Open in EDSY": "/api/engineering/ship-link?ship=7", "Open in Coriolis": "/api/engineering/ship-link?ship=7&site=coriolis" });
  });

  const text = JSON.stringify([
    {
      header: { appName: "Coriolis" },
      data: { Ship: "mandalay", ShipName: "", Modules: [{ Slot: "MainEngines", Item: "int_engine_size5_class5", On: false, Priority: 3 }] },
    },
  ]);
  /** Saved before the priorities were read: only its text has them. */
  const saved = async (): Promise<SavedBuild> => {
    const build = (await parseBuilds(text)).builds[0]!;
    return { id: "b1", build: { ...build, name: "Named", modules: build.modules.map(({ priority: _p, ...m }) => m) }, source: "Coriolis", text, pick: 0, planKey: "k", savedAt: "2026-01-01T00:00:00Z" };
  };
  const later = () => new Promise((r) => setTimeout(r, 30));

  it("for a saved build, sent to the server first", async () => {
    const calls = stubFetch((url) => (url.endsWith("/build-link") ? { body: { id: "abc", slef: "[1]", edsyUrl: "https://edsy.org/#/I=y" } } : { status: 404, body: {} }));
    view.render(<BuildExport data={engData()} saved={await saved()} />);
    expect(links()).toEqual({});
    expect(button("Open in Coriolis")!.disabled).toBe(true);
    await later();
    expect(links()).toEqual({ "Open in EDSY": "/api/engineering/ship-link?build=abc", "Open in Coriolis": "/api/engineering/ship-link?build=abc&site=coriolis" });
    const sent = JSON.parse(String(calls.find((c) => c.url.endsWith("/build-link"))!.init!.body)) as { loadout: unknown };
    expect(sent.loadout).toEqual({ event: "Loadout", Ship: "mandalay", ShipName: "Named", ShipIdent: "", Modules: [{ Slot: "MainEngines", Item: "int_engine_size5_class5", On: false, Priority: 3 }] });
    await click(button("Copy SLEF"));
    expect(view.host.querySelector("textarea")!.value).toBe("[1]");
    // The whole fleet is the owned ships'.
    expect(button("SLEF, every ship")).toBeUndefined();
  });

  it("says why when the server makes no links", async () => {
    stubFetch((url) => (url.endsWith("/build-link") ? { status: 400, body: { error: "Not a build." } } : { status: 404, body: {} }));
    view.render(<BuildExport data={engData()} saved={await saved()} />);
    await later();
    expect(view.host.querySelector("[role=status]")!.textContent).toBe("No links for this build: Not a build.");
    expect(button("Open in EDSY")!.disabled).toBe(true);
  });
});
