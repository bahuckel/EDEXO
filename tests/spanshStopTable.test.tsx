/**
 * @vitest-environment jsdom
 *
 * A Spansh route's table with the stars between its stops (galaxy3d/SpanshStopTable.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { BetweenAskDTO } from "../src/shared/dto/neutron";
import type { SpanshRouteDTO, SpanshRouteStopDTO } from "../src/shared/dto/spanshRoute";
import { NeutronHopTable, type LiveStop } from "../src/client/galaxy3d/NeutronHopTable";
import { SpanshStopTable, type SpanshNext } from "../src/client/galaxy3d/SpanshStopTable";

let host: HTMLDivElement;
let root: Root;
let asks: BetweenAskDTO[];
/** False: EDEXO-API switched off, so places without names. */
let named: boolean;
const onToggle = vi.fn();
const onFocus = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  asks = [];
  named = true;
  onToggle.mockClear();
  onFocus.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, o: { body: string }) => {
      const a = JSON.parse(o.body) as BetweenAskDTO;
      asks.push(a);
      const each = (a.to.x - a.from.x) / a.jumps;
      const stops = Array.from({ length: a.jumps - 1 }, (_, i) => ({ name: named ? `${a.to.name} way ${i + 1}` : null, x: a.from.x + each * (i + 1), y: 0, z: 0, ly: each }));
      return { ok: true, json: async () => ({ stops, more: null, asked: named }) };
    }),
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const stop = (name: string, x: number, o: Partial<SpanshRouteStopDTO> = {}): SpanshRouteStopDTO => ({ name, id64: null, x, y: 0, z: 0, jumps: 1, neutron: false, refuel: false, inject: false, valueCr: 0, bodies: [], ...o });
const star = (name: string, x: number, ly: number) => ({ name, x, y: 0, z: 0, ly });
const route = (stops: SpanshRouteStopDTO[], o: Partial<SpanshRouteDTO> = {}): SpanshRouteDTO => ({ job: "J", kind: "neutron", from: null, to: null, rangeLy: 60, stops, totalJumps: 0, totalValueCr: 0, url: "", ...o });
const show = async (r: SpanshRouteDTO, o: { dropped?: number[]; valued?: boolean; next?: SpanshNext; value?: number | null } = {}) => {
  await act(async () => {
    root.render(<SpanshStopTable route={r} dropped={new Set(o.dropped)} valued={o.valued === true} valueOf={() => o.value ?? null} next={o.next ?? null} onToggle={onToggle} onFocus={onFocus} />);
    await new Promise((done) => setTimeout(done, 20));
  });
};
const rows = () => [...host.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => (td.textContent ?? "").replace(/\s+/g, " ").trim()));
const charged = () => [...host.querySelectorAll("tbody tr")].map((tr) => tr.querySelectorAll('[aria-label="Supercharged"]').length);
const note = () => host.querySelector("p")?.textContent ?? "";

/** To a neutron star in three jumps, on in two (the first one supercharged) and in one. */
const PLANNED = route([
  stop("T0", 0, { jumps: 0 }),
  stop("T1", 170, { jumps: 3, neutron: true, way: [star("W1", 55, 55), star("W2", 112, 57)] }),
  stop("T2", 450, { jumps: 2, neutron: true, way: [star("W3", 400, 230)] }),
  stop("T3", 680, { refuel: true }),
]);

describe("a Spansh route's table", () => {
  it("lists Spansh's own stars between the stops, each with how far that jump goes, and asks nobody", async () => {
    await show(PLANNED);
    expect(rows()).toEqual([
      ["0", "T0", ""],
      ["·", "W1", "55.0 ly"],
      ["·", "W2", "57.0 ly"],
      ["", "T1 neutron star", "58.0 ly"],
      ["·", "W3", "230 ly"],
      ["", "T2 neutron star", "50.0 ly"],
      ["", "T3 refuel", "230 ly"],
    ]);
    expect(charged()).toEqual([0, 0, 0, 0, 1, 0, 1]);
    expect(asks).toEqual([]);
    expect(note()).toContain("the systems Spansh planned");
    expect(note()).not.toContain("the next row says");
    expect(host.querySelectorAll("tr.is-between .sys-copy")).toHaveLength(3);
    act(() => host.querySelector<HTMLButtonElement>("tr.is-between .g3d-linkbtn")!.click());
    expect(onFocus).toHaveBeenCalledWith(expect.objectContaining({ name: "W1", x: 55 }));
  });

  it("asks for the stars where Spansh names only the stops, with the route's range and supercharge", async () => {
    const r = route([stop("U0", 0, { jumps: 0, neutron: true }), stop("U1", 460, { jumps: 3 }), stop("U2", 500)], { rangeLy: 70, boost: 6 });
    await show(r);
    expect(asks).toEqual([{ from: { x: 0, y: 0, z: 0 }, to: { name: "U1", x: 460, y: 0, z: 0 }, jumps: 3, boosted: true, rangeLy: 70, boost: 6, scoop: false, inject: null }]);
    expect(rows().map((x) => x[1])).toEqual(["U0 neutron star", "U1 way 1", "U1 way 2", "U1", "U2"]);
    expect(note()).toContain("EDEXO-API knows within the route's range");
    expect(note()).not.toContain("Spansh");
  });

  it("a stop left out has no jump, and the way to the next one starts at the last one flown to", async () => {
    await show(PLANNED, { dropped: [2] });
    const r = rows();
    expect(r.slice(0, 5).map((x) => [x[1], x[2]])).toEqual([["T0", ""], ["W1", "55.0 ly"], ["W2", "57.0 ly"], ["T1 neutron star", "58.0 ly"], ["T2 neutron star", ""]]);
    // 510 ly from T1: a supercharge and five jumps, never one of 510 ly.
    expect(asks.map((a) => [a.from.x, a.to.name, a.jumps, a.boosted])).toEqual([[170, "T3", 6, true]]);
    expect(r.slice(5).map((x) => x[1])).toEqual(["T3 way 1", "T3 way 2", "T3 way 3", "T3 way 4", "T3 way 5", "T3 refuel"]);
    expect(host.textContent).not.toContain("510");
    expect(note()).toContain("Spansh's own systems, and where it names none, ones EDEXO-API knows");
    const box = (name: string) => host.querySelector<HTMLInputElement>(`input[aria-label="Fly to ${name}"]`)!;
    expect([box("T2").checked, box("T3").checked, box("T2").closest("tr")!.className]).toEqual([false, true, "is-dropped"]);
    act(() => box("T2").click());
    expect(onToggle).toHaveBeenCalledWith(2);
  });

  it("keeps the two value columns on every row of an exobiology route", async () => {
    const r = route([stop("V0", 0, { jumps: 0 }), stop("V1", 110, { jumps: 2, valueCr: 9_000_000, bodies: [{ name: "V1 A 1", subtype: null, distanceLs: 1, valueCr: 9_000_000, species: [{ name: "Tussock Capillum", valueCr: 9_000_000 }] }] })], { kind: "exobiology" });
    await show(r, { valued: true, value: 1_000_000 });
    expect(host.querySelectorAll("thead th")).toHaveLength(5);
    expect(rows().map((x) => x.length)).toEqual([5, 5, 5]);
    expect(rows()[1]).toEqual(["·", "V1 way 1", "55.0 ly", "", ""]);
    expect(rows()[2]).toEqual(["", "V1 A 1: Tussock Capillum", "55.0 ly", "9.00 M", "1.00 M ▼"]);
    await show(r, { valued: true, value: null });
    expect(rows()[2]![4]).toBe("…");
  });

  it("while it is flown, marks the next stop and shows the game's own plot to it", async () => {
    await show(PLANNED, { next: { stop: 1, stars: [star("P1", 40, 40), star("P2", 90, 50), star("P3", 140, 50)] } });
    expect(rows().slice(0, 5).map((x) => [x[1], x[2]])).toEqual([["T0", ""], ["P1", "40.0 ly"], ["P2", "50.0 ly"], ["P3", "50.0 ly"], ["T1 · next neutron star", "30.0 ly"]]);
    expect(host.querySelector("tr.is-next")?.textContent).toContain("T1");
    await show(PLANNED, { next: { stop: 1, stars: null } });
    expect(rows()[1]![1]).toBe("W1");
    // Its stars are not asked for while the game's plot has them.
    const r = route([stop("X0", 0, { jumps: 0 }), stop("X1", 110, { jumps: 2 }), stop("X2", 220, { jumps: 2 })]);
    await show(r, { next: { stop: 1, stars: [star("P1", 50, 50)] } });
    expect(asks.map((a) => a.to.name)).toEqual(["X2"]);
  });

  it("marks the jump Spansh counts on an injection for", async () => {
    await show(route([stop("Y0", 0, { jumps: 0, inject: true }), stop("Y1", 110), stop("Y2", 160)], { kind: "plotter", rangeLy: null }));
    expect(rows().map((x) => x[2])).toEqual(["", "110 ly", "50.0 ly"]);
    expect([...host.querySelectorAll("tbody tr")].map((tr) => tr.querySelectorAll(".g3d-neutron-inject").length)).toEqual([0, 1, 0]);
    expect(note()).toBe("");
  });

  it("a fleet carrier's stops have no stars between them", async () => {
    const r = route([stop("Z0", 0, { jumps: 0 }), stop("Z1", 480, { refuel: true }), stop("Z2", 960)], { kind: "carrier", rangeLy: null });
    await show(r);
    expect(rows().map((x) => [x[1], x[2]])).toEqual([["Z0", ""], ["Z1 restock tritium", "480 ly"], ["Z2", "480 ly"]]);
    await show(r, { dropped: [1] });
    expect(rows().at(-1)!.slice(1)).toEqual(["Z2", "2 jumps"]);
    // The ship's own way there, plotted in the game, is not the carrier's.
    await show(r, { next: { stop: 1, stars: [star("P1", 200, 200), star("P2", 400, 200)] } });
    expect(rows().map((x) => x[1])).toEqual(["Z0", "Z1 · next restock tritium", "Z2"]);
    expect(asks).toEqual([]);
  });

  it("with EDEXO-API switched off every stop says how many jumps it is, and they are asked for again next time", async () => {
    named = false;
    const r = route([stop("Q0", 0, { jumps: 0 }), stop("Q1", 110, { jumps: 2 }), stop("Q2", 220, { jumps: 2 })]);
    await show(r);
    expect(rows().map((x) => [x[1], x[2]])).toEqual([["Q0", ""], ["Q1", "2 jumps 110 ly"], ["Q2", "2 jumps 110 ly"]]);
    expect(note()).toContain("the next row says how many jumps it is");
    // From a neutron star: the supercharge is the first of them.
    await show(route([stop("N0", 0, { jumps: 0, neutron: true }), stop("N1", 300, { jumps: 2 })]));
    expect([rows().map((x) => x[2]), charged()]).toEqual([["", "2 jumps 300 ly"], [0, 1]]);
    asks = [];
    await act(async () => root.render(null));
    named = true;
    await show(r);
    expect(rows().map((x) => x[1])).toEqual(["Q0", "Q1 way 1", "Q1", "Q2 way 1", "Q2"]);
    expect(asks).toHaveLength(2);
  });
});

describe("the Neutron drawer, flying a Spansh route", () => {
  it("lists the same stars Spansh planned", async () => {
    const hop = (name: string, x: number, o: Partial<LiveStop> = {}) => ({ name, x, y: 0, z: 0, kind: "neutron", jumps: 1, boosted: 0, refuel: false, rangeLy: 60, ...o }) as LiveStop;
    await act(async () => {
      root.render(<NeutronHopTable hops={[hop("R0", 0, { jumps: 0 }), hop("R1", 170, { jumps: 3, way: [star("W1", 55, 55), star("W2", 112, 57)] }), hop("R2", 280, { jumps: 2 })]} onFocus={onFocus} />);
      await new Promise((done) => setTimeout(done, 20));
    });
    expect(rows().map((x) => x[1])).toEqual(["R0", "W1", "W2", "R1", "R2 way 1", "R2"]);
    expect(asks.map((a) => a.to.name)).toEqual(["R2"]);
    const title = [...host.querySelectorAll("td:nth-child(3) .dim")].at(-1)?.getAttribute("title");
    expect(title).toBe("Planned with 60.0 ly for a normal jump");
  });
});
