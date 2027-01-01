/**
 * @vitest-environment jsdom
 *
 * The header's search behind a magnifier and the "/" window key (plan-1.4.6 §92, owner 2026-12-10: "Search bar hidden
 * behind a magnifying glass icon that needs to be clicked to show it" ... "/ is fine as default ... add to keybinds in
 * EDEXO launcher for users to customize").
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { JournalSystemSearch } from "../src/client/JournalSystemSearch";
import { UiFeedbackProvider } from "../src/client/ui/feedback";
import { acceleratorMatches, typingInField } from "../src/client/windowKeys";

const press = (key: string, code: string, o: Partial<KeyboardEventInit> = {}) =>
  ({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...o }) as KeyboardEvent;

describe("matching a bind to a key press", () => {
  it('"/" by the US key, and by the character on layouts where it is Shift+7', () => {
    expect(acceleratorMatches("/", press("/", "Slash"))).toBe(true);
    expect(acceleratorMatches("/", press("/", "Digit7", { shiftKey: true }))).toBe(true);
    expect(acceleratorMatches("/", press("/", "NumpadDivide"))).toBe(true);
    expect(acceleratorMatches("/", press("/", "Slash", { ctrlKey: true }))).toBe(false);
    expect(acceleratorMatches("/", press("-", "Minus"))).toBe(false);
  });
  it("letters and F keys with their modifiers, as the launcher records them", () => {
    expect(acceleratorMatches("Control+K", press("k", "KeyK", { ctrlKey: true }))).toBe(true);
    expect(acceleratorMatches("Control+K", press("k", "KeyK"))).toBe(false);
    expect(acceleratorMatches("Shift+F3", press("F3", "F3", { shiftKey: true }))).toBe(true);
    expect(acceleratorMatches("F3", press("F3", "F3", { shiftKey: true }))).toBe(false);
    expect(acceleratorMatches("", press("/", "Slash"))).toBe(false);
  });
  it("a field being typed in keeps its keys", () => {
    expect(typingInField(document.createElement("input"))).toBe(true);
    expect(typingInField(document.createElement("textarea"))).toBe(true);
    expect(typingInField(document.createElement("button"))).toBe(false);
    expect(typingInField(null)).toBe(false);
  });
});

describe("the header's search", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const snap = { journalSystems: [], bodies: [], journalBoot: null, viewingSystemAddress: null, remoteView: null } as never;
  const show = (extra: Record<string, unknown> = {}) =>
    act(() =>
      root.render(
        <UiFeedbackProvider>
          <JournalSystemSearch snap={{ ...(snap as object), ...extra } as never} collapsible />
        </UiFeedbackProvider>,
      ),
    );
  const key = (k: string, code: string, target: EventTarget = window) =>
    act(() => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: k, code, bubbles: true, cancelable: true }));
    });

  it("is a magnifier until clicked; then the field, focused; Escape puts it back", () => {
    show();
    expect(host.querySelector("input")).toBeNull();
    const btn = host.querySelector<HTMLButtonElement>(".journal-system-search-toggle")!;
    expect(btn.title).toContain("(/)");
    act(() => btn.click());
    const input = host.querySelector<HTMLInputElement>("input")!;
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);
    key("Escape", "Escape", input);
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector(".journal-system-search-toggle")).not.toBeNull();
    // The focus is back on the magnifier, not lost to the page (review 2026-12-10).
    expect(document.activeElement).toBe(host.querySelector(".journal-system-search-toggle"));
  });

  it('"/" does nothing under an open dialog (review 2026-12-10)', () => {
    show();
    const dlg = document.createElement("div");
    dlg.setAttribute("aria-modal", "true");
    document.body.appendChild(dlg);
    key("/", "Slash", document.body);
    expect(host.querySelector("input")).toBeNull();
    dlg.remove();
    key("/", "Slash", document.body);
    expect(host.querySelector("input")).not.toBeNull();
  });

  it('"/" opens it while a dialog is open only in a tab behind this one', () => {
    show();
    const pane = document.createElement("div");
    pane.hidden = true;
    pane.innerHTML = '<div aria-modal="true"></div>';
    document.body.appendChild(pane);
    key("/", "Slash", document.body);
    expect(host.querySelector("input")).not.toBeNull();
    pane.remove();
  });

  it('"/" opens it, but not while another field is being typed in', () => {
    show();
    const other = document.createElement("input");
    document.body.appendChild(other);
    other.focus();
    key("/", "Slash", other);
    expect(host.querySelector("input")).toBeNull();
    other.remove();
    key("/", "Slash", document.body);
    expect(document.activeElement).toBe(host.querySelector("input"));
  });

  it("a click outside with nothing typed closes it; Return to commander stays beside the magnifier", () => {
    show({ viewingSystemAddress: 42 });
    expect(host.textContent).toContain("Return to commander");
    act(() => host.querySelector<HTMLButtonElement>(".journal-system-search-toggle")!.click());
    act(() => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(host.querySelector("input")).toBeNull();
    expect(host.textContent).toContain("Return to commander");
  });
});
