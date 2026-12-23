/**
 * @vitest-environment jsdom
 *
 * Unsold scans by system in the Data value window, with "mark sold" (owner, 2026-11-30: "A").
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { beforeLastSale, UnsoldSystemsSection, type UnsoldSystem } from "../src/client/UnsoldSystemsSection";

const sys = (address: number, system: string, lastAt: string, o: Partial<UnsoldSystem> = {}): UnsoldSystem => ({
  address,
  system,
  fss: 3,
  dss: 1,
  credits: 120_000,
  firstAt: lastAt,
  lastAt,
  current: false,
  ...o,
});
const OLD = sys(1, "Old Leftover AA-A d1-1", "2025-09-03T10:00:00Z");
const NEW = sys(2, "Fresh Scan AA-A d1-3", "2026-07-01T10:00:00Z");
const HERE = sys(3, "Here Now AA-A d1-4", "2026-05-01T10:00:00Z", { current: true });
const SALE = "2026-06-01T12:00:00Z";

let host: HTMLDivElement;
let root: Root;
let posts: unknown[];
let list: { systems: UnsoldSystem[]; lastSaleAt: string | null };
let postStatus: number;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  posts = [];
  postStatus = 200;
  list = { systems: [OLD, NEW, HERE], lastSaleAt: SALE };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/exploration/mark-sold") {
        const body = JSON.parse(String(init?.body));
        posts.push(body);
        if (postStatus !== 200) return new Response("{}", { status: postStatus });
        list = { ...list, systems: list.systems.filter((s) => s.address !== OLD.address) };
        return new Response(JSON.stringify({ marked: 1, ...list }), { status: 200 });
      }
      return new Response(JSON.stringify(list), { status: 200 });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const flush = () => act(async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
});
async function show() {
  act(() => root.render(<UnsoldSystemsSection scanCount={7} />));
  await flush();
  return host;
}
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const click = async (b: HTMLButtonElement | undefined) => {
  expect(b).toBeDefined();
  act(() => b!.click());
  await flush();
};

describe("beforeLastSale", () => {
  it("picks the systems scanned before the sale, never the current one", () => {
    expect(beforeLastSale([OLD, NEW, HERE], SALE).map((s) => s.address)).toEqual([1]);
    expect(beforeLastSale([OLD, NEW], null)).toEqual([]);
  });
});

describe("the unsold systems section", () => {
  // The year is left out of a date in the current one.
  beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-07-02T12:00:00Z"), toFake: ["Date"] }));
  afterEach(() => void vi.useRealTimers());

  it("lists the systems with counts and dates, open when something from before the last sale is left", async () => {
    await show();
    const details = host.querySelector("details")!;
    expect(details.open).toBe(true);
    const text = host.textContent ?? "";
    expect(text).toContain("3 systems");
    expect(text).toContain("1 from before your last sale");
    expect(text).toContain("Old Leftover AA-A d1-1");
    expect(text).toMatch(/3 FSS · 1 DSS · scanned 3 Sept? 2025/);
    expect(text).toContain("you are here");
    // Two "Mark sold" buttons: not for the current system.
    expect([...host.querySelectorAll("button")].filter((b) => b.textContent === "Mark sold")).toHaveLength(2);
  });

  it("stays folded when nothing is left from before the last sale", async () => {
    list = { systems: [NEW, HERE], lastSaleAt: SALE };
    await show();
    expect(host.querySelector("details")!.open).toBe(false);
    expect(button("everything scanned before")).toBeUndefined();
  });

  it("asks once before marking everything from before the last sale", async () => {
    await show();
    await click(button("everything scanned before my last sale (1 Jun)"));
    expect(posts).toEqual([]);
    expect(host.textContent).toContain("Mark 1 system sold");
    await click(button("Yes, mark sold"));
    expect(posts).toEqual([{ beforeLastSale: true }]);
    expect(host.textContent).not.toContain("Old Leftover");
    expect(host.textContent).toContain("Marked 1 system sold.");
  });

  it("marks one system after asking; Cancel asks nothing", async () => {
    await show();
    const markOld = () =>
      [...host.querySelectorAll(".data-value-unsold-row")[0]!.querySelectorAll("button")].find((b) => b.textContent === "Mark sold");
    await click(markOld());
    await click(button("Cancel"));
    expect(posts).toEqual([]);
    await click(markOld());
    await click(button("Yes, mark sold"));
    expect(posts).toEqual([{ systems: [OLD.address] }]);
  });

  it("says when marking is refused on a phone", async () => {
    postStatus = 403;
    await show();
    await click(button("everything scanned before"));
    await click(button("Yes, mark sold"));
    expect(host.textContent).toContain("only on this PC");
    expect(host.textContent).toContain("Old Leftover");
  });

  it("shows nothing when no system has unsold scans", async () => {
    list = { systems: [], lastSaleAt: SALE };
    await show();
    expect(host.querySelector("details")).toBeNull();
  });
});
