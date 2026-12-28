/**
 * A search by a boxel's name, whole or in part: "GG-G", "GG-" (any third letter), "Gludge" (a sector), "Gludge GG-",
 * "Hyuqi GG-F d11". A boxel's letters and number are its place in its sector (shared/boxelAdvice.ts `boxelNameAt`), so
 * which boxels a name can mean is counted out, not looked up.
 */
import { boxelsPerAxis, type MassCode } from "./boxelAdvice.js";

export interface BoxelNameFilter {
  /** The sector as typed, or null for any. */
  sector: string | null;
  /** The first two letters as one number (l1 + 26 l2), or null when only a sector is given. */
  pair: number | null;
  /** The third letter (0 to 25), or null for any. */
  third: number | null;
  code: MassCode | null;
  /** The number after the mass code ("d11": 11), or null for any. */
  number: number | null;
  /** The search as it is read back: "Gludge GG-". */
  text: string;
}

const letter = (s: string): number => s.toUpperCase().charCodeAt(0) - 65;

/**
 * The search a text stands for; null for an empty one. A whole system name counts as its boxel. Two letters on their own
 * are a boxel's; after a sector they need their dash, so a sector's last word is never taken for them.
 */
export function parseBoxelNameFilter(raw: unknown): BoxelNameFilter | null {
  const s = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ").slice(0, 80) : "";
  if (!s) return null;
  const m = /^(?:(.+?) )?([a-z])([a-z])-([a-z*?])?(?: ?([a-h])(\d{1,3})?(?:-\d*)?)?$/i.exec(s) ?? /^()([a-z])([a-z])$/i.exec(s);
  if (!m) return { sector: s, pair: null, third: null, code: null, number: null, text: s };
  const third = m[4] && /[a-z]/i.test(m[4]) ? letter(m[4]) : null;
  const code = m[5] ? (m[5].toLowerCase() as MassCode) : null;
  const number = code && m[6] != null ? Number(m[6]) : null;
  const sector = m[1] ? m[1] : null;
  const text = `${sector ? `${sector} ` : ""}${m[2]!.toUpperCase()}${m[3]!.toUpperCase()}-${third == null ? "" : String.fromCharCode(65 + third)}${
    code ? ` ${code}${number ?? ""}` : ""
  }`;
  return { sector, pair: letter(m[2]!) + 26 * letter(m[3]!), third, code, number, text };
}

/** Whether a boxel at this place of its sector has the name's letters, mass code and number (not its sector). */
export function nameFits(f: BoxelNameFilter, code: MassCode, position: number): boolean {
  if (f.code && f.code !== code) return false;
  if (f.pair != null && position % 676 !== f.pair) return false;
  if (f.third != null && Math.floor(position / 676) % 26 !== f.third) return false;
  return f.number == null || Math.floor(position / 17576) === f.number;
}

/** Every place in a sector a boxel of this mass code can have under the name; empty when none can. */
export function placesNamed(f: BoxelNameFilter, code: MassCode): number[] {
  const out: number[] = [];
  if (f.code && f.code !== code) return out;
  const per = boxelsPerAxis(code);
  const start = (f.pair ?? 0) + 676 * (f.third ?? 0);
  const step = f.pair == null ? 1 : f.third == null ? 676 : 17576;
  for (let p = start; p < 16384 * per; p += step) {
    if (p % 128 >= per || Math.floor(p / 128) % 128 >= per) continue;
    if (nameFits(f, code, p)) out.push(p);
  }
  return out;
}
