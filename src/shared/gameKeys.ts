/**
 * The keys Elite's own key binds use, from its .binds files, written as EDEXO's key binds write theirs (an Electron
 * accelerator: "Shift+F1", "num0"), so that a key taken twice can be named in the launcher. Only read, never written.
 */

const KEYS: Record<string, string> = {
  uparrow: "Up",
  downarrow: "Down",
  leftarrow: "Left",
  rightarrow: "Right",
  space: "Space",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  enter: "Return",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  minus: "-",
  equals: "=",
  leftbracket: "[",
  rightbracket: "]",
  backslash: "\\",
  semicolon: ";",
  apostrophe: "'",
  comma: ",",
  period: ".",
  slash: "/",
  grave: "`",
  numpad_add: "numadd",
  numpad_subtract: "numsub",
  numpad_multiply: "nummult",
  numpad_divide: "numdiv",
  numpad_decimal: "numdec",
  numpad_enter: "Return",
};
const MODIFIERS: Record<string, string> = {
  leftcontrol: "Control",
  rightcontrol: "Control",
  leftalt: "Alt",
  rightalt: "Alt",
  leftshift: "Shift",
  rightshift: "Shift",
};
const ORDER = ["Control", "Alt", "Shift", "Super"];
const SAME: Record<string, string> = { Ctrl: "Control", CommandOrControl: "Control", CmdOrCtrl: "Control", Meta: "Super", Enter: "Return", Esc: "Escape", Plus: "=" };

/** One spelling for each combination: modifiers in one order, one name a key. "" for none. */
export function keyCombination(accelerator: string): string {
  const parts = accelerator.split("+").filter(Boolean).map((p) => SAME[p] ?? p);
  const key = parts.pop();
  if (!key) return "";
  const mods = [...new Set(parts)].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return [...mods, key.length === 1 ? key.toUpperCase() : key].join("+");
}

/** The game's name for a key ("Key_Numpad_0") as an accelerator's; null for one EDEXO cannot bind. */
function keyOf(name: string): string | null {
  const k = name.replace(/^Key_/i, "");
  if (/^[A-Z0-9]$/i.test(k)) return k.toUpperCase();
  if (/^F([1-9]|1\d|2[0-4])$/i.test(k)) return k.toUpperCase();
  const pad = /^Numpad_(\d)$/i.exec(k);
  if (pad) return `num${pad[1]}`;
  return KEYS[k.toLowerCase()] ?? null;
}

/** Whom the game calls by another name than its file does. */
const NAMES: Record<string, string> = { ShowPGScoreSummaryInput: "CQC score", HMDReset: "Reset the headset's view" };

/** "ToggleFlashlightHumanoid_Button" → "Toggle flashlight (on foot)". */
export function gameActionName(id: string): string {
  if (NAMES[id]) return NAMES[id]!;
  const where = /humanoid/i.test(id) ? " (on foot)" : /buggy/i.test(id) ? " (SRV)" : "";
  const words = id
    .replace(/humanoid|buggy/gi, "")
    .replace(/_/g, " ")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\b(button|input)\b/gi, "")
    .trim()
    .split(/\s+/)
    .map((w, i) => (/^[A-Z]{2,}$/.test(w) ? w : i ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)));
  return words.join(" ") + where;
}

/** Every key combination of one .binds file with the actions on it; `wanted`: which of its actions are in use. */
export function gameKeysOf(xml: string, wanted: (action: string) => boolean = () => true): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [, action, body] of xml.matchAll(/<([A-Za-z]\w*)>([\s\S]*?)<\/\1>/g)) {
    if (!wanted(action!)) continue;
    for (const [, , name, rest] of body!.matchAll(/<(Primary|Secondary|Binding)\s+Device="Keyboard"\s+Key="([^"]+)"\s*(\/>|>[\s\S]*?<\/\1>)/g)) {
      const key = keyOf(name!);
      const held = [...rest!.matchAll(/<Modifier\s+Device="([^"]*)"\s+Key="([^"]*)"/g)].map(([, device, k]) => (device === "Keyboard" ? MODIFIERS[k!.replace(/^Key_/i, "").toLowerCase()] : undefined));
      // Held with a key EDEXO has no modifier for: no combination of EDEXO's is the same.
      if (!key || held.some((m) => !m)) continue;
      const combination = keyCombination([...held, key].join("+"));
      const there = out.get(combination) ?? [];
      if (!there.includes(action!)) out.set(combination, [...there, action!]);
    }
  }
  return out;
}

/** What a preset is for, by its line in StartPreset.4.start: general, ship, SRV, on foot. */
export const PRESET_LINES = 4;

/** Whether line `i`'s preset decides this action. The file does not say which are general and which the ship's. */
export function decidedBy(line: number, action: string): boolean {
  if (/humanoid/i.test(action)) return line === 3;
  if (/buggy/i.test(action)) return line === 2;
  return line < 2;
}
