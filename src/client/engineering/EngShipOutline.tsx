/**
 * A ship from above with every module where it sits, for the Engineering tab (1.4.7; owner 2026-12-12: "Each module
 * shown on the ship outline we have in the HUD"). The HUD's outlines and slot places (shared/shipOutlines.ts) and its
 * curve (hud/sections/curvePath.ts), drawn larger: each module a mark, engineered ones lit with their grade, the
 * chosen one ringed; a click picks it.
 *
 * Most outlines place only the weapons and utilities (the internals are known for the big ships alone), so the rest
 * is laid out here (owner 2026-12-13: "modules are not set up very well on the picture"; the Caspian's internals sat
 * in a 2-wide pile over its core modules): the core modules evenly down the centre line, the optional internals in
 * two columns beside it as wide as the hull allows, then any marks still touching pushed apart (layoutMarks).
 */
import { SHIP_OUTLINES, type ShipOutline as Outline } from "@shared/shipOutlines";
import { partOf } from "@shared/shipDamage";
import type { EngModule } from "@shared/engineeringState";
import { curvePath } from "../hud/sections/curvePath";

const W = 300;
const H = 360;
/** Core modules down the centre line, nose to tail, where the outline does not place them. */
const CORE_ALONG: Record<string, number> = {
  Radar: 0.14,
  LifeSupport: 0.26,
  PowerDistributor: 0.38,
  PowerPlant: 0.5,
  FrameShiftDrive: 0.62,
  FuelTank: 0.74,
  MainEngines: 0.88,
};
const RADIUS = { core: 7, hardpoint: 6, utility: 4.5, optional: 5.5 } as const;
/** What a mark says (Fable review E5: dots without a word needed a legend): the core module, a weapon's size, an optional slot's size. */
const CORE_SHORT: Record<string, string> = {
  PowerPlant: "PP",
  MainEngines: "TH",
  FrameShiftDrive: "FSD",
  LifeSupport: "LS",
  PowerDistributor: "PD",
  Radar: "SN",
  FuelTank: "FT",
};
const HARD_SHORT: Record<string, string> = { small: "S", medium: "M", large: "L", huge: "H" };

export function markShort(slot: string, group: string): string {
  if (group === "core") return CORE_SHORT[slot] ?? "";
  if (group === "hardpoint") return HARD_SHORT[/^(small|medium|large|huge)/i.exec(slot)?.[1]?.toLowerCase() ?? ""] ?? "";
  if (group === "optional") return /_Size(\d+)/i.exec(slot)?.[1] ?? "";
  return "";
}
/** Clear space between two marks, px. */
const GAP = 3;

type Group = keyof typeof RADIUS;

export interface Mark {
  slot: string;
  group: Group;
  label: string;
  /** PP, FSD, a weapon's size, an optional slot's size; "" for utilities. */
  short: string;
  grade: number;
  x: number;
  y: number;
  r: number;
}

function slotAt(o: Outline, slot: string): readonly [number, number] | null {
  return o.slots[slot] ?? o.slots[slot.replace(/_Size\d+$/, "")] ?? null;
}

/** The hull's half width at y (outline units): the widest crossing of the right half there. */
export function halfWidthAt(o: Outline, y: number): number {
  let w = 0;
  for (let k = 0; k + 3 < o.half.length; k += 2) {
    const [x1, y1, x2, y2] = [o.half[k]!, o.half[k + 1]!, o.half[k + 2]!, o.half[k + 3]!];
    if ((y < y1 && y < y2) || (y > y1 && y > y2)) continue;
    const x = y1 === y2 ? Math.max(x1, x2) : x1 + ((y - y1) / (y2 - y1)) * (x2 - x1);
    if (x > w) w = x;
  }
  return w;
}

const slotNumber = (slot: string): number => Number(/(\d+)/.exec(slot)?.[1] ?? 0);

/**
 * Where each module's mark goes, in the drawing's pixels. Marks the outline places move least when pushed apart;
 * every mark ends inside the drawing.
 */
export function layoutMarks(o: Outline, modules: readonly EngModule[], w = W, h = H): Mark[] {
  const half: [number, number][] = [];
  for (let k = 0; k + 1 < o.half.length; k += 2) half.push([o.half[k]!, o.half[k + 1]!]);
  const top = Math.min(...half.map((p) => p[1]));
  const bottom = Math.max(...half.map((p) => p[1]));
  const span = Math.max(...half.map((p) => p[0]), 1);
  const len = bottom - top;
  const k = Math.min((w - 24) / (2 * span), (h - 24) / len);
  const oy = 12 + (h - 24 - len * k) / 2;
  const X = (x: number) => w / 2 + x * k;
  const Y = (y: number) => oy + (y - top) * k;

  const parts = modules
    .filter((m) => m.slot !== "Armour")
    .map((m) => ({ m, p: partOf(m.slot, m.item) }))
    .filter((x): x is { m: EngModule; p: NonNullable<ReturnType<typeof partOf>> } => x.p != null);

  const optional = parts.filter(({ m, p }) => p.group === "optional" && !slotAt(o, m.slot)).sort((a, b) => slotNumber(a.m.slot) - slotNumber(b.m.slot));
  const rows = Math.ceil(optional.length / 2);
  const optAt = new Map<string, [number, number]>();
  optional.forEach(({ m }, i) => {
    const row = Math.floor(i / 2);
    const along = rows <= 1 ? 0.5 : 0.2 + (0.64 * row) / (rows - 1);
    const y = top + along * len;
    const clear = (RADIUS.core + RADIUS.optional + GAP + 2) / k;
    const room = halfWidthAt(o, y) - (RADIUS.optional + 2) / k;
    const x = Math.max(clear, Math.min(room, Math.max(clear * 1.6, 0.5 * halfWidthAt(o, y))));
    optAt.set(m.slot, [(i % 2 === 0 ? -1 : 1) * x, y]);
  });

  let wi = 0;
  let ui = 0;
  const marks: (Mark & { weight: number })[] = parts.map(({ m, p }) => {
    const group = p.group as Group;
    const at = slotAt(o, m.slot);
    let pos: [number, number];
    if (at) pos = [at[0], at[1]];
    else if (group === "core") pos = [0, top + (CORE_ALONG[m.slot] ?? 0.5) * len];
    else if (group === "optional") pos = optAt.get(m.slot) ?? [0, top + 0.5 * len];
    else if (group === "hardpoint") {
      const i = wi++;
      pos = [(i % 2 === 0 ? -1 : 1) * Math.min(span * 0.6, 8 + Math.floor(i / 2) * 5), top + 0.3 * len + Math.floor(i / 2) * 6];
    } else {
      const i = ui++;
      pos = [(i % 2 ? 1 : -1) * Math.min(span * 0.4, 5), top + 0.2 * len + Math.floor(i / 2) * 6];
    }
    const grade = m.engineering?.level ?? 0;
    return {
      slot: m.slot,
      group,
      label: `${p.label}${m.engineering ? `, grade ${grade}` : ""}`,
      short: markShort(m.slot, group),
      grade,
      x: X(pos[0]),
      y: Y(pos[1]),
      r: RADIUS[group],
      // Placed by the outline: moves least. Core marks keep to the centre line more than the rest.
      weight: at ? 0.25 : group === "core" ? 0.5 : 1,
    };
  });

  // Push touching marks apart, a little each round, until none touch.
  for (let round = 0; round < 300; round++) {
    let moved = false;
    for (let i = 0; i < marks.length; i++) {
      for (let j = i + 1; j < marks.length; j++) {
        const a = marks[i]!;
        const b = marks[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        const need = a.r + b.r + GAP;
        if (d >= need) continue;
        if (d < 1e-6) {
          // Same spot: apart sideways, left one to the left.
          dx = i % 2 === 0 ? 1 : -1;
          dy = 0.3;
          d = Math.hypot(dx, dy);
        }
        const push = (need - d) / 2 + 0.05;
        const wa = a.weight / (a.weight + b.weight);
        const wb = b.weight / (a.weight + b.weight);
        a.x -= (dx / d) * push * 2 * wa;
        a.y -= (dy / d) * push * 2 * wa;
        b.x += (dx / d) * push * 2 * wb;
        b.y += (dy / d) * push * 2 * wb;
        moved = true;
      }
    }
    for (const m of marks) {
      m.x = Math.min(w - m.r - 2, Math.max(m.r + 2, m.x));
      m.y = Math.min(h - m.r - 2, Math.max(m.r + 2, m.y));
    }
    if (!moved) break;
  }
  return marks.map(({ weight: _w, ...m }) => m);
}

export function EngShipOutline({
  ship,
  modules,
  picked,
  hovered,
  onPick,
  onHover,
  titleOf,
}: {
  ship: string;
  modules: EngModule[];
  picked: string | null;
  hovered?: string | null;
  onPick: (slot: string) => void;
  onHover?: (slot: string | null) => void;
  /** The hover text: the module's name and engineering. */
  titleOf?: (m: EngModule) => string;
}) {
  const o = SHIP_OUTLINES[ship.toLowerCase()];
  if (!o) {
    return (
      <p className="dim tiny eng-outline-none">
        No outline for this ship yet: its modules are listed beside.
      </p>
    );
  }
  const half: [number, number][] = [];
  for (let k = 0; k + 1 < o.half.length; k += 2) half.push([o.half[k]!, o.half[k + 1]!]);
  const full = [...half, ...half.slice(1, -1).reverse().map(([x, y]) => [-x, y] as [number, number])];
  const top = Math.min(...half.map((p) => p[1]));
  const bottom = Math.max(...half.map((p) => p[1]));
  const span = Math.max(...half.map((p) => p[0]), 1);
  const k = Math.min((W - 24) / (2 * span), (H - 24) / (bottom - top));
  const oy = 12 + (H - 24 - (bottom - top) * k) / 2;
  const X = (x: number) => W / 2 + x * k;
  const Y = (y: number) => oy + (y - top) * k;
  const marks = layoutMarks(o, modules);
  return (
    <svg className="eng-outline" viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Modules on the ship" onMouseLeave={() => onHover?.(null)}>
      <path className="eng-outline__hull" d={curvePath(full.map(([x, y]) => [X(x), Y(y)] as const))} />
      {marks.map((m) => {
        const cls = `eng-mark eng-mark--${m.group}${m.grade ? ` is-eng g${m.grade}` : ""}${picked === m.slot ? " is-picked" : ""}${hovered === m.slot ? " is-hover" : ""}`;
        // Not a tab stop (Fable review 2026-12-15, by the reader: ~35 marks stood ahead of the list): the list beside it
        // has every module and is the keyboard's way to pick one.
        return (
          <g
            key={m.slot}
            className={cls}
            role="button"
            tabIndex={-1}
            aria-label={m.label}
            aria-pressed={picked === m.slot}
            onClick={() => onPick(m.slot)}
            onMouseEnter={() => onHover?.(m.slot)}
            onFocus={() => onHover?.(m.slot)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onPick(m.slot);
              }
            }}
          >
            <title>{(titleOf && modules.find((x) => x.slot === m.slot) && titleOf(modules.find((x) => x.slot === m.slot)!)) || m.label}</title>
            {m.group === "hardpoint" ? (
              <rect x={m.x - m.r} y={m.y - m.r} width={2 * m.r} height={2 * m.r} rx="1.5" />
            ) : (
              <circle cx={m.x} cy={m.y} r={m.r} />
            )}
            {m.short ? (
              <text x={m.x} y={m.y + (m.short.length > 2 ? 2 : 2.5)} textAnchor="middle" className={m.short.length > 2 ? "is-long" : undefined}>
                {m.short}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
