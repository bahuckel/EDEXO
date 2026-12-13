/**
 * A ship from above with every module where it sits, for the Engineering tab (1.4.7; owner 2026-12-12: "Each module
 * shown on the ship outline we have in the HUD"). The HUD's outlines and slot places (shared/shipOutlines.ts) and its
 * curve (hud/sections/curvePath.ts), drawn larger: each module a mark, engineered ones lit with their grade, the
 * chosen one ringed; a click picks it. A slot the data does not place keeps the HUD's fallback spot.
 */
import { SHIP_OUTLINES, type ShipOutline as Outline } from "@shared/shipOutlines";
import { partOf } from "@shared/shipDamage";
import type { EngModule } from "@shared/engineeringState";
import { curvePath } from "../hud/sections/curvePath";

const W = 300;
const H = 360;
const CORE_ALONG: Record<string, number> = {
  Radar: 0.14,
  LifeSupport: 0.27,
  PowerDistributor: 0.4,
  PowerPlant: 0.52,
  FrameShiftDrive: 0.64,
  FuelTank: 0.76,
  MainEngines: 0.9,
};

function slotAt(o: Outline, slot: string): readonly [number, number] | null {
  return o.slots[slot] ?? o.slots[slot.replace(/_Size\d+$/, "")] ?? null;
}

export function EngShipOutline({
  ship,
  modules,
  picked,
  onPick,
}: {
  ship: string;
  modules: EngModule[];
  picked: string | null;
  onPick: (slot: string) => void;
}) {
  const o = SHIP_OUTLINES[ship.toLowerCase()];
  const parts = modules
    .map((m) => ({ m, p: partOf(m.slot, m.item) }))
    .filter((x): x is { m: EngModule; p: NonNullable<ReturnType<typeof partOf>> } => x.p != null);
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
  const len = bottom - top;
  let wi = 0;
  let ui = 0;
  let li = 0;
  const place = (m: EngModule, group: string): [number, number] => {
    const at = slotAt(o, m.slot);
    if (at) return [at[0], at[1]];
    if (group === "core") return [0, top + (CORE_ALONG[m.slot] ?? 0.5) * len];
    if (group === "hardpoint") {
      const i = wi++;
      const side = i % 2 === 0 ? -1 : 1;
      return [side * Math.min(span * 0.6, 8 + Math.floor(i / 2) * 5), top + 0.3 * len + Math.floor(i / 2) * 6];
    }
    if (group === "utility") {
      const i = ui++;
      return [(i % 2 ? 1 : -1) * Math.min(span * 0.4, 5), top + 0.2 * len + Math.floor(i / 2) * 6];
    }
    const i = li++;
    return [(i % 2 ? 1 : -1) * 3, top + 0.38 * len + Math.floor(i / 2) * 4];
  };
  return (
    <svg className="eng-outline" viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Modules on the ship">
      <path className="eng-outline__hull" d={curvePath(full.map(([x, y]) => [X(x), Y(y)] as const))} />
      {parts.map(({ m, p }) => {
        if (m.slot === "Armour") return null;
        const [x, y] = place(m, p.group);
        const g = m.engineering?.level ?? 0;
        const r = p.group === "core" ? 7 : p.group === "hardpoint" ? 6 : p.group === "utility" ? 4.5 : 5;
        const cls = `eng-mark eng-mark--${p.group}${g ? ` is-eng g${g}` : ""}${picked === m.slot ? " is-picked" : ""}`;
        const label = `${p.label}${m.engineering ? `, grade ${g}` : ""}`;
        return (
          <g
            key={m.slot}
            className={cls}
            role="button"
            tabIndex={0}
            aria-label={label}
            aria-pressed={picked === m.slot}
            onClick={() => onPick(m.slot)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onPick(m.slot);
              }
            }}
          >
            <title>{label}</title>
            {p.group === "hardpoint" ? (
              <rect x={X(x) - r} y={Y(y) - r} width={2 * r} height={2 * r} rx="1.5" />
            ) : (
              <circle cx={X(x)} cy={Y(y)} r={r} />
            )}
            {g ? (
              <text x={X(x)} y={Y(y) + 3} textAnchor="middle">
                {g}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
