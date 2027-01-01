/*
  Keys for the EDEXO window itself (plan-1.4.6 §92): binds the launcher keeps with the global ones but never gives to
  Windows (electron/keybinds.cjs `windowOnly`), so "/" keeps working in Discord, a browser and the game's chat. The page
  reads its bind and acts on a key press while it has the focus and no field is being typed in.
*/
import { useEffect, useRef, useState } from "react";

type KeybindsBridge = { getKeybinds?: () => Promise<{ binds?: Record<string, unknown> } | null | undefined> };

/** The launcher's recorder writes the physical key (its `CODE` table, launcher/keybinds.js); the same table here. */
const CODE_KEY: Record<string, string> = {
  Space: "Space",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Enter: "Return",
  NumpadEnter: "Return",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  NumpadDecimal: "numdec",
  NumpadAdd: "numadd",
  NumpadSubtract: "numsub",
  NumpadMultiply: "nummult",
  NumpadDivide: "numdiv",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
};
const PUNCT = /^[`\-=[\]\\;',./]$/;

function keyOfCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (/^Numpad[0-9]$/.test(code)) return "num" + code.slice(6);
  return CODE_KEY[code] ?? null;
}

type KeyPress = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/**
 * Whether a key press is an Electron accelerator ("/", "Control+K", "Shift+F3"). By the physical key, as the launcher
 * records it; a punctuation bind also by the character typed, Shift or not, since "/" is Shift+7 on many layouts.
 */
export function acceleratorMatches(acc: string, ev: KeyPress): boolean {
  if (!acc) return false;
  const parts = acc.split("+");
  const key = parts[parts.length - 1]!;
  const mods = new Set(parts.slice(0, -1).map((m) => (m === "Ctrl" || m === "CommandOrControl" || m === "CmdOrCtrl" ? "Control" : m === "Meta" ? "Super" : m)));
  if (ev.ctrlKey !== mods.has("Control") || ev.altKey !== mods.has("Alt") || ev.metaKey !== mods.has("Super")) return false;
  const byCode = keyOfCode(ev.code || "");
  if (byCode != null && byCode.toLowerCase() === key.toLowerCase() && ev.shiftKey === mods.has("Shift")) return true;
  return PUNCT.test(key) && ev.key === key && (!mods.has("Shift") || ev.shiftKey);
}

/** A field taking the key press: an input, a text area, a select or editable text. */
export function typingInField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}

/**
 * A window key's bind: the launcher's (read again when the window comes to the front, after a change there), else the
 * default; "" when it was turned off.
 */
export function useWindowKeyBind(action: string, fallback: string): string {
  const [bind, setBind] = useState(fallback);
  useEffect(() => {
    const bridge = (window as unknown as { edexoElectron?: KeybindsBridge }).edexoElectron;
    if (!bridge || typeof bridge.getKeybinds !== "function") return;
    let live = true;
    const read = () => {
      void Promise.resolve(bridge.getKeybinds!())
        .then((r) => {
          const v = r?.binds?.[action];
          if (live && typeof v === "string") setBind(v);
        })
        .catch(() => {});
    };
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [action]);
  return bind;
}

/** Calls `run` on the bind's key press in this window, unless a field has the key or the bind is off. */
export function useWindowKey(action: string, fallback: string, run: () => void): string {
  const bind = useWindowKeyBind(action, fallback);
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (!bind) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.repeat || ev.isComposing || typingInField(ev.target)) return;
      // Not under an open dialog (the System map, Options ...): the key belongs to what is in front (review 2026-12-10).
      // One left open behind another tab is not in front.
      if ([...document.querySelectorAll('[aria-modal="true"], dialog[open]')].some((d) => !d.closest("[hidden]"))) return;
      if (!acceleratorMatches(bind, ev)) return;
      ev.preventDefault();
      runRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bind]);
  return bind;
}
