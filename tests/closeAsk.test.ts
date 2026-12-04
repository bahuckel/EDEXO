/**
 * Closing the EDEXO Compare window asks whether to close the launcher too (owner 2026-12-04, plan-1.4.5.md §4f:
 * "closed compare but not the launcher"). electron/closeAsk.cjs, with a fake window and dialog.
 */
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { createCloseAsk, closeAppChoiceOf } = require("../electron/closeAsk.cjs") as {
  createCloseAsk: (deps: Record<string, unknown>) => { attach: (win: unknown) => void };
  closeAppChoiceOf: (v: unknown) => string;
};

type Answer = { response: number; checkboxChecked: boolean };

function setup(choice: "ask" | "both" | "app", answer: Answer = { response: 0, checkboxChecked: false }, quitting = false) {
  let onClose: ((e: { preventDefault: () => void }) => void) | null = null;
  const win = { on: (ev: string, fn: typeof onClose) => ev === "close" && (onClose = fn), close: vi.fn(), isDestroyed: () => false };
  const dialog = { showMessageBox: vi.fn(async () => answer) };
  const saveChoice = vi.fn();
  const quitAll = vi.fn();
  createCloseAsk({ dialog, readChoice: () => choice, saveChoice, isQuitting: () => quitting, quitAll }).attach(win);
  const close = async () => {
    const e = { preventDefault: vi.fn() };
    onClose!(e);
    await new Promise((r) => setImmediate(r));
    return e;
  };
  return { win, dialog, saveChoice, quitAll, close };
}

describe("closing the app window", () => {
  it("asks, and Close both quits the app", async () => {
    const t = setup("ask", { response: 0, checkboxChecked: false });
    const e = await t.close();
    expect(e.preventDefault).toHaveBeenCalled();
    expect(t.dialog.showMessageBox).toHaveBeenCalledOnce();
    expect(t.quitAll).toHaveBeenCalledOnce();
    expect(t.saveChoice).not.toHaveBeenCalled();
  });

  it("Keep the launcher running closes only the window, and Don't ask again keeps the choice", async () => {
    const t = setup("ask", { response: 1, checkboxChecked: true });
    await t.close();
    expect(t.win.close).toHaveBeenCalledOnce();
    expect(t.quitAll).not.toHaveBeenCalled();
    expect(t.saveChoice).toHaveBeenCalledWith("app");
  });

  it("Cancel leaves everything open", async () => {
    const t = setup("ask", { response: 2, checkboxChecked: true });
    await t.close();
    expect(t.win.close).not.toHaveBeenCalled();
    expect(t.quitAll).not.toHaveBeenCalled();
    expect(t.saveChoice).not.toHaveBeenCalled();
  });

  it("does not ask with a kept choice, nor while the app is quitting anyway", async () => {
    const both = setup("both");
    const e1 = await both.close();
    expect(e1.preventDefault).not.toHaveBeenCalled();
    expect(both.dialog.showMessageBox).not.toHaveBeenCalled();
    expect(both.quitAll).toHaveBeenCalledOnce();

    const app = setup("app");
    const e2 = await app.close();
    expect(e2.preventDefault).not.toHaveBeenCalled();
    expect(app.quitAll).not.toHaveBeenCalled();

    const quitting = setup("ask", undefined, true);
    const e3 = await quitting.close();
    expect(e3.preventDefault).not.toHaveBeenCalled();
    expect(quitting.dialog.showMessageBox).not.toHaveBeenCalled();
  });

  it("closes without asking when the app closes the window itself (the launcher's X)", async () => {
    let onClose: ((e: { preventDefault: () => void }) => void) | null = null;
    const win = { on: (ev: string, fn: typeof onClose) => ev === "close" && (onClose = fn), close: vi.fn(), isDestroyed: () => false };
    const dialog = { showMessageBox: vi.fn(async () => ({ response: 0, checkboxChecked: false })) };
    const quitAll = vi.fn();
    const ask = createCloseAsk({ dialog, readChoice: () => "ask", saveChoice: vi.fn(), isQuitting: () => false, quitAll }) as unknown as {
      attach: (w: unknown) => void;
      release: (w: unknown) => void;
    };
    ask.attach(win);
    ask.release(win);
    const e = { preventDefault: vi.fn() };
    onClose!(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(quitAll).not.toHaveBeenCalled();
  });

  it("reads an unknown stored value as ask", () => {
    expect(closeAppChoiceOf("both")).toBe("both");
    expect(closeAppChoiceOf("nonsense")).toBe("ask");
    expect(closeAppChoiceOf(undefined)).toBe("ask");
  });
});
