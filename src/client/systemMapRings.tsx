/**
 * A planet's rings on the System map (1.4.7; owner 2026-12-13 overnight list "Rings and moons look"): each ring a band
 * at its real distance from the planet (inner and outer radius, squeezed so the widest set fits beside the disc), in
 * its class's colour (icy pale blue-white, rocky tan, metal-rich rust, metallic gold-grey), as dense as its mass per
 * area says. Measured on the owner's scans (6,187 rings): density log10(kg/m²) is mostly 3.9-4.0, with a thin tail to
 * about -0.3 (thin icy rings); inner edge ≈ 1.8 planet radii, outer ≈ 3.3 (95 % under 7.2).
 * A planet with only a ring count (another commander's record) keeps the old single ring.
 */
import type { MapRingDTO } from "@shared/dto/systemMap";

export const RING_COLOUR: Record<MapRingDTO["cls"], string> = {
  icy: "#d7e7f4",
  rocky: "#b9a389",
  metalrich: "#a47b5c",
  metallic: "#cdb67c",
  other: "#d8c39a",
};

const RING_NAME: Record<MapRingDTO["cls"], string> = {
  icy: "icy",
  rocky: "rocky",
  metalrich: "metal-rich",
  metallic: "metallic",
  other: "ring",
};

export interface RingBand {
  rx: number;
  ry: number;
  width: number;
  colour: string;
  opacity: number;
}

/** Bands for a planet drawn with radius `r` (px) whose real radius is `bodyRadM`; [] when the data can't place them. */
export function ringBands(rings: readonly MapRingDTO[] | undefined, bodyRadM: number | undefined, r: number): RingBand[] {
  if (!rings?.length || !bodyRadM || bodyRadM <= 0) return [];
  const maxOut = Math.max(...rings.map((x) => x.outerRadM / bodyRadM));
  if (!(maxOut > 1)) return [];
  // From the planet's edge to the outermost ring edge: the old single ring's reach (r + 9), so neighbours keep clear.
  const span = Math.min(12, Math.max(6, r * 0.7));
  const px = (d: number) => r + 1.5 + ((Math.max(1, d / bodyRadM) - 1) / (maxOut - 1)) * span;
  return rings
    .filter((x) => x.outerRadM > x.innerRadM)
    .map((x) => {
      const a = px(x.innerRadM);
      const b = px(x.outerRadM);
      const area = Math.PI * (x.outerRadM ** 2 - x.innerRadM ** 2);
      const ld = x.massMt > 0 && area > 0 ? Math.log10((x.massMt * 1e9) / area) : 0;
      const t = Math.min(1, Math.max(0, (ld - 1) / 3));
      const rx = (a + b) / 2;
      return { rx, ry: Math.max(2.5, rx * 0.3), width: Math.max(1, b - a), colour: RING_COLOUR[x.cls], opacity: 0.3 + 0.55 * t };
    });
}

/** "2 rings: icy, metal-rich" for the hover text. */
export function ringWords(rings: readonly MapRingDTO[] | undefined, count: number): string {
  if (!rings?.length) return `${count} ring${count === 1 ? "" : "s"}`;
  return `${rings.length} ring${rings.length === 1 ? "" : "s"}: ${rings.map((x) => RING_NAME[x.cls]).join(", ")}`;
}

/** The far half of each band (behind the disc). */
export function RingBack({ bands, cx, cy, tilt }: { bands: RingBand[]; cx: number; cy: number; tilt: string }) {
  return (
    <g pointerEvents="none" transform={tilt}>
      {bands.map((b, i) => (
        <ellipse key={i} cx={cx} cy={cy} rx={b.rx} ry={b.ry} fill="none" stroke={b.colour} strokeWidth={b.width} opacity={b.opacity * 0.55} />
      ))}
    </g>
  );
}

/** The near half of each band (over the disc). */
export function RingFront({ bands, cx, cy, tilt }: { bands: RingBand[]; cx: number; cy: number; tilt: string }) {
  return (
    <g pointerEvents="none" transform={tilt}>
      {bands.map((b, i) => (
        <path
          key={i}
          d={`M ${cx - b.rx} ${cy} A ${b.rx} ${b.ry} 0 0 0 ${cx + b.rx} ${cy}`}
          fill="none"
          stroke={b.colour}
          strokeWidth={b.width}
          opacity={b.opacity}
        />
      ))}
    </g>
  );
}
