/**
 * @vitest-environment jsdom
 *
 * The hop table with a row for every jump (galaxy3d/NeutronHopTable.tsx): "10 782 ly" was read as one jump of 782 ly.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { BetweenAnswerDTO, BetweenAskDTO, BetweenStopDTO } from "../src/shared/dto/neutron";
import { NeutronHopTable, NeutronLiveStops, type LiveStop } from "../src/client/galaxy3d/NeutronHopTable";

let host: HTMLDivElement;
let root: Root;
let asks: BetweenAskDTO[];
let answer: (a: BetweenAskDTO) => BetweenAnswerDTO | "refused" | null;
/** Stars at even places, those of `unnamed` without a name. */
const evenly = (a: BetweenAskDTO, o: { unnamed?: number[]; n?: number } = {}): BetweenStopDTO[] =>
  Array.from({ length: o.n ?? a.jumps - 1 }, (_, i) => {
    const f = (i + 1) / a.jumps;
    return { name: o.unnamed?.includes(i) ? null : `${a.to.name} way ${i + 1}`, x: a.from.x + (a.to.x - a.from.x) * f, y: 0, z: 0, ly: (a.to.x - a.from.x) / a.jumps, ...(i === 0 ? { star: "K", scoop: true } : {}) };
  });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  asks = [];
  answer = (a) => ({ stops: evenly(a), more: null, asked: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, o: { body: string }) => {
      const a = JSON.parse(o.body) as BetweenAskDTO;
      asks.push(a);
      const said = answer(a);
      return said === "refused" ? { ok: false, status: 400 } : { ok: said != null, json: async () => said };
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
const show = async (el: React.ReactNode) => {
  await act(async () => {
    root.render(<>{el}</>);
    await new Promise((r) => setTimeout(r, 20));
  });
};
const rows = () => [...host.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => (td.textContent ?? "").replace(/\s+/g, " ").trim()));
const stop = (name: string, x: number, o: Partial<LiveStop> = {}): LiveStop =>
  ({ name, x, y: 0, z: 0, kind: "neutron", jumps: 1, boosted: 1, refuel: false, jumpsLeft: 9, fsdHealth: 0.98, ...o }) as LiveStop;
const onFocus = () => undefined;

describe("the jumps between two stops", () => {
  it("lists the stars between two stops, each with how far that jump goes", async () => {
    await show(<NeutronHopTable hops={[stop("S1", 0, { jumps: 0, boosted: 0 }), stop("E1", 782, { jumps: 10, boosted: 0, distanceLy: 782, rangeLy: 78.8 })]} onFocus={onFocus} boost={6} />);
    const r = rows();
    expect(r).toHaveLength(11);
    expect(r[1]).toEqual(["·", "E1 way 1 K · scoopable", "78.2 ly", "", ""]);
    expect(r[10]!.slice(0, 3)).toEqual(["1", "E1", "78.2 ly"]);
    expect(host.textContent).not.toContain("782");
    expect(asks).toEqual([{ from: { x: 0, y: 0, z: 0 }, to: { name: "E1", x: 782, y: 0, z: 0 }, jumps: 10, boosted: false, rangeLy: 78.8, boost: 6, scoop: false, inject: null }]);
  });

  it("says the fuel each jump leaves and takes, in tonnes, on every row", async () => {
    const fuel = (left: number, used: number) => ({ fuelT: { left, used, jump: 6.8 } });
    await show(
      <NeutronHopTable
        hops={[
          stop("S3", 0, { jumps: 0, boosted: 0, ...fuel(128, 0) }),
          stop("E3", 140, { jumps: 2, boosted: 0, ...fuel(114.4, 13.6) }),
          stop("F3", 700, { jumps: 3, boosted: 1, ...fuel(95.8, 18.6), second: { ls: 6.2, body: "B" } }),
          stop("G3", 900, { jumps: 9, boosted: 0, scoopOnWay: true, ...fuel(121.2, 0) }),
          stop("H3", 950, { jumpsLeft: 1 }),
          stop("I3", 960),
        ]}
        onFocus={onFocus}
      />,
    );
    const r = rows();
    expect(r.map((x) => x[3])).toEqual(["128.0 t", "121.2 tmax 6.8 t", "114.4 tmax 6.8 t", "109.4 t−5.0 t", "102.6 tmax 6.8 t", "95.8 tmax 6.8 t", ...Array.from({ length: 8 }, () => ""), "121.2 t", "1 jump", "9 jumps"]);
    expect(r[5]![1]).toContain("neutron star B, 6 ls from arrival");
  });

  it("has the rows before their stars are known, and never the whole way as one jump", async () => {
    answer = () => null;
    await show(<NeutronHopTable hops={[stop("S2", 0, { jumps: 0, boosted: 0 }), stop("E2", 300, { jumps: 4, boosted: 0 })]} onFocus={onFocus} />);
    expect(rows().map((r) => r[1])).toEqual(["S2", "…", "…", "…", "E2"]);
    expect(host.textContent).not.toContain("300");
  });

  it("a place where no system is known is no row: its jump counts with the next one, said as two", async () => {
    answer = (a) => ({ stops: evenly(a, { unnamed: a.to.name === "E8" ? [1, 2] : a.to.name === "F8" ? [0] : [0, 1] }), more: null, asked: true });
    const fuel = (left: number, used: number) => ({ fuelT: { left, used, jump: 6 } });
    await show(
      <NeutronHopTable
        hops={[
          stop("S8", 0, { jumps: 0, boosted: 0, ...fuel(100, 0) }),
          stop("E8", 350, { jumps: 5, boosted: 0, rangeLy: 80, ...fuel(75, 25) }),
          stop("F8", 750, { jumps: 2, boosted: 1, ...fuel(64, 11) }),
          stop("G8", 960, { jumps: 3, boosted: 0, inject: { tier: "basic", count: 1 }, ...fuel(46, 18) }),
        ]}
        onFocus={onFocus}
      />,
    );
    expect(rows().map((r) => r.slice(0, 4))).toEqual([
      ["0", "S8", "", "100.0 t"],
      ["·", "E8 way 1 K · scoopable", "70.0 ly", "95.0 tmax 5.0 t"],
      ["·", "E8 way 4", "3 jumps 210 ly", "80.0 tmax 15.0 t"],
      ["1", "E8", "70.0 ly", "75.0 tmax 5.0 t"],
      ["2", "F8", "2 jumps 400 ly", "64.0 tmax 11.0 t"],
      ["3", "G8", "Basic 3 jumps 210 ly", "46.0 tmax 18.0 t"],
    ]);
    expect([...host.querySelectorAll("tbody tr")].map((tr) => !!tr.querySelector(".lucide-zap"))).toEqual([false, false, false, false, true, false]);
    expect(host.querySelectorAll("tr.is-between .sys-copy")).toHaveLength(2);
    const titles = [...host.querySelectorAll("td:nth-child(3) > .dim")].map((e) => e.getAttribute("title"));
    expect(titles[1]).toBe("Planned with 80.0 ly for a normal jump, the range with the fuel aboard at the stop before");
    expect(titles[2]).toContain("Pick E8 in the galaxy map, and the game plots these jumps.");
  });

  it("marks the supercharged jump and the injected ones where they are flown", async () => {
    await show(
      <NeutronHopTable
        hops={[stop("S4", 0, { jumps: 0, boosted: 0 }), stop("E4", 800, { jumps: 4, inject: { tier: "basic", count: 2 } }), stop("F4", 1200), stop("G4", 1300, { boosted: 0, inject: { tier: "premium", count: 1 } })]}
        onFocus={onFocus}
      />,
    );
    const jump = [...host.querySelectorAll("tbody tr")].map((tr) => [!!tr.querySelector(".lucide-zap"), tr.querySelector(".g3d-neutron-inject")?.textContent?.trim() ?? ""]);
    expect(jump).toEqual([
      [false, ""],
      [true, ""],
      [false, "Basic"],
      [false, "Basic"],
      [false, ""],
      [true, ""],
      [false, "Premium"],
    ]);
    expect(asks).toHaveLength(1);
  });

  it("asks for a long stretch part by part, and once only", async () => {
    answer = (a) => (a.jumps === 6 ? { stops: evenly(a, { n: 3 }), more: { ...a, jumps: 3, from: { x: 300, y: 0, z: 0 } }, asked: true } : { stops: evenly(a), more: null, asked: true });
    const hops = [stop("S5", 0, { jumps: 0, boosted: 0 }), stop("E5", 600, { jumps: 6, boosted: 0 })];
    await show(<NeutronHopTable hops={hops} onFocus={onFocus} />);
    expect(rows()).toHaveLength(7);
    expect(rows().every((r) => r[1] !== "…")).toBe(true);
    expect(asks.map((a) => a.jumps)).toEqual([6, 3]);
    await show(null);
    await show(<NeutronHopTable hops={hops} onFocus={onFocus} />);
    expect([asks.length, rows().length]).toEqual([2, 7]);
  });

  it("has each star once where two lists ask for the same stretch at the same time", async () => {
    answer = (a) => {
      const stops = evenly(a, { n: Math.min(3, a.jumps - 1) }).map((s) => ({ name: `at ${Math.round(s.x)}`, x: s.x, y: 0, z: 0, ly: s.ly }));
      return { stops, more: a.jumps > 4 ? { ...a, from: { x: stops.at(-1)!.x, y: 0, z: 0 }, jumps: a.jumps - 3 } : null, asked: true };
    };
    const hops = [stop("S20", 0, { jumps: 0, boosted: 0 }), stop("E20", 700, { jumps: 8, boosted: 0, distanceLy: 700 })];
    const list = <NeutronHopTable hops={hops} onFocus={onFocus} />;
    await show(<>{list}{list}</>);
    const once = ["S20", "at 88", "at 175", "at 263", "at 350", "at 438", "at 525", "at 613", "E20"];
    expect(rows().map((r) => r[1])).toEqual([...once, ...once]);
  });

  it("goes on with the next stretch after one that is turned down", async () => {
    answer = (a) => (a.jumps > 2000 ? "refused" : { stops: evenly(a), more: null, asked: true });
    await show(<NeutronHopTable hops={[stop("S21", 0, { jumps: 0, boosted: 0 }), stop("E21", 22_000, { jumps: 2300, boosted: 0, distanceLy: 22_000 }), stop("F21", 22_140, { jumps: 2, boosted: 0, distanceLy: 140 })]} onFocus={onFocus} />);
    expect(asks.map((a) => a.to.name)).toEqual(["E21", "F21"]);
    expect(rows().at(-2)![1]).toContain("F21 way 1");
  });

  it("asks again the next time when EDEXO-API could not be asked", async () => {
    answer = (a) => ({ stops: evenly(a, { unnamed: [0] }), more: null, asked: false });
    const hops = [stop("S6", 0, { jumps: 0, boosted: 0 }), stop("E6", 100, { jumps: 2, boosted: 0 })];
    await show(<NeutronHopTable hops={hops} onFocus={onFocus} />);
    expect(rows().map((r) => r.slice(1, 3))).toEqual([["S6", ""], ["E6", "2 jumps 100 ly"]]);
    await show(null);
    answer = (a) => ({ stops: evenly(a), more: null, asked: true });
    await show(<NeutronHopTable hops={hops} onFocus={onFocus} />);
    expect([asks.length, rows()[1]![1]]).toEqual([2, "E6 way 1 K · scoopable"]);
  });

  it("shows the game's own plot to the next stop, also with more jumps than planned", async () => {
    const plotted = { hop: 1, stops: [60, 120, 180].map((x, i) => ({ name: `Plot ${i}`, x, y: 0, z: 0, ly: 60 })) };
    await show(<NeutronLiveStops hops={[stop("S7", 0), stop("E7", 240, { jumps: 3, boosted: 0 }), stop("F7", 400, { jumps: 2, boosted: 0 })]} at={0} onFocus={onFocus} plotted={plotted} />);
    expect(rows().map((r) => r[1]!.replace(" · next", ""))).toEqual(["Plot 0", "Plot 1", "Plot 2", "E7", "F7 way 1 K · scoopable", "F7"]);
    expect(rows()[3]![2]).toBe("60.0 ly");
    expect(asks.map((a) => a.to.name)).toEqual(["F7"]);
  });

  it("says which neutron star is known from a plotted route alone", async () => {
    await show(<NeutronHopTable hops={[stop("S8", 0, { jumps: 0, boosted: 0 }), stop("E8", 200, { routeOnly: true }), stop("F8", 400)]} onFocus={onFocus} boost={6} />);
    expect(rows().filter((r) => r[1]!.includes("known from a route")).map((r) => r[0])).toEqual(["1"]);
  });
});
