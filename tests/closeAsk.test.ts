/**
 * Closing the EDEXO Compare window asks whether to close the launcher too (owner 2026-12-04, plan-1.4.5.md §4f:
 * "closed compare but not the launcher"). electron/closeAsk.cjs, with a fake window and dialog.
 */
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { createCloseAsk, createPageAsk, closeAppChoiceOf } = require("../electron/closeAsk.cjs") as {
  createCloseAsk: (deps: Record<string, unknown>) => { attach: (win: unknown) => void };
  createPageAsk: (deps: Record<string, unknown>) => (win: unknown) => Promise<{ response: number; checkboxChecked: boolean } | null>;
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

  it("asks again when Close both did not quit after all (the backup hold kept the app open)", async () => {
    let onClose: ((e: { preventDefault: () => void }) => void) | null = null;
    const win = { on: (ev: string, fn: typeof onClose) => ev === "close" && (onClose = fn), close: vi.fn(), isDestroyed: () => false };
    const dialog = { showMessageBox: vi.fn(async () => ({ response: 0, checkboxChecked: false })) };
    const quitAll = vi.fn(); // the quit is called off: isQuitting stays false
    createCloseAsk({ dialog, readChoice: () => "ask", saveChoice: vi.fn(), isQuitting: () => false, quitAll }).attach(win);
    const close = async () => {
      const e = { preventDefault: vi.fn() };
      onClose!(e);
      await new Promise((r) => setImmediate(r));
      return e;
    };
    await close();
    expect(quitAll).toHaveBeenCalledOnce();
    const again = await close();
    expect(again.preventDefault).toHaveBeenCalled();
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
  });

  it("asks in the page (the EDEXO dialog) and uses the system's box only when the page does not answer", async () => {
    let onClose: ((e: { preventDefault: () => void }) => void) | null = null;
    const win = { on: (ev: string, fn: typeof onClose) => ev === "close" && (onClose = fn), close: vi.fn(), isDestroyed: () => false };
    const dialog = { showMessageBox: vi.fn(async () => ({ response: 2, checkboxChecked: false })) };
    let page: { response: number; checkboxChecked: boolean } | null = { response: 1, checkboxChecked: true };
    const askInPage = vi.fn(async () => page);
    const saveChoice = vi.fn();
    createCloseAsk({ askInPage, dialog, readChoice: () => "ask", saveChoice, isQuitting: () => false, quitAll: vi.fn() }).attach(win);
    const close = async () => {
      onClose!({ preventDefault: vi.fn() });
      await new Promise((r) => setImmediate(r));
    };
    await close();
    expect(askInPage).toHaveBeenCalledOnce();
    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(saveChoice).toHaveBeenCalledWith("app");
    expect(win.close).toHaveBeenCalledOnce();
    // A page that does not take the question up: the system's box asks.
    page = null;
    const win2 = { on: (ev: string, fn: typeof onClose) => ev === "close" && (onClose = fn), close: vi.fn(), isDestroyed: () => false };
    createCloseAsk({ askInPage, dialog, readChoice: () => "ask", saveChoice, isQuitting: () => false, quitAll: vi.fn() }).attach(win2);
    await close();
    expect(dialog.showMessageBox).toHaveBeenCalledOnce();
  });

  it("the page ask: shown then answered, null when the page stays silent, Cancel when the window goes", async () => {
    const handlers = new Map<string, (e: { sender: unknown }, v: unknown) => void>();
    const ipcMain = { on: (ch: string, fn: (e: { sender: unknown }, v: unknown) => void) => handlers.set(ch, fn), removeListener: (ch: string) => handlers.delete(ch) };
    const sent: { id: number; message: string }[] = [];
    const wc = { send: (_ch: string, v: { id: number; message: string }) => sent.push(v), isDestroyed: () => false };
    let gone: (() => void) | null = null;
    const win = { webContents: wc, isDestroyed: () => false, once: (_ev: string, fn: () => void) => (gone = fn), removeListener: vi.fn() };
    const ask = createPageAsk({ ipcMain, ackMs: 30 });

    const p1 = ask(win);
    expect(sent[0]!.message).toBe("Close the EDEXO Launcher as well?");
    handlers.get("edexo:close-ask-shown")!({ sender: wc }, { id: sent[0]!.id });
    // Another window's answer, or an old id, is not this one's.
    handlers.get("edexo:close-ask-answer")!({ sender: {} }, { id: sent[0]!.id, response: 0 });
    await new Promise((r) => setTimeout(r, 50));
    handlers.get("edexo:close-ask-answer")!({ sender: wc }, { id: sent[0]!.id, response: 1, checkboxChecked: true });
    expect(await p1).toEqual({ response: 1, checkboxChecked: true });
    expect(handlers.size).toBe(0);

    expect(await ask(win)).toBeNull();

    const p3 = ask(win);
    handlers.get("edexo:close-ask-shown")!({ sender: wc }, { id: sent[2]!.id });
    gone!();
    expect(await p3).toEqual({ response: 2, checkboxChecked: false });
  });

  it("reads an unknown stored value as ask", () => {
    expect(closeAppChoiceOf("both")).toBe("both");
    expect(closeAppChoiceOf("nonsense")).toBe("ask");
    expect(closeAppChoiceOf(undefined)).toBe("ask");
  });
});
