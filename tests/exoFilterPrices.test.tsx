// @vitest-environment jsdom
/**
 * The ×5 tick of the exobiology filter in the candidate lists (owner, 2026-12-23: "right now it makes no difference on
 * the candidate species list"), and the filter window while its changes are on their way to the server and back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { BodyComputed } from "../src/shared/types";
import { EMPTY_EXO_FILTER, type ExoFilter } from "../src/shared/exoFilter";
import { FootfallContext, useFootfallPrice } from "../src/client/footfallContext";
import { SimpleLook } from "../src/client/SimpleLook";
import { ExoFilterDialog } from "../src/client/ExoFilterDialog";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  document.body.innerHTML = "";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const body = (footfalled: boolean | null): BodyComputed =>
  ({
    state: { key: "1:1", bodyName: "Sys 1", biologicalSignals: 1, genusHints: null, organicGenusLocks: [] },
    mergedScan: null,
    tabLabel: "1",
    exoPayoutRange: { journalWasFootfalled: footfalled, commanderFirstFootfall: false },
    matches: [
      {
        entry: { id: "s", displayName: "Stratum Tectonicas", genus: "Stratum", genusDataDir: "stratum" },
        presenceProbabilityPercent: 90,
        priceCredits: 19_010_800,
        reasons: [],
      },
    ],
  }) as unknown as BodyComputed;

describe("prices in the candidate lists", () => {
  function Price() {
    const p = useFootfallPrice(1_000_000);
    return createElement("i", { title: p.title }, `${1_000_000 * p.mult} ${p.tag} ${p.tone}`);
  }
  const priceOn = (certainty: "walked" | "unwalked" | "unknown", x5: boolean) => {
    act(() => root.render(createElement(FootfallContext.Provider, { value: { certainty, x5 } }, createElement(Price))));
    return host.textContent;
  };

  it("a row or card is ×5 on a body nobody has landed on, and list price once the tick is out", () => {
    expect(priceOn("unwalked", true)).toBe("5000000 ×5 unwalked");
    expect(priceOn("unwalked", false)).toBe("1000000 ×1 walked");
    expect(priceOn("walked", true)).toBe("1000000 ×1 walked");
    expect(priceOn("unknown", true)).toBe("1000000 ×1 ? unknown");
  });

  it("so is the Simple look", () => {
    const value = (b: BodyComputed, filter: ExoFilter) => {
      act(() => root.render(createElement(SimpleLook, { bodies: [b], filter, onOpenBody: () => {} })));
      return host.querySelector(".simple-card__value")?.textContent;
    };
    expect(value(body(false), EMPTY_EXO_FILTER)).toBe("95M ×5");
    expect(value(body(false), { ...EMPTY_EXO_FILTER, footfallPrices: false })).toBe("19M");
    expect(value(body(true), EMPTY_EXO_FILTER)).toBe("19M");
  });
});

describe("the filter window", () => {
  const tiers = () => [...host.querySelectorAll<HTMLButtonElement>(".exo-filter__tier")];
  const off = () => tiers().filter((b) => b.getAttribute("aria-pressed") === "false").map((b) => b.textContent);
  const sent: ExoFilter[] = [];
  const show = (filter: ExoFilter) =>
    act(() => root.render(createElement(ExoFilterDialog, { filter, bodies: [], onChange: (f: ExoFilter) => void sent.push(f), onClose: () => {} })));

  /** Seen in the running app 2026-12-23: a click was lost now and then when clicking quickly down the list. */
  it("keeps quick clicks while the server still answers an earlier one, and follows the server afterwards", () => {
    sent.length = 0;
    show(EMPTY_EXO_FILTER);
    act(() => tiers()[0]!.click());
    act(() => tiers()[1]!.click());
    show(sent[0]!); // the answer to the first click arrives after the second
    expect(off()).toHaveLength(2);
    act(() => tiers()[2]!.click());
    expect(sent.at(-1)!.hiddenRarities).toHaveLength(3);
    show(sent[1]!);
    show(sent[2]!);
    act(() => void vi.advanceTimersByTime(2500));
    expect(off()).toHaveLength(3);
    show(EMPTY_EXO_FILTER); // changed on another screen
    expect(off()).toHaveLength(0);
  });

  it("shows what the server kept when a change was refused", () => {
    show(EMPTY_EXO_FILTER);
    act(() => tiers()[0]!.click());
    expect(off()).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(2500));
    expect(off()).toHaveLength(0);
  });

  it("reads a number as people write it", () => {
    show(EMPTY_EXO_FILTER);
    const type = (label: string, text: string) => {
      sent.length = 0;
      const box = [...host.querySelectorAll<HTMLInputElement>(".exo-filter__num")].find((i) => i.getAttribute("aria-label")?.includes(label))!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, text);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      return sent.at(-1)?.maxArrivalLs;
    };
    const label = "distance from arrival";
    expect(type(label, "1,500")).toBe(1500);
    expect(type(label, "1 000 000")).toBe(1_000_000);
    expect(type(label, "250,000.5")).toBe(250_000.5);
    expect(type(label, "0,38")).toBe(0.38);
    expect(type(label, "1,5")).toBe(1.5);
    // Enter on the number that is there already changes nothing.
    expect(type(label, "1.5")).toBeUndefined();
  });

  it("opens with the ×5 tick in", () => {
    show(EMPTY_EXO_FILTER);
    const tick = [...host.querySelectorAll("label")].find((l) => l.textContent?.includes("×5"));
    expect(tick?.querySelector("input")?.checked).toBe(true);
  });
});
