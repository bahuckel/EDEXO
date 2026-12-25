/**
 * The system map's layout and moving through it: columns of rows, computeSystemMapLayout, the orbit chain and the
 * neighbour in a direction (split out of systemMapLayout.ts, 1.4.4 §4: moves only).
 */
import type { SystemMapBodyDetailDTO, SystemMapNodeDTO } from "@shared/types";
import { type Ctx, type Row, buildRow, starLook } from "./systemMapSlots.js";
import {
  type MapItem,
  type MapLayout,
  PAD,
  RAIL_OUT,
  ROW_GAP,
  ROW_LEAD,
  R_HUB,
  STEP,
  bySiblingOrder,
  isStellar,
  line,
  merge,
  multiLetters,
  newGroup,
  shift,
  starLetterOf,
  starLettersUnder,
  starRadius,
} from "./systemMapModel.js";

type ColNode =
  | { kind: "leaf"; row: Row; id: number | null }
  | { kind: "group"; id: number; members: ColNode[]; xRow: Row | null; level: number }
  | { kind: "seq"; nodes: ColNode[] };

function colLevel(c: ColNode): number {
  if (c.kind === "leaf") return 0;
  if (c.kind === "group") return c.level;
  return Math.max(0, ...c.nodes.map(colLevel));
}

function colRows(c: ColNode, out: Row[]): Row[] {
  if (c.kind === "leaf") out.push(c.row);
  else if (c.kind === "seq") for (const n of c.nodes) colRows(n, out);
  else {
    const at = Math.ceil(c.members.length / 2);
    c.members.forEach((m, i) => {
      colRows(m, out);
      if (c.xRow && i === at - 1) out.push(c.xRow);
    });
    if (c.xRow && c.members.length === 0) out.push(c.xRow);
  }
  return out;
}

export function computeSystemMapLayout(
  roots: SystemMapNodeDTO[],
  _starSystemName: string,
  details?: Record<string, SystemMapBodyDetailDTO>,
): MapLayout {
  const ctx: Ctx = { details, parentOf: new Map() };
  const empty: MapLayout = {
    items: [],
    lines: [],
    belts: [],
    parents: ctx.parentOf,
    minX: 0,
    minY: 0,
    width: 0,
    height: 0,
  };
  if (roots.length === 0) return empty;

  // Every hub's radius first, so all rows start their planets on one line (the game's grid).
  let maxHubR = R_HUB;
  const walkAll = (n: SystemMapNodeDTO) => {
    if (n.isStar) {
      const s = starLook(n, ctx);
      maxHubR = Math.max(maxHubR, starRadius(s.key, s.giant, s.suns));
    }
    for (const c of n.children) walkAll(c);
  };
  roots.forEach(walkAll);
  const firstX = maxHubR + ROW_LEAD;

  /*
    Worlds the journal could not place: an "ABC 1" with no Parents is parked on star A by the
    server. It belongs to the ABC barycentre's row when the journal has one, otherwise to an ×
    of its own under the star (drawn dashed: inferred).
  */
  const stellarBaryByLetters = new Map<string, SystemMapNodeDTO>();
  const indexBaries = (n: SystemMapNodeDTO) => {
    if (n.isBarycentre && isStellar(n)) {
      const L = starLettersUnder(n);
      if (L.length >= 2 && !stellarBaryByLetters.has(L)) stellarBaryByLetters.set(L, n);
    }
    for (const c of n.children) if (isStellar(c)) indexBaries(c);
  };
  roots.forEach(indexBaries);
  const moved = new Set<number>();
  const extraRowKids = new Map<number, SystemMapNodeDTO[]>();
  const inferredByStar = new Map<number, Map<string, SystemMapNodeDTO[]>>();
  const collect = (n: SystemMapNodeDTO) => {
    if (n.isStar) {
      const own = starLetterOf(n);
      for (const c of n.children) {
        if (isStellar(c)) continue;
        const L = multiLetters(c);
        if (!L || L === own) continue;
        moved.add(c.bodyId);
        const bary = stellarBaryByLetters.get(L);
        if (bary) {
          const list = extraRowKids.get(bary.bodyId) ?? [];
          list.push(c);
          extraRowKids.set(bary.bodyId, list);
        } else {
          const byL = inferredByStar.get(n.bodyId) ?? new Map<string, SystemMapNodeDTO[]>();
          const list = byL.get(L) ?? [];
          list.push(c);
          byL.set(L, list);
          inferredByStar.set(n.bodyId, byL);
        }
      }
    }
    for (const c of n.children) if (isStellar(c)) collect(c);
  };
  roots.forEach(collect);

  const build = (n: SystemMapNodeDTO, parentId: number | null): ColNode => {
    const kids = [...n.children].sort(bySiblingOrder);
    const colKids = kids.filter(isStellar);
    const rowKids = kids.filter((c) => !isStellar(c) && !moved.has(c.bodyId));

    if (n.isStar) {
      const leaf: ColNode = {
        kind: "leaf",
        row: buildRow(n, "star", rowKids, firstX, ctx, { parentId }),
        id: n.bodyId,
      };
      let head: ColNode = leaf;
      if (colKids.length > 0) {
        const members = [leaf, ...colKids.map((c) => build(c, n.bodyId))];
        head = {
          kind: "group",
          id: n.bodyId,
          members,
          xRow: null,
          level: 1 + Math.max(...members.map(colLevel)),
        };
      }
      const inferred = inferredByStar.get(n.bodyId);
      if (!inferred) return head;
      const extra: ColNode[] = [...inferred.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([L, worlds], i): ColNode => {
          const synth: SystemMapNodeDTO = {
            bodyId: -800_000_000 - n.bodyId * 32 - i,
            bodyName: L,
            label: "×",
            mapLabel: "×",
            isStar: false,
            hasExobiology: false,
            valuePlus: false,
            maxExoHeuristicCredits: 0,
            exoValueTier: 0,
            namePlus: false,
            starVisual: "default",
            orbitPrimaryKey: "",
            children: worlds,
            isBarycentre: true,
            semiMajorAxis: null,
          };
          const row = buildRow(synth, "hub", worlds, firstX, ctx, { inferred: true, parentId: null });
          return { kind: "leaf", row, id: synth.bodyId };
        });
      return { kind: "seq", nodes: [head, ...extra] };
    }

    // A stellar barycentre: its members in the column, its own planets (if any) on an × row.
    ctx.parentOf.set(n.bodyId, parentId);
    const members = colKids.map((c) => build(c, n.bodyId));
    const baryWorlds = [...rowKids, ...(extraRowKids.get(n.bodyId) ?? [])];
    const xRow = baryWorlds.length > 0 ? buildRow(n, "hub", baryWorlds, firstX, ctx, { parentId }) : null;
    if (members.length === 1 && !xRow) return members[0]!;
    return { kind: "group", id: n.bodyId, members, xRow, level: 1 + Math.max(0, ...members.map(colLevel)) };
  };

  const cols = roots
    .filter(isStellar)
    .sort(bySiblingOrder)
    .map((r) => build(r, null));
  // Bodies with no star at all (partial scans): one row at the bottom, with no hub.
  const orphans = roots.filter((r) => !isStellar(r)).sort(bySiblingOrder);
  if (orphans.length > 0)
    cols.push({ kind: "leaf", row: buildRow(null, "hub", orphans, firstX, ctx), id: null });

  // Stack the rows, each below everything the one above it holds.
  const out = newGroup();
  const rows: Row[] = [];
  for (const c of cols) colRows(c, rows);
  let cursor = 0;
  for (const row of rows) {
    const dy = cursor - row.g.minY;
    shift(row.g, 0, dy);
    row.cy = dy;
    merge(out, row.g);
    cursor = row.g.maxY + ROW_GAP;
  }

  // Column brackets, left of the widest hub, one step further left per nesting level.
  const colLeft = -(maxHubR + RAIL_OUT);
  const attach = (c: ColNode): { x: number; y: number; id: number | null } => {
    if (c.kind === "leaf") return { x: c.row.attachX, y: c.row.cy, id: c.id };
    if (c.kind === "seq") {
      for (const n of c.nodes.slice(1)) attach(n);
      return attach(c.nodes[0]!);
    }
    const anchors = c.members.map(attach);
    if (c.xRow) anchors.push({ x: c.xRow.attachX, y: c.xRow.cy, id: c.id });
    const x = colLeft - (c.level - 1) * STEP;
    const ys = anchors.map((a) => a.y);
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    for (const a of anchors) line(out, a.x, a.y, x, a.y, "bracket", a.id != null ? [a.id] : []);
    line(out, x, lo, x, hi, "bracket", [c.id]);
    return { x, y: c.xRow ? c.xRow.cy : (lo + hi) / 2, id: c.id };
  };
  for (const c of cols) attach(c);

  if (!Number.isFinite(out.minX)) return empty;
  const minX = out.minX - PAD;
  const minY = out.minY - PAD;
  return {
    items: out.items,
    lines: out.lines,
    belts: out.belts,
    parents: ctx.parentOf,
    minX,
    minY,
    width: out.maxX + PAD - minX,
    height: out.maxY + PAD - minY,
  };
}

/** A body's chain to the top of the map: itself, what it orbits, what that orbits, and so on. */
export function orbitChain(layout: MapLayout, id: number | null): Set<number> {
  const chain = new Set<number>();
  let cur: number | null | undefined = id;
  for (let guard = 0; cur != null && guard < 64 && !chain.has(cur); guard++) {
    chain.add(cur);
    cur = layout.parents.get(cur);
  }
  return chain;
}

/** The nearest body in a direction, the way the game's map moves its cursor. */
export function neighbourInDirection(
  items: MapItem[],
  from: MapItem,
  dir: "left" | "right" | "up" | "down",
): MapItem | null {
  const horizontal = dir === "left" || dir === "right";
  const sign = dir === "right" || dir === "down" ? 1 : -1;
  let best: MapItem | null = null;
  let bestScore = Infinity;
  for (const it of items) {
    if (it === from || it.kind === "bary") continue;
    const along = horizontal ? it.cx - from.cx : it.cy - from.cy;
    const across = horizontal ? it.cy - from.cy : it.cx - from.cx;
    if (along * sign <= 1) continue;
    // Straight ahead first; off the line only when nothing is on it.
    const score = Math.abs(along) + Math.abs(across) * (Math.abs(across) < 1 ? 0 : 6);
    if (score < bestScore) {
      bestScore = score;
      best = it;
    }
  }
  return best;
}
