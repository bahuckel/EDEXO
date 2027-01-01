/**
 * @vitest-environment jsdom
 *
 * Trader's hold chip: what is typed there counts for the next search, however the field is left.
 */
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TraderScreen } from "../src/client/trader/TraderScreen";
import { answerWith, screen, settle, type Screen } from "./helpers/screen";

vi.mock("../src/client/useLiveSnapshot", async (real) => ({ ...(await real<object>()), useLiveSnapshot: () => ({ snapshot: { currentSystem: "Here" }, connected: true }) }));
vi.mock("../src/client/HeaderBar", () => ({ HeaderBar: (p: { trayContent: ReactNode }) => <>{p.trayContent}</> }));
vi.mock("../src/client/HexSignals", () => ({ HexSignals: () => null }));
vi.mock("../src/client/AppLegalFooter", () => ({ AppLegalFooter: () => null }));

const ship = { cargoT: 512, pad: "L", name: "Made Up", typeName: "Hauler", ladenRangeLy: 20 };

describe("the hold to plan for", () => {
  let s: Screen;
  let asked: { url: string }[];
  beforeEach(async () => {
    localStorage.clear();
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    asked = answerWith((url) => (url.startsWith("/api/trader/state") ? { ship, pace: null, runs: [] } : 500));
    s = screen();
    await s.show(<TraderScreen />);
  });
  afterEach(() => {
    s.close();
    vi.unstubAllGlobals();
  });

  const chip = () => s.host.querySelector<HTMLButtonElement>(".tr-chip[title^='The hold']");
  const field = () => s.host.querySelector<HTMLInputElement>("#tr-hold");
  async function type(text: string): Promise<HTMLInputElement> {
    await s.click(chip());
    const input = field()!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return input;
  }
  const leave = { byEnter: (i: HTMLInputElement) => i.form!.requestSubmit(), byClickingElsewhere: (i: HTMLInputElement) => i.blur() };

  it.each(Object.entries(leave))("is what was typed, %s", async (_how, out) => {
    expect(chip()!.textContent).toContain("512 t");
    for (const [text, shown] of [["1,232", "1,232 t"], ["lots", "1,232 t"], ["-5", "1,232 t"], ["1 500", "1,500 t"], ["720", "720 t"], ["", "512 t"]] as const) {
      const input = await type(text);
      act(() => out(input));
      await settle();
      expect(field(), text).toBeNull();
      expect(chip()!.textContent, text).toContain(shown);
    }
  });

  it("is searched with when Search is clicked straight from the field", async () => {
    const input = await type("784");
    act(() => input.blur());
    await s.click(s.button("Search"));
    expect(asked.filter((a) => a.url.startsWith("/api/trader/routes")).at(-1)!.url).toContain("cargo=784");
  });

  it("stays as it was on Escape", async () => {
    const input = await type("784");
    act(() => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await settle();
    expect(field()).toBeNull();
    expect(chip()!.textContent).toContain("512 t");
  });
});
