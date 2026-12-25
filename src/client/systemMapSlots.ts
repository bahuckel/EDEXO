/**
 * Building the system map: each body's item, its satellites, a planet's slot and a row of slots (split out of
 * systemMapLayout.ts, 1.4.4 §4: moves only).
 */
import type { SystemMapBodyDetailDTO, SystemMapNodeDTO } from "@shared/types";
import {
  BELT_ID_BASE,
  BELT_W,
  type Group,
  LABEL_GAP,
  LABEL_H,
  MARK_PAD,
  MIN_SLOT,
  MOON_GAP,
  type MapItem,
  type MapItemKind,
  NAME_FONT,
  PLANET_GAP,
  RAIL_OUT,
  R_BARY,
  R_HUB,
  STEP,
  type StarClassKey,
  TOP_MARKS,
  bodyRadius,
  bySiblingOrder,
  displayName,
  grow,
  line,
  merge,
  newGroup,
  shift,
  starRadius,
  starSizeOf,
  textWidth,
} from "./systemMapModel.js";

type Details = Record<string, SystemMapBodyDetailDTO> | undefined;

export interface Ctx {
  details: Details;
  parentOf: Map<number, number | null>;
}

export function starLook(n: SystemMapNodeDTO, ctx: Ctx): { key: StarClassKey; giant: boolean; suns: number | undefined } {
  const d = ctx.details?.[String(n.bodyId)];
  return starSizeOf(d?.starType, d?.radius, n.mapLabel);
}

function makeItem(
  n: SystemMapNodeDTO,
  kind: MapItemKind,
  cx: number,
  cy: number,
  r: number,
  parentId: number | null,
  ctx: Ctx,
): MapItem {
  ctx.parentOf.set(n.bodyId, parentId);
  const it: MapItem = {
    id: n.bodyId,
    node: n,
    kind,
    cx,
    cy,
    r,
    nameX: cx,
    nameY: cy,
    nameAnchor: "middle",
    parentId,
  };
  if (kind === "star" || ((kind === "planet" || kind === "moon") && n.journalStellar === true)) {
    const s = starLook(n, ctx);
    it.starClass = s.key;
    if (s.giant) it.giant = true;
    if (s.suns) it.suns = s.suns;
  }
  return it;
}

// ---------------------------------------------------------------------------------------------
// A planet's slot: the planet at (0, 0), its name under it, its moons in a column below.

interface Sat {
  node: SystemMapNodeDTO;
  parentId: number;
  depth: number;
}

/** Moons in column order, barycentres opened out (they are drawn as brackets beside the column). */
function flattenSatellites(children: SystemMapNodeDTO[], parentId: number, depth: number, out: Sat[]): void {
  for (const c of [...children].sort(bySiblingOrder)) {
    if (c.isBarycentre) {
      flattenSatellites(c.children, c.bodyId, depth, out);
      continue;
    }
    out.push({ node: c, parentId, depth });
    flattenSatellites(c.children, c.bodyId, depth + 1, out);
  }
}

function baryLevel(b: SystemMapNodeDTO): number {
  let inner = 0;
  for (const c of b.children) if (c.isBarycentre) inner = Math.max(inner, baryLevel(c));
  return inner + 1;
}

function buildSlot(n: SystemMapNodeDTO, parentId: number | null, ctx: Ctx): { g: Group; planet: MapItem } {
  const g = newGroup();
  const starLike = n.journalStellar === true;
  const r = bodyRadius(n, false, starLike);
  const planet = makeItem(n, "planet", 0, 0, r, parentId, ctx);
  const name = displayName(n);
  const nameW = textWidth(name);
  planet.nameY = r + LABEL_GAP + 8;
  g.items.push(planet);
  grow(g, -r - MARK_PAD, -r - MARK_PAD - TOP_MARKS, r + MARK_PAD, r + MARK_PAD);
  grow(g, -nameW / 2, r, nameW / 2, r + LABEL_GAP + LABEL_H);

  const sats: Sat[] = [];
  flattenSatellites(n.children, n.bodyId, 1, sats);
  if (sats.length === 0) return { g, planet };

  const byId = new Map<number, MapItem>();
  let y = r + LABEL_GAP + LABEL_H + MOON_GAP;
  let lineFrom = r + LABEL_GAP + LABEL_H;
  let maxMoonR = 0;
  let maxHalfName = 0;
  const moonIds = sats.map((s) => s.node.bodyId);
  sats.forEach((s, i) => {
    const mr = bodyRadius(s.node, true, s.node.journalStellar === true) - (s.depth > 1 ? 2 : 0);
    maxMoonR = Math.max(maxMoonR, mr);
    const cy = y + TOP_MARKS * 0.8 + mr;
    const moon = makeItem(s.node, "moon", 0, cy, mr, s.parentId, ctx);
    const half = textWidth(displayName(s.node), NAME_FONT - 0.5) / 2;
    maxHalfName = Math.max(maxHalfName, half);
    moon.nameY = cy + mr + LABEL_GAP + 8;
    g.items.push(moon);
    byId.set(s.node.bodyId, moon);
    grow(g, -mr - MARK_PAD, cy - mr - MARK_PAD - TOP_MARKS * 0.8, mr + MARK_PAD, cy + mr + MARK_PAD);
    grow(g, -half, cy + mr, half, cy + mr + LABEL_GAP + LABEL_H);
    // The column's line, from under the planet's (or the moon above's) name to this moon.
    line(g, 0, lineFrom, 0, cy - mr - 2, "orbit", moonIds.slice(i));
    lineFrom = cy + mr + LABEL_GAP + LABEL_H;
    y = lineFrom + MOON_GAP;
  });

  // Moon pairs: the column bracket, on the left, one step further out per nesting level.
  const railBase = -(Math.max(maxMoonR + MARK_PAD, maxHalfName + 2) + RAIL_OUT);
  const drawBary = (b: SystemMapNodeDTO, parent: number): { x: number; y: number } | null => {
    ctx.parentOf.set(b.bodyId, parent);
    const anchors: { x: number; y: number; id: number }[] = [];
    for (const c of b.children) {
      if (c.isBarycentre) {
        const a = drawBary(c, b.bodyId);
        if (a) anchors.push({ ...a, id: c.bodyId });
        continue;
      }
      const it = byId.get(c.bodyId);
      if (it) anchors.push({ x: -it.r - 2, y: it.cy, id: c.bodyId });
    }
    if (anchors.length === 0) return null;
    if (anchors.length === 1) return { x: anchors[0]!.x, y: anchors[0]!.y };
    const x = railBase - (baryLevel(b) - 1) * STEP;
    const ys = anchors.map((a) => a.y);
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    for (const a of anchors) line(g, a.x, a.y, x, a.y, "bracket", [a.id]);
    line(g, x, lo, x, hi, "bracket", [b.bodyId]);
    const mid = (lo + hi) / 2;
    const bi = makeItem(b, "bary", x, mid, R_BARY, parent, ctx);
    bi.nameX = x - R_BARY - 3;
    bi.nameY = mid + 3;
    g.items.push(bi);
    grow(g, x - R_BARY - 2, lo, x, hi);
    return { x, y: mid };
  };
  // Only the outermost barycentre of a nest starts a bracket; the nested ones are drawn by it.
  const visit = (node: SystemMapNodeDTO): void => {
    for (const c of node.children) {
      if (c.isBarycentre && !node.isBarycentre) drawBary(c, node.bodyId);
      visit(c);
    }
  };
  visit(n);
  return { g, planet };
}

// ---------------------------------------------------------------------------------------------
// A row: a hub (star, or a barycentre's ×) at (0, 0) and its planets to the right.

export interface Row {
  g: Group;
  hub: MapItem | null;
  /** Where a column bracket's tick meets this row's hub (its left edge). */
  attachX: number;
  cy: number;
}

export function buildRow(
  hubNode: SystemMapNodeDTO | null,
  hubKind: "star" | "hub",
  members: SystemMapNodeDTO[],
  firstX: number,
  ctx: Ctx,
  opts: { inferred?: boolean; parentId?: number | null } = {},
): Row {
  const g = newGroup();
  let hub: MapItem | null = null;
  let hubR = 0;
  if (hubNode) {
    if (hubKind === "star") {
      const s = starLook(hubNode, ctx);
      hubR = starRadius(s.key, s.giant, s.suns);
    } else {
      hubR = R_HUB;
    }
    hub = makeItem(hubNode, hubKind, 0, 0, hubR, opts.parentId ?? null, ctx);
    if (opts.inferred) hub.inferred = true;
    g.items.push(hub);
    grow(
      g,
      -hubR - MARK_PAD,
      -hubR - MARK_PAD - (hubKind === "star" ? TOP_MARKS : 0),
      hubR + MARK_PAD,
      hubR + MARK_PAD,
    );
    if (hubKind === "star") {
      hub.nameY = hubR + LABEL_GAP + 8;
      const spectral = ctx.details?.[String(hubNode.bodyId)]?.fullSpectralNotation?.trim();
      if (spectral) hub.subName = spectral;
      const w = Math.max(textWidth(displayName(hubNode)), spectral ? textWidth(spectral, NAME_FONT - 1) : 0);
      grow(g, -w / 2, hubR, w / 2, hubR + LABEL_GAP + LABEL_H * (spectral ? 2 : 1));
    }
  }

  const hubId = hubNode?.bodyId ?? null;
  let cursor = firstX;
  const belts = hubKind === "star" ? (hubNode?.belts ?? []) : [];
  const addBelt = (i: number) => {
    const belt = belts[i]!;
    g.belts.push({ id: BELT_ID_BASE - hubNode!.bodyId * 32 - i, belt, starName: hubNode!.bodyName, cx: cursor + BELT_W / 2 - 6, cy: 0, w: BELT_W });
    grow(g, cursor - 6, -28, cursor + BELT_W - 6, 40);
    cursor += BELT_W;
  };

  // Planets in order, with row-level barycentres opened out (their brackets go above the row).
  const planets: { node: SystemMapNodeDTO; parentId: number | null; orbitM: number | null }[] = [];
  const topBaries: SystemMapNodeDTO[] = [];
  const open = (list: SystemMapNodeDTO[], parent: number | null, top: boolean, pairOrbitM: number | null = null) => {
    for (const c of [...list].sort(bySiblingOrder)) {
      if (c.isBarycentre) {
        if (top) topBaries.push(c);
        ctx.parentOf.set(c.bodyId, parent);
        open(c.children, c.bodyId, false, top ? (ctx.details?.[String(c.bodyId)]?.semiMajorAxis ?? null) : pairOrbitM);
      } else planets.push({ node: c, parentId: parent, orbitM: top ? (c.semiMajorAxis ?? null) : pairOrbitM });
    }
  };
  open(members, hubId, true);

  const planetItems = new Map<number, MapItem>();
  let maxPlanetR = 0;
  const placed: MapItem[] = [];
  // One pitch for the whole row, like the game's evenly spaced planets: the widest slot's.
  const slots = planets.map((p) => buildSlot(p.node, p.parentId, ctx));
  const pitch = Math.max(MIN_SLOT, ...slots.map(({ g: sg }) => sg.maxX - sg.minX));
  // Each belt before the first planet that orbits outside it; one without a size right after the star.
  const beltAt = belts.map((b) => {
    if (!b.innerRadM || !b.outerRadM) return 0;
    const mid = (b.innerRadM + b.outerRadM) / 2;
    const i = planets.findIndex((p) => p.orbitM != null && p.orbitM > mid);
    return i >= 0 ? i : planets.some((p) => p.orbitM != null) ? planets.length : 0;
  });
  slots.forEach(({ g: slot, planet }, i) => {
    beltAt.forEach((at, k) => {
      if (at === i) addBelt(k);
    });
    // The planet in the middle of its pitch, moved only as far as its slot needs to fit inside it.
    const px = Math.min(Math.max(cursor + pitch / 2, cursor - slot.minX), cursor + pitch - slot.maxX);
    shift(slot, px, 0);
    merge(g, slot);
    planetItems.set(planet.id, planet);
    placed.push(planet);
    maxPlanetR = Math.max(maxPlanetR, planet.r);
    cursor += pitch + PLANET_GAP;
  });
  beltAt.forEach((at, k) => {
    if (at >= slots.length) addBelt(k);
  });

  // The row's line: hub → first planet → … → last planet, broken at every icon.
  const rowIds = placed.map((p) => p.id);
  let from = hub ? hubR + 2 : null;
  placed.forEach((p, i) => {
    if (from != null) line(g, from, 0, p.cx - p.r - 2, 0, "orbit", rowIds.slice(i));
    from = p.cx + p.r + 2;
  });
  const lastBelt = g.belts.at(-1);
  if (from != null && lastBelt && lastBelt.cx > from) line(g, from, 0, lastBelt.cx, 0, "orbit", []);

  // Planet pairs: ticks up to a rail above the row, one step higher per nesting level.
  const railBase = -(maxPlanetR + MARK_PAD + TOP_MARKS + RAIL_OUT);
  const drawBary = (b: SystemMapNodeDTO, parent: number | null): { x: number; y: number } | null => {
    const anchors: { x: number; y: number; id: number }[] = [];
    for (const c of b.children) {
      if (c.isBarycentre) {
        const a = drawBary(c, b.bodyId);
        if (a) anchors.push({ ...a, id: c.bodyId });
        continue;
      }
      const it = planetItems.get(c.bodyId);
      if (it) anchors.push({ x: it.cx, y: -it.r - MARK_PAD - TOP_MARKS + 2, id: c.bodyId });
    }
    if (anchors.length === 0) return null;
    if (anchors.length === 1) return { x: anchors[0]!.x, y: anchors[0]!.y };
    const y = railBase - (baryLevel(b) - 1) * STEP;
    const xs = anchors.map((a) => a.x);
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    for (const a of anchors) line(g, a.x, a.y, a.x, y, "bracket", [a.id]);
    line(g, lo, y, hi, y, "bracket", [b.bodyId]);
    const mid = (lo + hi) / 2;
    const bi = makeItem(b, "bary", mid, y, R_BARY, parent, ctx);
    bi.nameY = y - R_BARY - 3;
    g.items.push(bi);
    grow(g, lo, y - R_BARY - 2, hi, y);
    return { x: mid, y };
  };
  for (const b of topBaries) drawBary(b, hubId);

  return { g, hub, attachX: -(hubR + 2), cy: 0 };
}

// ---------------------------------------------------------------------------------------------
// The column: stars and barycentre ×s, top to bottom, with their brackets on the left.
