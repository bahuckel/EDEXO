// @vitest-environment jsdom
/**
 * The route being flown on the galaxy map with every drawer closed: a re-plot, an arrival or a stop from the HUD is
 * drawn while the map is in front, or as it comes back; once, also with a drawer open. And the chosen stop is still
 * that star on the new route, or no longer chosen.
 */
import { act, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NeutronMark } from "../src/client/galaxy3d/neutronMarks";
import { answerWith, screen, settle, type Screen } from "./helpers/screen";

const server = vi.hoisted(() => ({ live: new Set<() => void>() }));
vi.mock("../src/client/serverChanges", () => ({
  onServerChange: (topic: string, fn: () => void) => {
    if (topic !== "neutron-live") return () => {};
    server.live.add(fn);
    return () => void server.live.delete(fn);
  },
}));

const mark = (name: string, x: number): NeutronMark => ({ name, x, y: 0, z: 0, kind: "neutron", jumps: 1, boosted: 0 });
const ROUTE = [mark("Start", 0), mark("PSR A", 100), mark("PSR B", 200), mark("End", 300)];
const REPLOT = [mark("Start", 50), mark("PSR C", 150), mark("PSR A", 100), mark("End", 300)];

const JOB = "6418B058-0000-4000-8000-000000000001";

let s: Screen;
let spansh: unknown;
let live: { active: boolean; view: object | null; hops: NeutronMark[] | null; version: number };
/** Every line the map was given, as the names of its stops. */
let drawn: string[][];
const engine = { current: { selected: null as unknown, select: vi.fn(), setPathLine: vi.fn(), setMarkers: vi.fn() } };

beforeEach(async () => {
  // What was seen of the route is kept for the window: each test starts with a new one.
  vi.resetModules();
  server.live.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); // prettier-ignore
  engine.current = { selected: null, select: vi.fn(), setPathLine: vi.fn(), setMarkers: vi.fn() };
  live = { active: false, view: null, hops: null, version: 1 };
  drawn = [];
  answerWith((url, init) => {
    if (url.startsWith("/api/spansh-route/saved")) return { routes: [] };
    if (url.startsWith("/api/spansh-route")) return { state: "ok", route: spansh };
    if (url !== "/api/neutron/live") return url.startsWith("/api/neutron/status") ? { present: true, ship: null } : {};
    if (init?.method === "POST") live = { active: false, view: null, hops: null, version: live.version + 1 };
    return live;
  });
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

async function map() {
  const { useFlownRoute } = await import("../src/client/galaxyMap/useFlownRoute");
  const { useNeutronOverlay } = await import("../src/client/galaxyMap/useDrawerOverlays");
  const { NeutronDrawer } = await import("../src/client/NeutronDrawer");
  const { SpanshRouteDrawer } = await import("../src/client/galaxy3d/SpanshRouteDrawer");
  return function Map_({ inFront = true, drawer }: { inFront?: boolean; drawer?: "neutron" | "spansh" }) {
    const [hops, setHops] = useState<NeutronMark[]>([]);
    const give = (marks: NeutronMark[]) => {
      drawn.push(marks.map((m) => m.name));
      setHops(marks);
    };
    const [draw] = useState(() => give);
    useFlownRoute({ inFront, setNeutronHops: draw as never });
    useNeutronOverlay({ engine: engine as never, neutronHops: hops, stats: null });
    const Open = drawer === "spansh" ? SpanshRouteDrawer : NeutronDrawer;
    return drawer ? <Open onRoute={draw} onFocus={() => {}} /> : null;
  };
}
const names = (marks: NeutronMark[]) => marks.map((m) => m.name);
const change = async (next: Partial<typeof live>) => {
  live = { ...live, ...next, version: live.version + 1 };
  act(() => [...server.live].forEach((f) => f()));
  await settle();
};
const fly = (hops: NeutronMark[]) => change({ active: true, hops });
const stop = () => change({ active: false, hops: null });

describe("the flown route's line with the drawer closed", () => {
  it("follows a re-plot, and goes when the route ends", async () => {
    const Map_ = await map();
    await s.show(<Map_ />);
    await fly(ROUTE);
    await fly(REPLOT);
    await stop();
    expect(drawn).toEqual([names(ROUTE), names(REPLOT), []]);
  });

  it("is right as the map comes back from behind another tab", async () => {
    const Map_ = await map();
    await s.show(<Map_ />);
    await fly(ROUTE);
    await s.show(<Map_ inFront={false} />);
    await fly(REPLOT);
    expect(drawn.at(-1)).toEqual(names(ROUTE));
    await s.show(<Map_ />);
    expect(drawn.at(-1)).toEqual(names(REPLOT));
  });

  it("is drawn once for a change with the Neutron drawer open too", async () => {
    const Map_ = await map();
    await s.show(<Map_ drawer="neutron" />);
    await fly(ROUTE);
    await fly(REPLOT);
    expect(drawn).toEqual([names(ROUTE), names(REPLOT)]);
  });

  it("leaves the line of a Spansh route read meanwhile when the flown one is stopped", async () => {
    const stopAt = (name: string, x: number) => ({ name, id64: null, x, y: 0, z: 0, jumps: 1, neutron: false, refuel: false, inject: false, valueCr: 0, bodies: [] });
    spansh = { job: JOB, kind: "neutron", from: "North", to: "South", rangeLy: 60, boost: 6, stops: [stopAt("North", 0), stopAt("South", 90)], totalJumps: 1, totalValueCr: 0, url: "" };
    const Map_ = await map();
    await s.show(<Map_ drawer="spansh" />);
    await change({ active: true, hops: ROUTE, view: { at: 1, total: 4, next: "PSR A", destination: "End", replanning: false, progress: { jump: 1, jumps: 3, dest: 0, dests: 1, stop: 1, stops: 3 } } });
    const link = s.host.querySelector<HTMLInputElement>('input[aria-label="Spansh link"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(link, JOB);
      link.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await s.click(s.button("Read from Spansh"));
    await s.click(s.button("■ Stop flying this route"));
    act(() => [...server.live].forEach((f) => f()));
    await settle();
    expect(drawn.at(-1)).toEqual(["North", "South"]);
  });

  it("does not come back when an older answer is late", async () => {
    const Map_ = await map();
    await s.show(<Map_ />);
    const waiting: (() => void)[] = [];
    vi.stubGlobal("fetch", () => {
      const now = JSON.stringify(live);
      return new Promise<Response>((r) => waiting.push(() => r(new Response(now))));
    });
    await fly(ROUTE);
    await stop();
    waiting[1]!();
    await settle();
    waiting[0]!();
    await settle();
    expect(drawn.at(-1)).toEqual([]);
  });
});

describe("the chosen stop after a re-plot", () => {
  const choose = async (id: string, x: number) => {
    const Map_ = await map();
    await s.show(<Map_ />);
    await fly(ROUTE);
    const chosen = { kind: "marker", layer: "neutron", id, x, y: 0, z: 0 };
    engine.current.selected = chosen;
    await fly(REPLOT);
    return chosen;
  };
  it("is the same star at its new place on the route", async () => {
    const chosen = await choose("1", 100);
    expect(engine.current.select).toHaveBeenCalledExactlyOnceWith({ ...chosen, id: "2" });
  });
  it("is let go when the new route does not pass it", async () => {
    await choose("2", 200);
    expect(engine.current.select).toHaveBeenCalledExactlyOnceWith(null);
  });
  it("is left alone when it kept its place", async () => {
    await choose("3", 300);
    expect(engine.current.select).not.toHaveBeenCalled();
  });
});
