/**
 * @vitest-environment jsdom
 *
 * The app window's X asks as an EDEXO dialog (owner 2026-12-05: "The pop-up window is Windows / OS default ... needs to
 * be reworked to look like an EDEXO window"): src/client/CloseAskHost.tsx answers the main process's question.
 */
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askOf, CloseAskHost } from "../src/client/CloseAskHost.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const QUESTION = {
  id: 7,
  title: "Close EDEXO",
  message: "Close the EDEXO Launcher as well?",
  detail: "The launcher keeps the server running.",
  buttons: ["Close both", "Keep the launcher running", "Cancel"],
  defaultId: 0,
  cancelId: 2,
  checkboxLabel: "Don't ask again",
};

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  delete (window as { edexoElectron?: unknown }).edexoElectron;
});

function mount() {
  let ask: ((v: unknown) => void) | null = null;
  const bridge = {
    onCloseAsk: vi.fn((cb: (v: unknown) => void) => {
      ask = cb;
      return () => (ask = null);
    }),
    closeAskShown: vi.fn(),
    answerCloseAsk: vi.fn(),
  };
  (window as { edexoElectron?: unknown }).edexoElectron = bridge;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<CloseAskHost />));
  return { bridge, ask: (v: unknown) => act(() => ask!(v)) };
}
const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe("the close question as an EDEXO dialog", () => {
  it("shows the question, says so at once, and Close both has the focus (Enter)", () => {
    const t = mount();
    expect(q("close-ask")).toBeNull();
    t.ask(QUESTION);
    expect(t.bridge.closeAskShown).toHaveBeenCalledWith({ id: 7 });
    expect(q("close-ask")?.textContent).toContain("Close the EDEXO Launcher as well?");
    expect(q("close-ask")?.className).toContain("confirm-modal");
    expect(document.activeElement).toBe(q("close-ask-both"));
    act(() => q("close-ask-both")!.click());
    expect(t.bridge.answerCloseAsk).toHaveBeenCalledWith({ id: 7, response: 0, checkboxChecked: false });
    expect(q("close-ask")).toBeNull();
  });

  it("sends Keep the launcher running with Don't ask again ticked", () => {
    const t = mount();
    t.ask(QUESTION);
    act(() => q("close-ask-keep")!.click());
    act(() => q("close-ask-app")!.click());
    expect(t.bridge.answerCloseAsk).toHaveBeenCalledWith({ id: 7, response: 1, checkboxChecked: true });
  });

  it("Cancel and Escape answer Cancel, never with the box kept", () => {
    const t = mount();
    t.ask(QUESTION);
    act(() => q("close-ask-keep")!.click());
    act(() => q("close-ask-cancel")!.click());
    expect(t.bridge.answerCloseAsk).toHaveBeenLastCalledWith({ id: 7, response: 2, checkboxChecked: false });
    t.ask({ ...QUESTION, id: 8 });
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(t.bridge.answerCloseAsk).toHaveBeenLastCalledWith({ id: 8, response: 2, checkboxChecked: false });
  });

  it("ignores what is not a question", () => {
    expect(askOf(null)).toBeNull();
    expect(askOf({ id: 1, message: "x", buttons: ["a"] })).toBeNull();
    const t = mount();
    t.ask({ hello: true });
    expect(t.bridge.closeAskShown).not.toHaveBeenCalled();
    expect(q("close-ask")).toBeNull();
  });
});
