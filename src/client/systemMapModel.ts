/**
 * The system map layout's model: items, lines, belts and the layout, its sizes, star classes and radii, body
 * designations and the groups the layout builds (split out of systemMapLayout.ts, 1.4.4 §4: moves only).
 */
import type { SystemMapNodeDTO } from "@shared/types";
import type { MapBeltDTO } from "@shared/dto/systemMap";
import {
  compareByParsedDesignationOrBodyId,
  parseDesignationTailFromFullBodyName,
  parseShortDesignation,
} from "@shared/eliteDesignation";
import { SOLAR_RADIUS_METERS } from "@shared/journalPhysics";
import { isSupergiantStarType } from "@shared/starTypeNames";

export type MapItemKind = "star" | "hub" | "planet" | "moon" | "bary";

/** Star families the drawing colours and sizes by (the game's own grouping). */
export type StarClassKey =
  | "O"
  | "B"
  | "A"
  | "F"
  | "G"
  | "K"
  | "M"
  | "L"
  | "T"
  | "Y"
  | "TTS"
  | "AeBe"
  | "W"
  | "C"
  | "S"
  | "D"
  | "N"
  | "H"
  | "X";

export interface MapItem {
  id: number;
  node: SystemMapNodeDTO;
  /**
   * `star` a star in the column; `hub` the × of a barycentre with planets (in the column, or an
   * inferred one); `planet` on a row; `moon` in a planet's column; `bary` the × on a pair bracket.
   */
  kind: MapItemKind;
  cx: number;
  cy: number;
  r: number;
  /** Stars, and star-like bodies in a planet slot (brown dwarfs, protostars). */
  starClass?: StarClassKey;
  giant?: boolean;
  /** Its size in suns, measured or as its type's name promises. */
  suns?: number;
  /** Where the name goes: under the icon (column, rows) or to its right (moons). */
  nameX: number;
  nameY: number;
  nameAnchor: "middle" | "start";
  /** Second name line under a star: its full class ("M7 VA"). */
  subName?: string;
  /** The body this one orbits on the map (a barycentre id when it orbits one). */
  parentId: number | null;
  /** An × the layout made up from designations ("ABC 1") because the journal had no barycentre. */
  inferred?: boolean;
}

export interface MapLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: "orbit" | "bracket";
  /** Bodies this piece of line connects — lit when any of them is on the hovered chain. */
  ids: number[];
}

export interface MapBelt {
  /** Its own id, below every body's and made-up barycentre's: what a click selects. */
  id: number;
  belt: MapBeltDTO;
  starName: string;
  cx: number;
  cy: number;
  w: number;
}

export interface MapLayout {
  items: MapItem[];
  lines: MapLine[];
  belts: MapBelt[];
  /** What each body (and each barycentre, drawn or not) orbits on the map. */
  parents: Map<number, number | null>;
  minX: number;
  minY: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------------------------
// Sizes and gaps (map units; the view scales them all together).

/** Name font size; the drawing uses the same value. */
export const NAME_FONT = 9.5;
/** Room round an icon for its atmosphere ring and landable arc. */
export const MARK_PAD = 7;
/** Room above an icon for the bio badge and the you-are-here marker. */
export const TOP_MARKS = 15;
export const LABEL_GAP = 4;
export const LABEL_H = 11;
export const PLANET_GAP = 16;
export const MIN_SLOT = 40;
export const MOON_GAP = 6;
export const ROW_GAP = 16;
/** From the widest hub's edge to the first planet. */
export const ROW_LEAD = 34;
export const BELT_W = 36;
/** Belts' own ids count down from here (made-up barycentres from -800,000,000). */
export const BELT_ID_BASE = -600_000_000;
/** One bracket nesting level. */
export const STEP = 9;
/** First rail's distance from the icons it joins. */
export const RAIL_OUT = 7;
export const R_BARY = 4.5;
export const R_HUB = 6;
export const PAD = 28;

export function textWidth(s: string, font = NAME_FONT): number {
  return s.length * font * 0.58;
}

/** Star family from the journal's `StarType` (e.g. `M`, `DA`, `K_OrangeGiant`, `SupermassiveBlackHole`). */
export function starClassOf(
  starType: string | undefined,
  glyph?: string,
): { key: StarClassKey; giant: boolean } {
  const raw = (starType ?? "").trim();
  const giant = /giant/i.test(raw);
  if (raw) {
    if (/^(H|SupermassiveBlackHole)$/i.test(raw)) return { key: "H", giant: false };
    if (/^N$/i.test(raw)) return { key: "N", giant: false };
    if (/^D/i.test(raw)) return { key: "D", giant: false };
    if (/^TTS$/i.test(raw)) return { key: "TTS", giant };
    if (/^AeBe$/i.test(raw)) return { key: "AeBe", giant };
    if (/^W/i.test(raw)) return { key: "W", giant };
    if (/^(C|CN|CJ|CH|CHd|CS)$/i.test(raw)) return { key: "C", giant };
    if (/^(MS|S)$/i.test(raw)) return { key: "S", giant };
    const first = raw.charAt(0).toUpperCase();
    if ("OBAFGKMLTY".includes(first)) return { key: first as StarClassKey, giant };
    return { key: "X", giant };
  }
  const g = (glyph ?? "").replace(/\+/g, "").trim().toUpperCase();
  if (g && "OBAFGKMLTYDNW".includes(g.charAt(0))) return { key: g.charAt(0) as StarClassKey, giant: false };
  return { key: "X", giant: false };
}

const STAR_R: Record<StarClassKey, number> = {
  O: 30,
  B: 28,
  A: 27,
  F: 26,
  G: 25,
  K: 24,
  M: 23,
  L: 21,
  T: 20,
  Y: 19,
  TTS: 22,
  AeBe: 24,
  W: 26,
  C: 26,
  S: 26,
  D: 15,
  N: 13,
  H: 16,
  X: 22,
};

/** From this many suns across a star is a giant, whatever its type is called: a "B" of the journals can be 354. */
const GIANT_SUNS = 12;

/**
 * A star's class and its size in suns: measured, else what its type's name promises (undefined for a plain one). The
 * name alone does not do: most "M_RedGiant" of the journals are half a sun across.
 */
export function starSizeOf(
  starType: string | undefined,
  radiusM: number | null | undefined,
  glyph?: string,
): { key: StarClassKey; giant: boolean; suns: number | undefined } {
  const { key, giant } = starClassOf(starType, glyph);
  const suns = radiusM ? radiusM / SOLAR_RADIUS_METERS : giant ? (isSupergiantStarType(starType) ? 300 : 40) : undefined;
  return { key, giant: giant || (key !== "H" && (suns ?? 0) >= GIANT_SUNS), suns };
}

/**
 * A star's radius on the map: its class's, and past six suns (the largest ordinary ones) more with every doubling: 30
 * suns +17, 100 +29, 350 +42, up to three times a sun-like star's.
 */
export function starRadius(key: StarClassKey, giant: boolean, suns?: number): number {
  const more = suns && suns > 6 ? 24 * Math.log10(suns / 6) : 0;
  return Math.min(80, STAR_R[key] + Math.round(Math.max(more, giant ? 6 : 0)));
}

export function bodyRadius(n: SystemMapNodeDTO, moon: boolean, starLike: boolean): number {
  let r: number;
  if (n.isInferredPlaceholder) r = 11;
  else if (starLike) r = 16;
  else if (/GG/.test(n.label)) r = 16;
  else if (n.label === "ELW" || n.label === "WW" || n.label === "AW") r = 13;
  else r = 12;
  return moon ? Math.round(r * 0.8) : r;
}

// ---------------------------------------------------------------------------------------------
// Tree helpers

export function isStellar(n: SystemMapNodeDTO): boolean {
  return n.isStar || (n.isBarycentre === true && n.children.some(isStellar));
}

function designationKey(n: SystemMapNodeDTO): string {
  const s = n.bodyName;
  if (parseShortDesignation(s)) return s;
  const t = parseDesignationTailFromFullBodyName(s);
  if (!t) return s;
  const core = t.starLetters ? `${t.starLetters} ${t.major}` : `${t.major}`;
  return t.moon ? `${core} ${t.moon}` : core;
}

/**
 * The leaf a node sorts by: itself, or a barycentre's first member. A barycentre of stars sorts by
 * its stars only — its planets ("BC 1") must not decide where B and C go in the column.
 */
function repLeaf(n: SystemMapNodeDTO): SystemMapNodeDTO {
  if (!n.isBarycentre || n.children.length === 0) return n;
  const pool = isStellar(n) ? n.children.filter(isStellar) : n.children;
  let best: SystemMapNodeDTO | null = null;
  for (const c of pool) {
    const l = repLeaf(c);
    if (best == null || compareLeaves(l, best) < 0) best = l;
  }
  return best ?? n;
}

function compareLeaves(a: SystemMapNodeDTO, b: SystemMapNodeDTO): number {
  const la = starLetterOf(a);
  const lb = starLetterOf(b);
  if (a.isStar && b.isStar && la && lb && la !== lb) return la.localeCompare(lb);
  return compareByParsedDesignationOrBodyId(designationKey(a), designationKey(b), a.bodyId, b.bodyId);
}

export function bySiblingOrder(a: SystemMapNodeDTO, b: SystemMapNodeDTO): number {
  return compareLeaves(repLeaf(a), repLeaf(b)) || a.bodyId - b.bodyId;
}

/** A star's own letter ("A") from its short name; the system's main star alone is named "★". */
export function starLetterOf(n: SystemMapNodeDTO): string {
  if (!n.isStar) return "";
  const s = n.bodyName.trim();
  if (/^[A-Z]$/.test(s)) return s;
  if (s === "★") return "A";
  return "";
}

/** The star letters a barycentre joins, sorted ("ABC"). */
export function starLettersUnder(n: SystemMapNodeDTO): string {
  const out = new Set<string>();
  const walk = (m: SystemMapNodeDTO) => {
    if (m.isStar) {
      const l = starLetterOf(m);
      if (l) out.add(l);
    }
    for (const c of m.children) if (isStellar(c)) walk(c);
  };
  walk(n);
  return [...out].sort().join("");
}

/** Multi-letter designations ("ABC 1") of a world, or "" — used when the journal lost its barycentre. */
export function multiLetters(n: SystemMapNodeDTO): string {
  const p = parseShortDesignation(n.bodyName) ?? parseDesignationTailFromFullBodyName(n.bodyName);
  if (!p || p.moon || p.starLetters.length < 2) return "";
  return p.starLetters;
}

// ---------------------------------------------------------------------------------------------
// Groups: geometry built at a local origin, then moved into place.

export interface Group {
  items: MapItem[];
  lines: MapLine[];
  belts: MapBelt[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function newGroup(): Group {
  return {
    items: [],
    lines: [],
    belts: [],
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
}

export function grow(g: Group, x0: number, y0: number, x1: number, y1: number): void {
  g.minX = Math.min(g.minX, x0, x1);
  g.minY = Math.min(g.minY, y0, y1);
  g.maxX = Math.max(g.maxX, x0, x1);
  g.maxY = Math.max(g.maxY, y0, y1);
}

export function shift(g: Group, dx: number, dy: number): void {
  for (const it of g.items) {
    it.cx += dx;
    it.cy += dy;
    it.nameX += dx;
    it.nameY += dy;
  }
  for (const l of g.lines) {
    l.x1 += dx;
    l.x2 += dx;
    l.y1 += dy;
    l.y2 += dy;
  }
  for (const b of g.belts) {
    b.cx += dx;
    b.cy += dy;
  }
  g.minX += dx;
  g.maxX += dx;
  g.minY += dy;
  g.maxY += dy;
}

export function merge(into: Group, g: Group): void {
  into.items.push(...g.items);
  into.lines.push(...g.lines);
  into.belts.push(...g.belts);
  if (Number.isFinite(g.minX)) grow(into, g.minX, g.minY, g.maxX, g.maxY);
}

export function line(
  g: Group,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  kind: MapLine["kind"],
  ids: number[],
): void {
  if (Math.hypot(x2 - x1, y2 - y1) < 0.5) return;
  g.lines.push({ x1, y1, x2, y2, kind, ids });
  grow(g, x1, y1, x2, y2);
}

export function displayName(n: SystemMapNodeDTO): string {
  const tf = !n.isStar && !n.isBarycentre && !n.isInferredPlaceholder && n.mapLabel.includes("*");
  let s = tf ? `*${n.bodyName}` : n.bodyName;
  const starLike = n.isStar || n.journalStellar === true;
  if (starLike && n.namePlus) s += "+";
  else if (!starLike && !n.isBarycentre) s += n.exoValueTier === 2 ? "++" : n.exoValueTier === 1 ? "+" : "";
  return s;
}
