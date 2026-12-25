/**
 * A star's asteroid belts on the System map: a slice of each belt crossing the row, curved round its star. Lit rocks in
 * three depths over dust, in the class's colour, as many as its mass per area says; the depths drift apart slowly with
 * Motion on "full". The same belt draws the same way every time.
 */
import { memo, useMemo } from "react";
import { DetailCard, KvList, KvRow } from "./bodyDetailKv";
import { motionLevel } from "./motionCore";
import { NAME_FONT, type MapBelt } from "./systemMapModel";
import type { MapBeltDTO, MapRingDTO } from "@shared/dto/systemMap";
import { LIGHT_SECOND_METERS } from "@shared/journalPhysics";
import { rng } from "@shared/lookNoise";
import { planetSeed } from "@shared/planetLook";

type Cls = MapRingDTO["cls"];
/** Dust, the rocks' dark and lit sides. */
export const BELT_COLOURS: Record<Cls, { dust: string; dark: string; lit: string }> = {
  icy: { dust: "#9fc4dc", dark: "#4d6b80", lit: "#dff0fa" },
  rocky: { dust: "#9c8467", dark: "#453829", lit: "#b89c7c" },
  metalrich: { dust: "#a8714e", dark: "#4b2e20", lit: "#cf9269" },
  metallic: { dust: "#c2ab70", dark: "#514732", lit: "#ecd79a" },
  other: { dust: "#a99870", dark: "#463e2c", lit: "#cdb988" },
};
export const BELT_CLASS_WORD: Record<Cls, string> = { icy: "Icy", rocky: "Rocky", metalrich: "Metal rich", metallic: "Metallic", other: "" };

/** Half the height of the slice drawn, map units. */
export const BELT_HALF_H = 25;
/** The bend: the slice's radius, much tighter than the real orbit, so it reads as going round the star. */
const BEND = 74;

/** 0 the thinnest belts … 1 the densest: log10 kg/m² runs from about -1 to 4 in the journals, half of them over 3.8. */
export function beltDensity(b: MapBeltDTO): number {
  const area = Math.PI * ((b.outerRadM ?? 0) ** 2 - (b.innerRadM ?? 0) ** 2);
  if (!b.massMt || !(area > 0)) return 0.6;
  return Math.min(1, Math.max(0, (Math.log10((b.massMt * 1e9) / area) + 1) / 5));
}

/** A rock's outline about (0, 0), its longest half about 1. */
export function rockOutline(rnd: () => number): (readonly [number, number])[] {
  const long = 0.68 + rnd() * 0.3;
  const turn = rnd() * Math.PI;
  const corners = 6 + Math.floor(rnd() * 3);
  return Array.from({ length: corners }, (_, k) => {
    const a = (k / corners) * 2 * Math.PI + (rnd() - 0.5) * 0.5;
    const out = 0.78 + rnd() * 0.32;
    const px = Math.cos(a) * out;
    const py = Math.sin(a) * out * long;
    return [px * Math.cos(turn) - py * Math.sin(turn), px * Math.sin(turn) + py * Math.cos(turn)] as const;
  });
}

interface Depth {
  dark: string;
  lit: string;
  opacity: number;
  sway: number;
  seconds: number;
}

/** Each depth's rocks as two paths about (0, 0): the whole rocks, and their sides turned to the star (on the left). */
function depthsOf(b: MapBelt): { dust: string; depths: Depth[] } {
  const rnd = rng(planetSeed(`belt ${b.id} ${b.belt.name}`));
  const full = beltDensity(b.belt);
  const half = b.w / 2 - 4;
  const place = () => {
    // Along the slice, and across it: densest in the middle, thinning out to its edges and ends.
    const along = (rnd() + rnd() - 1) * BELT_HALF_H;
    const across = ((rnd() + rnd() + rnd()) / 1.5 - 1) * half;
    return [across - (BEND - Math.sqrt(BEND * BEND - along * along)), along] as const;
  };
  let dust = "";
  for (let i = 0; i < 50 + full * 130; i++) {
    const [x, y] = place();
    dust += `M ${x.toFixed(1)} ${y.toFixed(1)} h 0.01 `;
  }
  const depths = [
    { n: 12 + full * 34, r: 0.8, opacity: 0.65, sway: 1.4, seconds: 95 },
    { n: 6 + full * 16, r: 1.6, opacity: 0.9, sway: 2.2, seconds: 74 },
    { n: 2 + full * 6, r: 2.9, opacity: 1, sway: 3.2, seconds: 58 },
  ].map(({ n, r, ...rest }) => {
    let dark = "";
    let lit = "";
    for (let i = 0; i < n; i++) {
      const [x, y] = place();
      const size = r * (0.7 + rnd() * 0.75);
      const pts = rockOutline(rnd).map(([px, py]) => [px * size, py * size] as const);
      const poly = (k: number, dx: number, dy: number) =>
        `M ${pts.map(([px, py]) => `${(x + dx + px * k).toFixed(2)} ${(y + dy + py * k).toFixed(2)}`).join(" L ")} Z `;
      dark += poly(1, 0, 0);
      lit += poly(0.66, -size * 0.24, -size * 0.16);
    }
    return { dark, lit, ...rest };
  });
  return { dust, depths };
}

export function beltTitle(b: MapBeltDTO): string {
  const cls = b.cls ? BELT_CLASS_WORD[b.cls] : "";
  const ls = (m: number) => (m / LIGHT_SECOND_METERS).toLocaleString("en-US", { maximumFractionDigits: m < 100 * LIGHT_SECOND_METERS ? 1 : 0 });
  const parts = [`${b.name}: ${cls ? `${cls.toLowerCase()} asteroid belt` : "asteroid belt"}`];
  if (b.innerRadM && b.outerRadM) parts.push(`${ls(b.innerRadM)}–${ls(b.outerRadM)} ls from its star`);
  if (b.clusters > 0) parts.push(`${b.clusters} cluster${b.clusters === 1 ? "" : "s"} found`);
  return parts.join(" — ");
}

export const Belt = memo(function Belt({
  b,
  selected,
  onSelect,
}: {
  b: MapBelt;
  selected: boolean;
  onSelect?: (id: number) => void;
}) {
  const { dust, depths } = useMemo(() => depthsOf(b), [b]);
  const colours = BELT_COLOURS[b.belt.cls ?? "other"];
  const moving = motionLevel() === "full";
  // A thick stroke along the slice, fading to both ends (smBeltFade), as its haze.
  const y = BELT_HALF_H;
  const x = -(BEND - Math.sqrt(BEND * BEND - y * y));
  const haze = `M ${x.toFixed(2)} ${-y} A ${BEND} ${BEND} 0 0 1 ${x.toFixed(2)} ${y}`;
  return (
    <g
      className="system-map-belt"
      style={{ cursor: "pointer" }}
      transform={`translate(${b.cx} ${b.cy})`}
      onClick={(ev) => {
        ev.stopPropagation();
        onSelect?.(b.id);
      }}
    >
      <rect x={-b.w / 2} y={-y - 3} width={b.w} height={2 * y + 18} fill="#000000" fillOpacity={0.01} />
      {selected ? (
        <rect x={-b.w / 2 - 1} y={-y - 4} width={b.w + 2} height={2 * y + 8} rx={7} fill="none" stroke="#ffb347" strokeWidth={1.6} />
      ) : null}
      <g pointerEvents="none">
        <g mask="url(#smBeltFade)">
          {[1, 0.6, 0.28].map((k) => (
            <path key={k} d={haze} fill="none" stroke={colours.dust} strokeWidth={(b.w - 6) * k} opacity={0.13} />
          ))}
        </g>
        <path d={dust} stroke={colours.dust} strokeWidth={0.7} strokeLinecap="round" opacity={0.75} />
        {depths.map((d, i) => (
          <g key={i} opacity={d.opacity}>
            <path d={d.dark} fill={colours.dark} />
            <path d={d.lit} fill={colours.lit} />
            {moving ? (
              <animateTransform
                attributeName="transform"
                type="rotate"
                values={`${-d.sway} ${-BEND} 0;${d.sway} ${-BEND} 0;${-d.sway} ${-BEND} 0`}
                dur={`${d.seconds}s`}
                calcMode="spline"
                keyTimes="0;0.5;1"
                keySplines="0.45 0 0.55 1;0.45 0 0.55 1"
                repeatCount="indefinite"
              />
            ) : null}
          </g>
        ))}
        <text x={0} y={y + 11} textAnchor="middle" fill={colours.lit} fillOpacity={0.85} fontSize={NAME_FONT - 1.5} fontWeight={600} stroke="#07080c" strokeWidth={3} paintOrder="stroke">
          {b.belt.name}
        </text>
      </g>
      <title>{beltTitle(b.belt)}</title>
    </g>
  );
});

/** Fades a belt's haze to its ends. Once per <svg> (SystemMapDefs). */
export function BeltDefs() {
  return (
    <>
      <linearGradient id="smBeltFadeLine" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
        <stop offset="50%" stopColor="#ffffff" stopOpacity="1" />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
      </linearGradient>
      <mask id="smBeltFade" maskUnits="userSpaceOnUse" x={-60} y={-BELT_HALF_H} width={120} height={2 * BELT_HALF_H}>
        <rect x={-60} y={-BELT_HALF_H} width={120} height={2 * BELT_HALF_H} fill="url(#smBeltFadeLine)" />
      </mask>
    </>
  );
}

const MOON_MASS_MT = 7.342e13;
function beltMass(mt: number): string {
  const moons = mt / MOON_MASS_MT;
  return moons >= 0.01
    ? `${moons.toLocaleString("en-US", { maximumSignificantDigits: 3 })} Moon masses`
    : `${mt.toLocaleString("en-US", { maximumSignificantDigits: 3 })} Mt`;
}

/** The side panel for a belt. */
export function BeltDetail({ belt, starName }: { belt: MapBeltDTO; starName: string }) {
  const ls = (m: number) => `${(m / LIGHT_SECOND_METERS).toLocaleString("en-US", { maximumFractionDigits: 2 })} ls`;
  const { innerRadM: inner, outerRadM: outer, massMt } = belt;
  return (
    <div className="body-detail-stack">
      <h4 className="body-detail-title">{belt.name}</h4>
      <DetailCard title="Asteroid belt">
        <KvList>
          <KvRow label="Star" value={starName} />
          <KvRow label="Type" value={belt.cls ? BELT_CLASS_WORD[belt.cls] : null} hint="From the star's scan (RingClass)." />
          <KvRow label="Clusters found" value={belt.clusters || "None yet"} hint="Belt clusters the FSS or an auto-scan has found." />
          <KvRow label="Inner edge" value={inner ? ls(inner) : null} hint="From its star." />
          <KvRow label="Outer edge" value={outer ? ls(outer) : null} hint="From its star." />
          <KvRow label="Width" value={inner && outer ? ls(outer - inner) : null} />
          <KvRow label="Mass" value={massMt ? beltMass(massMt) : null} hint={massMt ? `${massMt.toLocaleString("en-US")} Mt` : undefined} />
        </KvList>
        {belt.cls ? null : <p className="dim small">Only its clusters are known: scan the star for its type, size and mass.</p>}
      </DetailCard>
    </div>
  );
}
