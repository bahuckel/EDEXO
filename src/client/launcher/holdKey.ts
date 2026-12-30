/** The key held with F10 for a plant shot, as electron/keyHold.cjs takes it, from the key pressed in the launcher. */
export interface HoldKey {
  /** `s2D`: the key's place on the keyboard (a set-1 scan code); `v67`: a number-pad key, whose place has two meanings. */
  code: string;
  /** What is printed on it. */
  name: string;
}

/** The one letter that none of the game's own keyboard presets uses (X would throw a grenade on foot). */
export const DEFAULT_HOLD_KEY: HoldKey = { code: "s25", name: "K" };

const ROWS: [first: number, codes: string[]][] = [
  [0x02, ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0", "Minus", "Equal"]],
  [0x10, [..."QWERTYUIOP"].map((c) => `Key${c}`).concat("BracketLeft", "BracketRight")],
  [0x1e, [..."ASDFGHJKL"].map((c) => `Key${c}`).concat("Semicolon", "Quote", "Backquote")],
  [0x2b, ["Backslash", ..."ZXCVBNM"].map((c) => (c.length === 1 ? `Key${c}` : c)).concat("Comma", "Period", "Slash")],
];
const SCAN = new Map(ROWS.flatMap(([first, codes]) => codes.map((c, i): [string, number] => [c, first + i])));

const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

/** Null for a key that cannot be held: Alt, Ctrl and Shift change what F10 does, and F keys are the game's own. */
export function holdKeyOf(ev: { code: string; key: string }): HoldKey | null {
  const pad = /^Numpad(\d)$/.exec(ev.code);
  if (pad) return { code: `v${hex(0x60 + Number(pad[1]))}`, name: `Num ${pad[1]}` };
  const scan = SCAN.get(ev.code);
  if (scan == null) return null;
  // The letter of his own layout; a dead key has none.
  return { code: `s${hex(scan)}`, name: ev.key.length === 1 ? ev.key.toUpperCase() : ev.code.replace(/^(Key|Digit)/, "") };
}
