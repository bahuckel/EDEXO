// @vitest-environment jsdom
/**
 * Review R29 (2026-12-03): My discoveries fetches one list per tab. Leaving a tab before its list arrived dropped the
 * answer, and coming back fetched it again (the Bodies list is 23 MB). A list asked for is kept and asked for once.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MyExobiologyModal } from "../src/client/MyExobiologyModal";
import { UiFeedbackProvider } from "../src/client/ui/feedback";

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  vi.unstubAllGlobals();
});

describe("My discoveries' tabs", () => {
  it("keeps a list that arrives after its tab was left, and asks for it once", async () => {
    const asked: string[] = [];
    const waiting: (() => void)[] = [];
    vi.stubGlobal("fetch", (url: string) => {
      const list = new URL(url, "http://x").searchParams.get("list")!;
      asked.push(list);
      return new Promise((resolve) =>
        waiting.push(() => resolve(new Response(JSON.stringify({ generatedAt: "2026-12-03T10:00:00Z", systems: [], bodies: [], stars: [] }), { status: 200 }))),
      );
    });
    await act(async () => root!.render(<MyExobiologyModal entries={[]} onClose={() => undefined} />));
    const tab = (name: string) => [...host.ownerDocument.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === name)!;
    await act(async () => tab("Bodies").click());
    await act(async () => tab("Stars").click());
    await act(async () => {
      for (const go of waiting.splice(0)) go();
    });
    await act(async () => tab("Bodies").click());
    expect(asked.filter((l) => l === "bodies")).toHaveLength(1);
  });

  it("reads its lists again once every log was read again beside the app", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", (url: string) => {
      const list = new URL(url, "http://x").searchParams.get("list");
      if (list) asked.push(list);
      return Promise.resolve(new Response(JSON.stringify({ generatedAt: "2026-12-03T10:00:00Z", systems: [], bodies: [], stars: [] }), { status: 200 }));
    });
    const show = (rebuilding: boolean) => act(async () => root!.render(<MyExobiologyModal entries={[]} rebuilding={rebuilding} onClose={() => undefined} />));
    await show(true);
    const tab = (name: string) => [...host.ownerDocument.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === name)!;
    await act(async () => tab("Bodies").click());
    await act(async () => tab("Stars").click());
    expect(asked).toEqual(["bodies", "stars"]);
    await show(false);
    expect(asked).toEqual(["bodies", "stars", "stars"]);
    await act(async () => tab("Bodies").click());
    expect(asked).toEqual(["bodies", "stars", "stars", "bodies"]);
  });

  it("shows the systems at once and fills their metallicity in when it arrives", async () => {
    const system = { systemAddress: 5, name: "Test AB-C d1-0", stars: 1, bodies: 1, primaryStarType: "M", estimatedCredits: 1, lastVisit: "2026-12-03T10:00:00Z", firstVisit: "2026-12-03T10:00:00Z" };
    const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
    let answer: (r: Response) => void = () => undefined;
    let metalAsked = 0;
    vi.stubGlobal("fetch", (url: string) => {
      if (!url.startsWith("/api/discoveries/metals")) return Promise.resolve(json({ generatedAt: "2026-12-03T10:00:00Z", systems: [system], bodies: [], stars: [] }));
      metalAsked++;
      return new Promise<Response>((resolve) => (answer = resolve));
    });
    await act(async () => root!.render(<UiFeedbackProvider><MyExobiologyModal entries={[]} onClose={() => undefined} /></UiFeedbackProvider>));
    const systems = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === "Systems")!;
    await act(async () => systems.click());
    const cells = () => [...document.querySelectorAll("tbody tr:first-child td")].map((td) => td.textContent);
    expect(cells()[0]).toContain("Test AB-C d1-0");
    expect(cells().filter((c) => c === "…")).toHaveLength(2);
    await act(async () => answer(json({ systems: { 5: { metal: { level: "high", factor: 1.004, from: "scan", witnesses: 1 }, helium: { pct: 27.31, from: "system", systems: 1 } } } })));
    expect(cells()).toContain("Rich");
    expect(cells()).toContain("27.31 %");
    expect(metalAsked).toBe(1);
  });
});
