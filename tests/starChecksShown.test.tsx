/**
 * @vitest-environment jsdom
 *
 * How the star predictions did, where he sees it: the Wolf-Rayet list of an expedition (client/ExpeditionWolfRayets.tsx)
 * and Statistics → Predictions (client/PredictionQuality.tsx).
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpeditionWolfRayets } from "../src/client/ExpeditionWolfRayets";
import { StarPredictionScore } from "../src/client/PredictionQuality";
import type { WolfRayetListDTO } from "../src/shared/dto/wolfRayets";
import { predictedKindLabel } from "../src/shared/predictedStarWords";
import { predictedKindOf, type ProcgenChecksStatusDTO } from "../src/shared/procgenChecks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let answer: unknown;
let asked: string[];
beforeEach(() => {
  vi.useFakeTimers();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  asked = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(answer), { status: 200 });
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const show = (el: ReactNode) => act(async () => root.render(el));

const system = { address: "1", sub: "WO", birthMass: 16_000, pos: [100, 0, 200] as [number, number, number], distanceLy: 1520 };
const list: WolfRayetListDTO & { ok: boolean } = {
  ok: true,
  min: 0.25,
  total: 40_000,
  checked: [
    { name: "Testu AA-A h4", address: "1", starClass: "WNC", right: true },
    { name: "Testu AA-A h9", address: "9", starClass: "O", right: false },
  ],
  sectors: [
    {
      sector: "Testu",
      distanceLy: 1500,
      count: 12,
      systems: [
        { ...system, name: "Testu AA-A h4", share: 1, sub: "WNC", seen: "WNC", logged: { edsm: { state: "none" }, spansh: { state: "none" } } },
        { ...system, name: "Testu AA-A h7", address: "2", share: 0.41, distanceLy: 1503 },
        { ...system, name: "Testu AA-A h8", address: "3", share: 0.98 },
      ],
    },
  ],
};

describe("the Wolf-Rayet list", () => {
  it("says how many of the checked ones were right, marks the found one, and flies to a sector's nearest", async () => {
    answer = list;
    const onFly = vi.fn();
    await show(<ExpeditionWolfRayets from={{ x: 0, y: 0, z: 0 }} onFly={onFly} />);
    expect(host.querySelector('[data-testid="wolf-rayets-checked"]')!.textContent).toBe(
      "1 of 2 you checked was a Wolf-Rayet: Testu AA-A h4 ✓ WNC, Testu AA-A h9 ✗ O",
    );
    expect(host.querySelector(".wr-list__seen")!.textContent).toContain("the game says WNC, not on EDSM or Spansh");
    expect(host.textContent).toContain("12 not on Spansh");
    // Each with its own distance; the chance only where it is not nearly sure.
    const lines = [...host.querySelectorAll(".wr-list ul li")].map((li) => li.textContent!.replaceAll("\u00a0", " "));
    expect(lines[1]).toContain("1,503 ly · 41 %");
    expect(lines[2]).toContain("1,520 ly");
    expect(lines[2]).not.toContain("%");
    act(() => host.querySelector<HTMLButtonElement>(".wr-list__sector")!.click());
    expect(onFly).toHaveBeenCalledWith({ x: 100, y: 0, z: 200 });
  });

  it("asks again while it is open, so a system just targeted is ticked off", async () => {
    answer = { ...list, checked: [] };
    await show(<ExpeditionWolfRayets from={{ x: 0, y: 0, z: 0 }} />);
    expect(host.querySelector('[data-testid="wolf-rayets-checked"]')).toBeNull();
    answer = list;
    await act(async () => vi.advanceTimersByTimeAsync(15_000));
    expect(asked).toHaveLength(2);
    expect(host.querySelector('[data-testid="wolf-rayets-checked"]')).not.toBeNull();
  });
});

describe("a plotted Wolf-Rayet somebody has logged", () => {
  const [group] = list.sectors;
  const withLogged = (edsm: "asking" | "known", count: number): typeof list => {
    const logged = { edsm: { state: edsm, ...(edsm === "known" ? { by: "Jameson", on: "2020-07-23" } : {}) }, spansh: { state: "none" as const } };
    return {
      ...list,
      checked: list.checked.map((c) => (c.right ? { ...c, logged } : c)),
      sectors: [{ ...group!, count, systems: [{ ...group!.systems[0]!, logged }] }],
    };
  };
  it("is asked about again soon, then says who logged it and is not counted", async () => {
    answer = withLogged("asking", 1);
    await show(<ExpeditionWolfRayets from={{ x: 0, y: 0, z: 0 }} />);
    expect(host.querySelector(".wr-list__seen")!.textContent).toContain("the game says WNC, not on Spansh, asking EDSM…");
    answer = withLogged("known", 0);
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(asked).toHaveLength(2);
    expect(host.querySelector(".wr-list__seen")).toBeNull();
    expect(host.querySelector(".wr-list__taken")!.textContent).toContain("already logged: EDSM (Jameson, 2020-07-23), not on Spansh");
    expect(host.querySelector(".wr-list > li > .dim")).toBeNull();
    expect(host.querySelector('[data-testid="wolf-rayets-checked"]')!.textContent).toContain("Testu AA-A h4 ✓ WNC (already logged), Testu");
    // Answered: back to the slow pace.
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(asked).toHaveLength(2);
  });
});

describe("the star predictions' score", () => {
  it("reads a check line's kind of star and chance", () => {
    expect(predictedKindOf('{"v":3,"real":{},"predicted":{"cls":"M","right":0.996,"alive":0.98},"verdict":"right"}')).toEqual({ kind: "M", said: 0.996 });
    expect(predictedKindOf('{"predicted":{"cls":"O","right":0.75,"stage":"blackHole","odds":[{"key":"H","share":0.75}]}}')).toEqual({
      kind: "blackHole",
      said: 0.75,
    });
    expect(predictedKindOf('{"predicted":null,"none":"name"}')).toBeNull();
    expect([predictedKindLabel("blackHole"), predictedKindLabel("K"), predictedKindLabel("L/T/Y")]).toEqual(["Black hole", "K star", "Brown dwarf (L, T, Y)"]);
  });

  it("shows what was said against what was right, by kind", async () => {
    const status: ProcgenChecksStatusDTO = {
      mode: "all",
      systems: 120,
      judged: 100,
      right: 94,
      kinds: [
        { kind: "M", judged: 80, right: 77, said: 0.99 },
        { kind: "tTauri", judged: 20, right: 17, said: 0.8 },
      ],
      pass: null,
    };
    answer = { ok: true, ...status };
    await show(<StarPredictionScore />);
    expect([...host.querySelectorAll("tbody tr")].map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ["M star", "80", "99 %", "96 %"],
      ["T Tauri star", "20", "80 %", "85 %"],
    ]);
    expect(host.textContent).toContain("94 % of 100");
  });

  it("is not there before anything was judged", async () => {
    answer = { ok: true, mode: "off", systems: 0, judged: 0, right: 0, kinds: [], pass: null };
    await show(<StarPredictionScore />);
    expect(host.textContent).toBe("");
  });
});
