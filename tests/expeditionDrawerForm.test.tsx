// @vitest-environment jsdom
/** The Expedition drawer's fields: where a route starts, and a percentage typed in full before it counts. */
import { act, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpeditionDrawer } from "../src/client/ExpeditionDrawer";
import { answerWith, screen, settle, type Screen } from "./helpers/screen";

const ship = { x: 10, y: 0, z: 0 };
const point = { x: 5000, y: 0, z: 0, name: "Test point" };
const end = { name: "Test End", x: 2000, y: 0, z: 0, direction: "north", distanceLy: 2000 };

let s: Screen;
let asked: { url: string }[];
beforeEach(() => {
  localStorage.clear();
  asked = answerWith((url) =>
    url.startsWith("/api/expedition/ends") ? { ends: [end] } : url.startsWith("/api/expedition/field") ? { from: ship, radiusLy: 500, scored: 0, skipped: [], species: null, rule: null, boxels: [], builtAt: "" } : url.startsWith("/api/expedition/targets") ? { bodies: [], stars: [] } : {},
  );
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

function Drawer() {
  const [planKeys, setPlanKeys] = useState<string[]>([]);
  return <ExpeditionDrawer {...({ ship, selected: point, field: null, setField: () => {}, planKeys, setPlanKeys, plan: null, setPlan: () => {}, onFocus: () => {} } as never as Parameters<typeof ExpeditionDrawer>[0])} />;
}
const choose = async (label: string, value: string) => {
  const el = document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  act(() => {
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
};
const lastField = () => new URL(asked.filter((a) => a.url.startsWith("/api/expedition/field")).at(-1)!.url, "http://x").searchParams;

describe("the Expedition drawer", () => {
  it("starts a route at the ship, though a sphere was asked for round the selected point", async () => {
    await s.show(<Drawer />);
    await choose("From", "selected");
    expect(lastField().get("x")).toBe("5000");
    await choose("Type", "route");
    await s.click(document.querySelector<HTMLElement>('[aria-label^="To:"]'));
    await s.click([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((e) => e.textContent?.includes("Test End")));
    expect([lastField().get("toX"), lastField().get("x")]).toEqual(["2000", "10"]);
  });

  it("lets the chance be emptied and typed again, and searches once for it", async () => {
    localStorage.setItem("edexo.hunt.visit", JSON.stringify({ mode: "likely", pct: 10 }));
    await s.show(<Drawer />);
    await choose("Looking for", "stars");
    const field = document.querySelector<HTMLInputElement>('input[aria-label="Likely names: chance at least, percent"]')!;
    const before = asked.length;
    for (const text of ["", "3", "30"]) {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
      expect(field.value).toBe(text);
    }
    expect(asked).toHaveLength(before);
    act(() => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await settle();
    expect(lastField().get("visit")).toBe("30");
    expect(asked).toHaveLength(before + 1);
  });

  it("goes on asking for boxels being looked up after an ask that failed, and never while one is not answered", async () => {
    vi.useFakeTimers();
    try {
      const answers: ((r: Response | Error) => void)[] = [];
      vi.stubGlobal("fetch", (url: string) =>
        url.startsWith("/api/expedition/field")
          ? new Promise<Response>((ok, no) => answers.push((r) => (r instanceof Error ? no(r) : ok(r))))
          : Promise.resolve(Response.json(url.startsWith("/api/expedition/targets") ? { bodies: [], stars: [] } : {})),
      );
      const answer = async (r: Response | Error) => {
        act(() => answers.at(-1)!(r));
        await settle();
      };
      const field = (queued: number) =>
        Response.json({ from: ship, radiusLy: 500, scored: 0, skipped: [], species: null, rule: null, boxels: [], builtAt: "", lookups: { queued, done: 0 } });
      const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
      function Hunt() {
        const [f, setField] = useState<unknown>(null);
        return <ExpeditionDrawer {...({ ship, selected: null, field: f, setField, planKeys: [], setPlanKeys: () => {}, plan: null, setPlan: () => {}, onFocus: () => {} } as never as Parameters<typeof ExpeditionDrawer>[0])} />;
      }
      await s.show(<Hunt />);
      await answer(field(3));
      const first = answers.length;
      await wait(16_000);
      expect(answers).toHaveLength(first + 1);
      // A slow answer is waited for.
      await wait(40_000);
      expect(answers).toHaveLength(first + 1);
      await answer(new TypeError("Failed to fetch"));
      await wait(16_000);
      expect(answers).toHaveLength(first + 2);
      // Nothing left to look up: no more asks.
      await answer(field(0));
      await wait(40_000);
      expect(answers).toHaveLength(first + 2);
    } finally {
      vi.useRealTimers();
    }
  });
});
