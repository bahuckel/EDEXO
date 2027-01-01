/**
 * @vitest-environment jsdom
 *
 * The galaxy map's codex gaps list (1.2.19; owner, 2026-10-17): folded until opened, and a click asks for the nearest
 * system IN THAT REGION and flies there.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act, useState } from "react";
import { CodexGapsList } from "../src/client/CodexGapsList";
import { useCodexMode } from "../src/client/galaxyMap/useCodexMode";
import type { CodexMapRegionsDTO } from "../src/shared/dto/codexMap";

/** The server's "this changed": called as it would when the codex grows. */
const server = vi.hoisted(() => ({ changed: new Map<string, Set<() => void>>() }));
vi.mock("../src/client/serverChanges", () => ({
  onServerChange: (topic: string, fn: () => void) => {
    server.changed.set(topic, (server.changed.get(topic) ?? new Set()).add(fn));
    return () => void server.changed.get(topic)!.delete(fn);
  },
}));
const codexGrew = () => act(async () => server.changed.get("codex")?.forEach((fn) => fn()));
/** The commander's codex: what the server's answers below are made from. */
let logged = false;
let down = false;

let host: HTMLDivElement;
let root: Root;
const calls: string[] = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  calls.length = 0;
  logged = down = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      if (down) throw new TypeError("Failed to fetch");
      const gaps = logged ? [] : [{ key: "codex_ent_aleoids_01_w", name: "Aleoida Arcus - Grey", regionSystems: 1, galaxySystems: 1 }];
      const body = url.startsWith("/api/codex/gaps")
        ? { region: "Inner Orion Spur", known: 3, logged: 3 - gaps.length, gaps }
        : url.startsWith("/api/codex/regions")
          ? { source: "", regions: [{ name: "Inner Orion Spur", joinKey: "innerorionspur", kinds: { bio: { logged: 3 - gaps.length, entries: 3 } } }] }
          : url.startsWith("/api/codex/region?")
            ? { systems: [] }
            : { systemAddress: "82931877060", name: "HIP 53274", x: 716, y: -1, z: 244, distanceLy: 757, known: 1, complete: true };
      return { ok: true, json: async () => body } as Response;
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const flush = () => act(async () => {});

describe("codex gaps list", () => {
  it("is folded until opened; a click asks for the nearest in that region from the ship and flies there", async () => {
    const onPick = vi.fn();
    act(() => root.render(<CodexGapsList region="Inner Orion Spur" from={{ x: 10, y: 20, z: 30 }} onPick={onPick} />));
    await flush();
    expect(host.querySelectorAll("li")).toHaveLength(0);
    act(() => host.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click());
    const row = [...host.querySelectorAll<HTMLButtonElement>("li button")].find((b) => /Aleoida Arcus - Grey/.test(b.textContent ?? ""))!;
    act(() => row.click());
    await flush();
    expect(calls.at(-1)).toBe("/api/codex/nearest?region=Inner%20Orion%20Spur&key=codex_ent_aleoids_01_w&x=10&y=20&z=30");
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ name: "HIP 53274" }));
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/nearest in Inner Orion Spur is HIP 53274.*757 ly.*the nearest of the 1 system it is logged in there/);
  });

  it("leaves out a plant logged while the list is open, and keeps the list when a read fails", async () => {
    act(() => root.render(<CodexGapsList region="Inner Orion Spur" from={null} onPick={() => {}} />));
    await flush();
    act(() => host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
    expect(host.textContent).toContain("Aleoida Arcus - Grey");
    down = true;
    await codexGrew();
    expect(host.textContent).toContain("Aleoida Arcus - Grey");
    down = false;
    logged = true;
    await codexGrew();
    expect(host.textContent).not.toContain("Aleoida Arcus - Grey");
    expect(host.textContent).toContain("Every biology entry logged in this region is in your codex.");
  });
});

describe("the regions beside it", () => {
  it("count the new entry too, without the camera going back to the region", async () => {
    const fitTo = vi.fn();
    const engine = { current: { setPlaneClickMode() {}, setMarkers() {}, fitTo } } as never;
    const track = ((_l: string, p: Promise<unknown>) => p) as never;
    const nothing = () => {};
    function Mode() {
      const [codexRegions, setCodexRegions] = useState<CodexMapRegionsDTO | null>(null);
      const here = useCodexMode({ engine, codexOn: true, codexRegions, setCodexRegions, codexAsk: 0, setCodexAsk: nothing, codexRegion: "Inner Orion Spur", codexKind: "bio", setCodexSystems: nothing, track });
      return <p>{here?.kinds.bio.logged}</p>;
    }
    await act(async () => root.render(<Mode />));
    await flush();
    expect(host.textContent).toBe("2");
    const flown = fitTo.mock.calls.length;
    expect(flown).toBeGreaterThan(0);
    logged = true;
    await codexGrew();
    await flush();
    expect(host.textContent).toBe("3");
    expect(fitTo).toHaveBeenCalledTimes(flown);
  });
});
