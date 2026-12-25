/**
 * A journal StarType (Scan's StarType, StartJump / FSDTarget / NavRoute's StarClass) as the words the game shows.
 * Giants and supergiants are their spectral letter with a tail (`M_RedGiant`, `K_OrangeGiant`, `A_BlueWhiteSuperGiant`)
 * and some lines carry the subclass on the end (`M_RedGiant4`); shown raw they read "K_OrangeGiant0" (owner
 * 2026-12-05: "we also need to localize them differently"). The words are the game's own names for them, as Spansh and
 * EDSM carry them ("K (Yellow-Orange giant) Star", "G (White-Yellow super giant) Star").
 */

const GIANT_WORDS: Readonly<Record<string, string>> = {
  M_RedGiant: "red giant",
  K_OrangeGiant: "yellow-orange giant",
  M_RedSuperGiant: "red supergiant",
  A_BlueWhiteSuperGiant: "blue-white supergiant",
  B_BlueWhiteSuperGiant: "blue-white supergiant",
  F_WhiteSuperGiant: "white supergiant",
  G_WhiteSuperGiant: "white-yellow supergiant",
};

const STAR_WORDS: Readonly<Record<string, string>> = {
  TTS: "T Tauri star",
  AeBe: "Herbig Ae/Be star",
  N: "neutron star",
  H: "black hole",
  SupermassiveBlackHole: "supermassive black hole",
  X: "exotic star",
  MS: "MS-type star",
  S: "S-type star",
};

/** A giant's code split: `M_RedGiant4` → class M, code M_RedGiant, subclass 4; null for every other type. */
function giantParts(t: string): { cls: string; code: string; sub: string } | null {
  const m = /^([A-Z])_([A-Za-z]+?)(\d*)$/.exec(t.trim());
  return m ? { cls: m[1]!, code: `${m[1]}_${m[2]}`, sub: m[3]! } : null;
}

/** The tail's words for a code the table does not know: `X_SomethingSuperGiant` → "something supergiant". */
function tailWords(code: string): string {
  const tail = code.slice(code.indexOf("_") + 1);
  return tail
    .replace(/SuperGiant/g, "Supergiant")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/\bblue white\b/g, "blue-white");
}

/** Whether a journal StarType is a giant or supergiant (`M_RedGiant`, `A_BlueWhiteSuperGiant` …). */
export function isGiantStarType(t: string | null | undefined): boolean {
  return /giant/i.test(t ?? "") && giantParts(t ?? "") != null;
}

/** Whether a journal StarType is a supergiant. */
export function isSupergiantStarType(t: string | null | undefined): boolean {
  return /supergiant/i.test(t ?? "") && giantParts(t ?? "") != null;
}

/**
 * The journal's StarType as words: `K` → "K-type star", `DA` → "white dwarf (DA)", `M_RedGiant` → "M red giant",
 * `M_RedGiant4` or (`M_RedGiant`, 4) → "M4 red giant", `A_BlueWhiteSuperGiant` → "A blue-white supergiant".
 * `subclass` is added for giants only (a main-sequence star's is its notation's business, "K5 V").
 */
export function starTypeLabel(t: string, subclass?: number | null): string {
  if (STAR_WORDS[t]) return STAR_WORDS[t];
  const g = giantParts(t);
  if (g) {
    const sub = g.sub || (subclass != null ? String(subclass) : "");
    return `${g.cls}${sub} ${GIANT_WORDS[g.code] ?? tailWords(g.code)}`;
  }
  if (/^D[A-Z]*$/.test(t)) return `white dwarf (${t})`;
  if (/^W[A-Z]*$/.test(t)) return `Wolf-Rayet star (${t})`;
  if (/^C[A-Za-z]*$/.test(t)) return `carbon star (${t})`;
  return `${t}-type star`;
}

/**
 * A StarType short enough for a pill or a table cell: a giant as "M giant" / "A supergiant" (the Boxels screen's
 * spelling for Spansh's stars, server/boxelLookup.ts starLabel), Sagittarius A*'s `SupermassiveBlackHole` as "SMBH",
 * every other type as the game writes it. (Owner 2026-12-19: a route to Sagittarius A* ended one hop short on the HUD's
 * route strip: the 21-letter class did not fit the row, and the strip drops hops off its end until it fits.)
 */
export function starTypeShort(t: string | null | undefined): string {
  const s = (t ?? "").trim();
  if (/^SupermassiveBlackHole$/i.test(s)) return "SMBH";
  const g = giantParts(s);
  if (!g) return s;
  return `${g.cls} ${/supergiant/i.test(g.code) ? "supergiant" : "giant"}`;
}

/** A table's star class: "M4" for a plain star, "M4 red giant" for a giant, Sagittarius A* in words, else the type itself. */
export function starClassCell(t: string, subclass?: number | null): string {
  if (giantParts(t) || t === "SupermassiveBlackHole") return starTypeLabel(t, subclass);
  return `${t}${subclass != null ? subclass : ""}`;
}

/** A StarClass in a sentence: "M red giant" for a giant, "K star" for every other type. */
export function starTypePhrase(t: string): string {
  return giantParts(t) ? starTypeLabel(t) : `${t} star`;
}
