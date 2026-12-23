/**
 * @vitest-environment jsdom
 *
 * The clicked body's details beside the Scan route (client/scanRoute/ScanRouteBodyPanel.tsx): asked for by its system
 * and number, said as the System map says them, and read again while the panel shows.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScanRouteBodyPanel } from "../src/client/scanRoute/ScanRouteBodyPanel";
import { ScanRouteFacts } from "../src/client/scanRoute/ScanRouteFacts";
import type { ScanRouteBodyDTO } from "../src/shared/dto/routeSystem";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const body = (id: number, extra: Partial<ScanRouteBodyDTO> = {}) =>
  ({ id, short: `A ${id}`, cls: "Icy body", tag: null, fssCr: 500, dssCr: 2000, mapped: false, bioSignals: 2, bioCr: 9_990_000, codexNew: 1, codexFirst: 0, others: true, ...extra }) as unknown as ScanRouteBodyDTO;
const detail = (id: number, extra: object = {}) => ({
  bodyId: id, bodyName: `A ${id}`, bodyKey: `42:${id}`, isStar: false, planetClass: "Sudarsky class II gas giant", exoMatchSummaries: [], bioBodyKey: null, ...extra,
});

let host: HTMLElement;
let root: Root;
let answer: (url: URL) => { status?: number; json: unknown };
const asked: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  asked.length = 0;
  // jsdom lays nothing out: the panel counts as showing.
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
  vi.stubGlobal("fetch", async (u: string) => {
    asked.push(u);
    const a = answer(new URL(u, "http://x"));
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200, headers: { "Content-Type": "application/json" } });
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const show = (b: ScanRouteBodyDTO, more: Partial<Parameters<typeof ScanRouteBodyPanel>[0]> = {}) =>
  act(async () => {
    root.render(<ScanRouteBodyPanel addr="42" name="Test A" body={b} onClose={() => undefined} {...more} />);
    await vi.advanceTimersByTimeAsync(10);
  });
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("the clicked body's details beside the scan route", () => {
  it("ask for the body in the system shown, and say what the map says, a giant's cloud colours with it", async () => {
    answer = () => ({ json: { detail: detail(3, { giantColours: Array(7).fill([10, 20, 30]) }) } });
    await show(body(3));
    expect(asked).toEqual(["/api/scan-route/body?addr=42&name=Test+A&body=3"]);
    expect(host.querySelector(".body-detail-title")!.textContent).toBe("A 3");
    expect(host.querySelectorAll(".giant-colours__swatch")).toHaveLength(7);
    expect(host.querySelector(".scan-route__detail-head")!.textContent).toContain("2 bio 9.99 M · CODEX ×1 · not scanned by you");
  });

  it("follow what comes in while they show, and keep what is there through a failed reading", async () => {
    let colours: number[][] | null = null;
    let status = 200;
    answer = () => ({ status, json: { detail: detail(3, { giantColours: colours }) } });
    await show(body(3));
    expect(host.textContent).toContain("Not read yet");
    colours = Array(7).fill([10, 20, 30]);
    await later(4100);
    expect(host.querySelectorAll(".giant-colours__swatch")).toHaveLength(7);
    status = 500;
    await later(4100);
    expect(host.querySelectorAll(".giant-colours__swatch")).toHaveLength(7);
  });

  it("never show one body's details under another's name", async () => {
    answer = (u) => (u.searchParams.get("body") === "3" ? { json: { detail: detail(3) } } : { status: 500, json: {} });
    await show(body(3));
    await show(body(4));
    expect(host.querySelector(".body-detail-title")).toBeNull();
    expect(host.textContent).toContain("Could not load this body.");
    answer = () => ({ json: { detail: null } });
    await show(body(5));
    expect(host.textContent).toContain("Nothing more is known of this body yet.");
  });

  it("open the body's tab only where it has one, and close", async () => {
    const goTo = vi.fn();
    const close = vi.fn();
    answer = () => ({ json: { detail: detail(3, { bioBodyKey: "42:3", hasExobiology: true }) } });
    await show(body(3), { onClose: close });
    expect(host.querySelector(".system-map-goto")).toBeNull();
    await show(body(3), { onClose: close, bodyTab: goTo });
    act(() => host.querySelector<HTMLElement>(".system-map-goto")!.click());
    expect(goTo).toHaveBeenCalledWith("42:3");
    act(() => host.querySelector<HTMLElement>("[aria-label=\"Close the body's details\"]")!.click());
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("a body's facts over the view", () => {
  it("carry its values, and nothing it has none of", () => {
    act(() => root.render(<ScanRouteFacts body={body(1, { tag: "Water world", bioSignals: null, codexNew: 0, others: false, mapped: true } as never)} />));
    expect(host.textContent).toBe("A 1 Water worldScan 500 · Mapped 2,000 · mapped");
  });
});
