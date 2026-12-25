/**
 * @vitest-environment jsdom
 *
 * The header System card's gear (plan-1.4.6 §91, owner 2026-12-10: "a small gear icon on the top right corner, it
 * allows the user to choose what is displayed under the system name ... with a custom order for all, including adding
 * them in a second row"; "Real first. Dice backup (with EDEXO-API support for this)").
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import {
  DEFAULT_SYSTEM_CARD_CHIPS,
  moveSystemCardSlot,
  sanitizeSystemCardChips,
  systemCardRows,
  toggleSystemCardChip,
} from "../src/shared/systemCardChips";
import { GameStateStore } from "../src/server/gameState.js";
import { nextJumpDice } from "../src/server/nextJumpDice.js";
import { applyPersistedUserPrefs } from "../src/server/userPrefsFile.js";
import { SystemCardRow } from "../src/client/SystemCard";
import { UiFeedbackProvider } from "../src/client/ui/feedback";

describe("the chips' order and rows", () => {
  it("by default the card as it always was: five chips on one row (and the planetary nebula's, shown only for one), the HUD's three off", () => {
    expect(systemCardRows(undefined)).toEqual([["kind", "region", "metal", "honk", "first", "nebula"], []]);
    expect(systemCardRows(DEFAULT_SYSTEM_CARD_CHIPS)).toEqual(systemCardRows(null));
  });

  it("switched on, the three go to the second row; the row break moves like a chip", () => {
    let p = toggleSystemCardChip(DEFAULT_SYSTEM_CARD_CHIPS, "age", true);
    p = toggleSystemCardChip(p, "birthMass", true);
    expect(systemCardRows(p)).toEqual([["kind", "region", "metal", "honk", "first", "nebula"], ["age", "birthMass"]]);
    p = moveSystemCardSlot(p, "row2", -1); // above "nebula"
    expect(systemCardRows(p)).toEqual([["kind", "region", "metal", "honk", "first"], ["nebula", "age", "birthMass"]]);
    p = moveSystemCardSlot(p, "honk", -1);
    expect(systemCardRows(p)[0]).toEqual(["kind", "region", "honk", "metal", "first"]);
    p = toggleSystemCardChip(p, "region", false);
    expect(systemCardRows(p)[0]).toEqual(["kind", "honk", "metal", "first"]);
    // The ends do not move further.
    expect(moveSystemCardSlot(p, p.order[0]!, -1)).toBe(p);
  });

  it("a saved order made whole: unknown and repeated names dropped, a missing chip put back where the default has it", () => {
    const p = sanitizeSystemCardChips({ order: ["honk", "honk", "nonsense", "kind", "row2", "region"], off: ["kind", "bogus"] });
    // Each missing one goes after the nearest slot the default has before it.
    expect(p.order).toEqual(["honk", "first", "nebula", "kind", "row2", "age", "bodies", "birthMass", "biology", "worlds", "region", "metal"]);
    // Missing chips the default shows come back on; the default-off ones come back off.
    expect(p.off).toEqual(["kind", "age", "bodies", "birthMass", "biology", "worlds"]);
    expect(sanitizeSystemCardChips(null)).toEqual(DEFAULT_SYSTEM_CARD_CHIPS);
    expect(sanitizeSystemCardChips({ order: [] })).toEqual(DEFAULT_SYSTEM_CARD_CHIPS);
  });

  it("kept in the user settings file", () => {
    const s = new GameStateStore();
    const order = ["first", "kind", "row2", "region", "metal", "honk", "nebula", "age", "bodies", "birthMass", "biology", "worlds"];
    applyPersistedUserPrefs(s, { systemCardChips: { order, off: ["bodies"] } });
    expect(s.systemCardChips).toEqual({ order, off: ["bodies"] });
  });
});

describe("age and bodies: his scans, then other commanders' data, then the dice", () => {
  it("a looked-up system's Spansh copy fills in before the dice", () => {
    const s = new GameStateStore();
    // A procedural pair (tests/nextJumpDice.test.tsx): the name rebuilds this address.
    const addr = 38697563000099;
    s.remoteSystems.set(addr, {
      systemAddress: addr,
      starSystem: "Dehau CG-V d3-1126",
      coords: null,
      fetchedAt: "2026-12-01T00:00:00Z",
      sourceUpdatedAt: null,
      records: [{ bodyId: 0, bodyName: "Dehau CG-V d3-1126", starType: "M", ageMy: 8420, stellarMass: 0.3, surfaceTemperature: 3000, distanceFromArrivalLs: 0 } as never],
      bio: [],
      bodyCount: 14,
    });
    const f = nextJumpDice(s, process.cwd(), "Dehau CG-V d3-1126", addr, null);
    expect(f.age).toMatchObject({ text: "8,420 My", from: "others" });
    expect(f.age!.title).toContain("Spansh");
    expect(f.bodies).toMatchObject({ text: "14", from: "others" });
    // Birth mass is the dice's only.
    expect(f.birthMass?.from).toBe("dice");
    const none = nextJumpDice(new GameStateStore(), process.cwd(), "Dehau CG-V d3-1126", addr, null);
    expect(none.age?.from).toBe("dice");
    expect(none.bodies?.from).toBe("dice");
  });
});

describe("the card", () => {
  let host: HTMLDivElement;
  let root: Root;
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (String(url).startsWith("/api/hud/next-dice"))
      return { ok: true, json: async () => ({ system: "X", dice: true, age: { text: "young", title: "t", from: "dice" }, bodies: { text: "12", title: "t", from: "honk" }, metal: null, birthMass: { text: "0.40 M☉", title: "t", from: "dice" } }) };
    return { ok: true, json: async () => ({ ok: true }) };
  });
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockClear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const snap = (chips?: unknown) =>
    ({
      currentSystem: "Alpha AB-C d1-1",
      currentSystemAddress: 1,
      currentSystemKind: "empty",
      currentRegion: { name: "Inner Orion Spur", index: 18 },
      dScanBodies: { systemName: "Alpha AB-C d1-1", found: 3, total: 3, complete: true, honked: true },
      focusedSystemUndiscovered: true,
      bookmarks: [],
      systemCardChips: chips,
    }) as never;
  const show = async (chips?: unknown) => {
    await act(async () =>
      root.render(
        <UiFeedbackProvider>
          <SystemCardRow snap={snap(chips)} onOpenSystemMap={() => {}} onNotableClick={() => {}} />
        </UiFeedbackProvider>,
      ),
    );
    await act(async () => {});
  };
  const rowTexts = () => [...host.querySelectorAll(".sys-card__chips")].map((r) => [...r.children].map((c) => c.textContent?.trim()));

  it("draws the default row; the planetary nebula chip asks the facts and stays hidden without one", async () => {
    await show(undefined);
    expect(rowTexts()).toEqual([["Empty", "Inner Orion Spur", "Honk: yes", "◆ First discovery"]]);
    expect(fetchMock.mock.calls.filter(([u]) => String(u).startsWith("/api/hud/next-dice"))).toHaveLength(1);
  });

  it("draws his order on two rows, with the dice's chips dimmer", async () => {
    await show({ order: ["honk", "kind", "row2", "age", "bodies", "birthMass", "region", "metal", "first"], off: ["metal", "first", "region"] });
    expect(rowTexts()).toEqual([["Honk: yes", "Empty"], ["Age young", "Bodies 12", "Birth mass 0.40 M☉"]]);
    expect(host.querySelector('.sys-chip--fact[data-from="dice"]')?.classList.contains("sys-chip--dice")).toBe(true);
    expect(host.querySelector('.sys-chip--fact[data-from="honk"]')?.classList.contains("sys-chip--dice")).toBe(false);
  });

  it("the gear lists every chip and the second row's start, and saves a change at once", async () => {
    await show(undefined);
    await act(async () => host.querySelector<HTMLButtonElement>(".sys-card__gear")!.click());
    const pop = document.querySelector(".sys-chooser")!;
    expect(pop.querySelectorAll(".sys-chooser__row")).toHaveLength(12);
    expect(pop.textContent).toContain("Second row from here");
    const age = [...pop.querySelectorAll("label")].find((l) => l.textContent?.includes("Age"))!.querySelector("input")!;
    await act(async () => age.click());
    const post = fetchMock.mock.calls.find(([u]) => u === "/api/settings/system-card-chips");
    expect(post).toBeDefined();
    const body = JSON.parse(String(post![1]?.body)) as { off: string[] };
    expect(body.off).toEqual(["bodies", "birthMass", "biology", "worlds"]);
    // Shown at once, before the snapshot follows.
    expect(rowTexts()[1]).toEqual(["Age young"]);
    // Each arrow says what it moves.
    expect(pop.querySelector('[aria-label="Move Age down"]')).not.toBeNull();
  });

  it("a refused save puts the card back and says so (review 2026-12-10)", async () => {
    fetchMock.mockImplementation((async (url: string) => {
      if (String(url).startsWith("/api/hud/next-dice"))
        return { ok: true, json: async () => ({ system: "X", dice: true, age: { text: "young", title: "t", from: "dice" }, bodies: null, metal: null, birthMass: null }) };
      return { ok: true, json: async () => ({ ok: false, error: "Settings are read-only here." }) };
    }) as never);
    try {
      await show(undefined);
      await act(async () => host.querySelector<HTMLButtonElement>(".sys-card__gear")!.click());
      const age = [...document.querySelectorAll(".sys-chooser label")].find((l) => l.textContent?.includes("Age"))!.querySelector("input")!;
      await act(async () => age.click());
      await act(async () => {});
      expect(rowTexts()).toEqual([["Empty", "Inner Orion Spur", "Honk: yes", "◆ First discovery"]]);
      expect(document.body.textContent).toContain("Settings are read-only here.");
    } finally {
      fetchMock.mockReset();
    }
  });
});
