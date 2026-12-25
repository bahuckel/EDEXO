// @vitest-environment jsdom
/** The windows of the app's menu: what each does when a request fails, waits or its tab is behind others. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FirstDiscoveryBacklogModal, LOOK_AGAIN_MS } from "../src/client/FirstDiscoveryBacklogModal";
import { MyExobiologyModal } from "../src/client/MyExobiologyModal";
import { SessionLogModal } from "../src/client/SessionLogModal";
import { ShoppingListView } from "../src/client/engineering/ShoppingListView";
import { useShoppingList, type ListItem } from "../src/client/engineering/useEngineering";
import { engData, engReply } from "./helpers/engFixture";
import { answerWith, screen, settle, type Screen } from "./helpers/screen";

const tab = vi.hoisted(() => ({ front: true }));
vi.mock("../src/client/serverChanges", () => ({ onServerChange: () => () => {} }));
vi.mock("../src/client/tabs/TabHost", async (original) => ({
  ...(await original<typeof import("../src/client/tabs/TabHost")>()),
  useTabInFront: () => tab.front,
}));

let s: Screen;
beforeEach(() => {
  localStorage.clear();
  tab.front = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  s = screen();
});
afterEach(() => {
  s.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const wait = async (ms: number) => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  await settle();
};

describe("Unfinished business", () => {
  const list = (computedAt: string, systems: string[], refreshing: boolean) => ({
    computedAt,
    refreshing,
    systemCount: systems.length,
    rows: systems.map((starSystem, i) => ({ bodyKey: `${i}`, systemAddress: i, starSystem, bodyName: `${starSystem} 1`, biologicalSignals: 2, minCr: 9e6, maxCr: 2e7, candidateCount: 2, genusKnown: false, dssComplete: false, firstDiscovery: true, distanceLy: 10, footfallObserved: true })),
  });

  it("shows the last list at once and swaps the newer one in when it is ready", async () => {
    let ready = false;
    const asked = answerWith((url) => {
      if (!url.startsWith("/api/first-discovery-backlog")) return { position: null };
      if (!url.includes("have=")) return list("t1", ["Old Place"], true);
      return ready ? list("t2", ["Old Place", "New Place"], true) : { ...list("t1", [], true) };
    });
    await s.show(<FirstDiscoveryBacklogModal onClose={() => {}} />);
    expect(s.text()).toContain("Old Place");
    expect(s.text()).toContain("Bringing it up to date");
    await wait(LOOK_AGAIN_MS);
    expect(s.text()).toContain("Old Place");
    ready = true;
    await wait(LOOK_AGAIN_MS);
    expect(s.text()).toContain("New Place");
    expect(s.text()).not.toContain("Bringing it up to date");
    // The server is at the next list already (the game writes on): the window has what it asked for.
    const n = asked.length;
    await wait(LOOK_AGAIN_MS * 5);
    expect(asked).toHaveLength(n);
  });

  it("offers another try when the list could not be read", async () => {
    let down = true;
    answerWith((url) => (!url.startsWith("/api/first-discovery-backlog") ? { position: null } : down ? 500 : list("t1", ["Old Place"], false)));
    await s.show(<FirstDiscoveryBacklogModal onClose={() => {}} />);
    expect(s.text()).toContain("could not be read (500)");
    down = false;
    await s.click(s.button("Try again"));
    expect(s.text()).toContain("Old Place");
    expect(s.text()).not.toContain("could not be read");
  });
});

describe("My discoveries", () => {
  const star = (name: string) => ({ key: name, bodyName: name, system: name, systemAddress: 1, starType: "K", mass: 1, featureKeys: [] });

  it("tries a list again on request, one failed list leaving the others alone, and refreshes one that is open", async () => {
    let answer: unknown = 500;
    const asked = answerWith((url) => {
      if (url === "/api/commander-position") return { position: null };
      if (url.includes("list=stars")) return answer;
      return { generatedAt: "2026-12-25T04:00:00Z", systems: [], bodies: [], stars: [] };
    });
    const reads = (list: string) => asked.filter((a) => a.url.includes(`list=${list}`)).length;
    await s.show(<MyExobiologyModal entries={[]} onClose={() => {}} />);
    await s.click(s.button("Stars"));
    expect(s.text()).toContain("This list could not be read");
    // It does not ask by itself, and another tab works.
    await s.click(s.button("Systems"));
    expect(reads("systems")).toBe(1);
    await s.click(s.button("Stars"));
    expect(reads("stars")).toBe(1);
    answer = { generatedAt: "2026-12-25T04:00:00Z", systems: [], bodies: [], stars: [star("First Star")] };
    await s.click(s.button("Try again"));
    expect(s.text()).toContain("First Star");

    answer = { generatedAt: "2026-12-25T05:00:00Z", systems: [], bodies: [], stars: [star("First Star"), star("Second Star")] };
    await s.click(s.button("Refresh"));
    expect(s.text()).toContain("Second Star");
    // A refresh that fails keeps the rows there are and says so.
    answer = null;
    await s.click(s.button("Refresh"));
    expect(s.text()).toContain("Second Star");
    expect(s.text()).toContain("This list could not be read");
    // The other lists are as old as the refreshed one was: read again when their tab is next opened.
    await s.click(s.button("Systems"));
    expect(reads("systems")).toBe(2);
  });
});

describe("the Session log", () => {
  it("asks for nothing behind other tabs, and for what was missed on coming back", async () => {
    let down = false;
    const asked = answerWith((url) =>
      url.startsWith("/api/journal-log/newer")
        ? down
          ? 500
          : { rows: [], head: "h1", reset: false }
        : url.startsWith("/api/journal-log/stats")
          ? { systems: 0, jumps: 0, landings: 0, firstFootfalls: 0, analysed: 0, analysedValue: 0, sold: 0 }
          : { rows: [], head: "h1", cursor: null, from: null },
    );
    const newer = () => asked.filter((a) => a.url.startsWith("/api/journal-log/newer")).length;
    const draw = () => s.show(<SessionLogModal log={null} onClose={() => {}} />);
    await draw();
    for (let i = 1; i <= 3; i++) {
      await wait(2500);
      expect(newer()).toBe(i);
    }
    // One error answer is not the end of the live rows.
    down = true;
    await wait(2500);
    down = false;
    await wait(2500);
    expect(newer()).toBe(5);
    tab.front = false;
    await draw();
    const n = newer();
    await wait(60_000);
    expect(newer()).toBe(n);
    tab.front = true;
    await draw();
    await wait(0);
    expect(newer()).toBe(n + 1);
  });

  it("offers another try when the journals could not be read", async () => {
    let down = true;
    answerWith((url) => (down ? 500 : url.startsWith("/api/journal-log?") ? { rows: [], head: "h1", cursor: null, from: "2026-12-25T04:00:00Z" } : {}));
    await s.show(<SessionLogModal log={null} onClose={() => {}} />);
    expect(s.text()).toContain("Could not read the journals.");
    down = false;
    await s.click(s.button("Try again"));
    expect(s.text()).not.toContain("Could not read the journals.");
  });
});

describe("the Engineering shopping list", () => {
  const item = (ref: string): ListItem => ({ kind: "effect", ref, mtype: "cfsd", qty: 1, label: ref });
  let puts: ListItem[][];

  function Holder() {
    const list = useShoppingList(true);
    return (
      <>
        <button type="button" onClick={() => list.add(item(`fx${list.items.length + 1}`))}>
          Add one
        </button>
        {list.saveFailed ? (
          <button type="button" onClick={list.saveAgain}>
            Save again
          </button>
        ) : null}
        <output>{list.items.length}</output>
      </>
    );
  }

  it("says that a change was not saved, and saves it when asked again", async () => {
    let status: unknown = 500;
    puts = [];
    answerWith((_url, init) => {
      if (init?.method !== "PUT") return { items: [] };
      puts.push((JSON.parse(String(init.body)) as { items: ListItem[] }).items);
      return status;
    });
    await s.show(<Holder />);
    await s.click(s.button("Add one"));
    expect(s.button("Save again")).toBeTruthy();
    // A dropped connection is no better than an error.
    status = null;
    await s.click(s.button("Save again"));
    expect(s.button("Save again")).toBeTruthy();
    status = { ok: true };
    await s.click(s.button("Save again"));
    expect(s.button("Save again")).toBeUndefined();
    expect(puts.map((p) => p.length)).toEqual([1, 1, 1]);
  });

  it("sends one save at a time, the newest list last", async () => {
    puts = [];
    const open: (() => void)[] = [];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      if (init?.method !== "PUT") return new Response(JSON.stringify({ items: [] }));
      puts.push((JSON.parse(String(init.body)) as { items: ListItem[] }).items);
      await new Promise<void>((go) => open.push(go));
      return new Response("{}");
    });
    await s.show(<Holder />);
    for (let i = 0; i < 3; i++) await s.click(s.button("Add one"));
    expect(puts.map((p) => p.length)).toEqual([1]);
    open.shift()!();
    await settle();
    expect(puts.map((p) => p.length)).toEqual([1, 3]);
    open.shift()!();
    await settle();
    expect(puts).toHaveLength(2);
  });

  it("asks before it clears the list", async () => {
    answerWith(() => ({ sites: {} }));
    const saved = vi.fn();
    const items: ListItem[] = [{ kind: "effect", ref: "special_fsd_heavy", mtype: "cfsd", qty: 1, label: "Mass Manager" }];
    await s.show(<ShoppingListView data={engData()} reply={engReply()} items={items} canSave onSave={saved} onMaterial={() => {}} onPlan={() => {}} />);
    await s.click(s.button("Clear the list"));
    expect(s.text()).toContain("Clear the shopping list?");
    expect(saved).not.toHaveBeenCalled();
    await s.click(s.button("Cancel"));
    expect(saved).not.toHaveBeenCalled();
    await s.click(s.button("Clear the list"));
    await s.click([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button')].find((b) => b.textContent === "Clear the list"));
    expect(saved).toHaveBeenCalledWith([]);
  });
});
