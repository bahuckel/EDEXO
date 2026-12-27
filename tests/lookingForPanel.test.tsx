/**
 * @vitest-environment jsdom
 * Looking for, as a commander uses it: type, press Enter, narrow it down; the server is asked once for each change.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LookingForPanel } from "../src/client/LookingForPanel";
import { UiFeedbackProvider } from "../src/client/ui/feedback";
import type { LookingForRow } from "../src/shared/lookingFor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (station: string, offers: LookingForRow["offers"], over: Partial<LookingForRow> = {}): LookingForRow => ({
  station, system: "Somewhere", type: "Outpost", carrier: false, pad: "M", distanceLy: 12, distanceLs: 300, offers, stock: null, updatedAt: null, x: 1, y: 2, z: 3, ...over,
});
let asked: URLSearchParams[] = [];
let rows: LookingForRow[] = [];
let withinLy: number | null = null;
let host: HTMLElement;
let root: Root;

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (words: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === words)!;
const click = (words: string) => act(async () => button(words).click());
async function type(text: string) {
  const box = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  asked = [];
  rows = [];
  withinLy = null;
  vi.stubGlobal("fetch", async (url: string) => {
    const u = new URL(String(url), "http://edexo.test");
    if (u.pathname !== "/api/looking-for") return { ok: true, json: async () => ({ position: null }) };
    asked.push(u.searchParams);
    return { ok: true, json: async () => ({ from: { x: 0, y: 0, z: 0 }, rows, withinLy, sources: ["Spansh"], errors: [] }) };
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => 
    root.render(
      <UiFeedbackProvider>
        <LookingForPanel />
      </UiFeedbackProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Looking for", () => {
  it("asks nothing until something is picked", async () => {
    await wait(1000);
    expect(asked).toHaveLength(0);
    expect(host.textContent).toContain("Pick something in the list");
  });

  it("finds a module by its size and rating, and asks once for several changes in a row", async () => {
    rows = [row("Hub", [{ label: "7A", price: 9_731_925 }])];
    await click("Ship outfitting");
    await type("7A power distributor");
    await click("L pad");
    await wait(400);
    expect(asked.map((q) => Object.fromEntries(q))).toEqual([{ kind: "modules", name: "Power Distributor", size: "7", rating: "A", pad: "L", maxDays: "30" }]);
    expect(host.querySelector("h3")!.textContent).toBe("7A Power Distributor");
    expect(host.querySelector("tbody")!.textContent).toContain("9,731,925 CR");
    // The title says 7A: the row need not.
    expect(host.querySelector(".lookfor-offers")).toBeNull();
  });

  it("names each variant on sale while more than one would do, and drops a size the next module does not come in", async () => {
    rows = [row("Hub", ["1F Fixed", "2E Fixed", "3D Fixed", "4A Fixed"].map((label, i) => ({ label, price: i + 1 })))];
    await click("Ship outfitting");
    await type("8A power distributor");
    await type("pulse laser");
    await wait(400);
    expect(Object.fromEntries(asked.at(-1)!)).toEqual({ kind: "modules", name: "Pulse Laser", maxDays: "30" });
    expect(host.querySelector(".lookfor-offers")!.textContent).toBe("1F Fixed 1 CR2E Fixed 2 CR3D Fixed 3 CRand 1 more");
  });

  it("switches to a size that has another rating, and lets go of the rating it does not come in", async () => {
    await click("Ship outfitting");
    await type("4A gimballed pulse laser");
    await click("3");
    await wait(400);
    expect(Object.fromEntries(asked.at(-1)!)).toEqual({ kind: "modules", name: "Pulse Laser", size: "3", mount: "G", maxDays: "30" });
  });

  it("looks for several goods at one station: typed with commas, added with +, and let go one by one", async () => {
    rows = [row("Hub", [{ label: "Steel", price: 3_000, stock: 900 }, { label: "Titanium", price: 5_000, stock: 40 }], { stock: 40 })];
    const goods = () => [asked.at(-1)!.get("name"), ...asked.at(-1)!.getAll("also")];
    await type("steel, titan");
    await wait(400);
    expect(goods()).toEqual(["Steel", "Titanium"]);
    expect(host.querySelector(".lookfor__title")!.textContent).toBe("Steel and Titanium");
    expect(host.querySelector(".lookfor-offers")!.textContent).toBe("Steel 3,000 CR · 900 tTitanium 5,000 CR · 40 t");
    expect([...host.querySelectorAll("th")].map((t) => t.textContent)).not.toContain("Stock");
    const labelled = (l: string) => act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${l}"]`)!.click());
    await type("gold");
    await wait(400);
    expect(goods()).toEqual(["Gold"]);
    await type("");
    await labelled("And Silver");
    await wait(400);
    expect(goods()).toEqual(["Gold", "Silver"]);
    await click("Gold ×");
    await wait(400);
    expect(goods()).toEqual(["Silver"]);
    // A name in the list still means that one alone.
    await labelled("And Gold");
    await click("Tritium");
    await wait(400);
    expect(goods()).toEqual(["Tritium"]);
  });

  it("offers what the words are under another choice", async () => {
    await click("Ship outfitting");
    await type("tritium");
    await click("Commodities:Tritium");
    await wait(400);
    expect(asked.map((q) => [q.get("kind"), q.get("name")])).toEqual([["goods", "Tritium"]]);
  });

  it("keeps the choice of each kind, and says what else to try when nothing is found", async () => {
    await type("gold");
    await wait(400);
    expect(host.textContent).toContain("No station is known to sell Gold like that. One seen longer ago may");
    await click("Ship outfitting");
    await click("Ships");
    await click("Anaconda");
    await wait(400);
    expect(Object.fromEntries(asked.at(-1)!)).toEqual({ kind: "ships", name: "Anaconda", maxDays: "30" });
    await click("Commodities");
    await wait(400);
    expect(asked.at(-1)!.get("name")).toBe("Gold");
  });

  it("says how far was looked when EDEXO-API alone was asked", async () => {
    withinLy = 500;
    await type("gold");
    await wait(400);
    expect(host.textContent).toContain("No station within 500 ly is known to sell Gold like that. EDEXO-API looks no further; Spansh does");
    rows = [row("Here", [{ price: 9 }] as never)];
    await type("silver");
    await wait(400);
    expect(host.textContent!.replace(/\s+/g, " ")).toContain("The nearest 1 within 500 ly, ");
  });
});
