/**
 * Placeholder pictures for the System map's planets that have no generated look yet (owner 2026-12-10: "on the system
 * map we have the gas giants generated, but the other bodies are not, we will do some placeholders for now"):
 * - icy: a snowflake;
 * - rocky: a rock on a flat bottom, in the rocky colours (owner 2026-12-10, second look: "changed my mind, create a
 *   simple rock");
 * - rocky ice: the same snowflake and rock cut along a diameter by a thin line, half a snowflake top left, half a rock
 *   bottom right, both in the icy colours;
 * - high metal content and metal-rich: six ingots stacked 3 / 2 / 1, seen from the top right;
 * - ammonia world: the NH3 molecule, nitrogen in the middle and three hydrogens around it (owner's picture);
 * - the rest by common sense: Earth-like a leaf (a living world), water world a drop, each in its type's colours
 *   (SystemMapDrawing bodyColours). Gas and water giants keep their generated disc; anything else keeps its letter.
 * Drawn in the node's own units: a body of radius r gets a picture inside about 0.85 r.
 */
import type { ReactElement } from "react";

export type BodyGlyphKind = "ice" | "rock" | "rockIce" | "metal" | "life" | "water" | "ammonia";

/** The picture for a map label (SystemMapParts shortLabel: I, RI, R, HMC, MR, ELW, WW, AW ...); null keeps the letter. */
export function bodyGlyphOf(label: string): BodyGlyphKind | null {
  const l = label.replace(/[*+]/g, "");
  if (l === "I") return "ice";
  if (l === "RI") return "rockIce";
  if (l === "R") return "rock";
  if (l === "HMC" || l === "MR") return "metal";
  if (l === "ELW") return "life";
  if (l === "WW") return "water";
  if (l === "AW") return "ammonia";
  return null;
}

/** Below this radius the pictures turn to smudges: the letter instead. */
export const GLYPH_MIN_R = 6;

const f = (v: number) => v.toFixed(2);

/** Mixes a #rrggbb toward white (t > 0) or black (t < 0). */
export function shade(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(t >= 0 ? c + (255 - c) * t : c * (1 + t)));
  return `#${ch.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

type Pt = [number, number];
type Seg = [Pt, Pt];

/*
  The rocky-ice cut: the diameter from bottom left to top right. In the picture's own units (y down) a point is on the
  top-left side when x + y < 0, on the bottom-right side when x + y > 0.
*/
const side = ([x, y]: Pt) => x + y;

/** The part of a segment on one side of the cut (`keep` -1 top left, 1 bottom right), or null. */
export function clipSegment([a, b]: Seg, keep: -1 | 1): Seg | null {
  const sa = side(a) * keep;
  const sb = side(b) * keep;
  if (sa >= 0 && sb >= 0) return [a, b];
  if (sa < 0 && sb < 0) return null;
  const t = sa / (sa - sb);
  const m: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return sa >= 0 ? [a, m] : [m, b];
}

/** The part of a polygon on one side of the cut (one-plane Sutherland-Hodgman); empty when none of it is. */
export function clipPolygon(poly: Pt[], keep: -1 | 1): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const sa = side(a) * keep;
    const sb = side(b) * keep;
    if (sa >= 0) out.push(a);
    // A corner on the cut is kept above and is no crossing: strict signs, or it would be added twice.
    if ((sa > 0 && sb < 0) || (sa < 0 && sb > 0)) {
      const t = sa / (sa - sb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out.length >= 3 ? out : [];
}

/** Six arms, two twigs each, in units of the body's radius around its middle. */
export function snowflakeSegments(): Seg[] {
  const arm = 0.74;
  const twig = 0.24;
  const segs: Seg[] = [];
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 - Math.PI / 2;
    const [ux, uy] = [Math.cos(a), Math.sin(a)];
    segs.push([[0, 0], [ux * arm, uy * arm]]);
    for (const at of [0.45, 0.72]) {
      const [bx, by] = [ux * arm * at, uy * arm * at];
      const len = twig * (at > 0.6 ? 0.75 : 1);
      for (const s of [-1, 1]) {
        const b = a + (s * Math.PI) / 4;
        segs.push([[bx, by], [bx + Math.cos(b) * len, by + Math.sin(b) * len]]);
      }
    }
  }
  return segs;
}

function Snowflake({ cx, cy, r, colour, keep }: { cx: number; cy: number; r: number; colour: string; keep?: -1 | 1 }) {
  const segs = snowflakeSegments()
    .map((s) => (keep ? clipSegment(s, keep) : s))
    .filter((s): s is Seg => !!s);
  const d = segs.map(([a, b]) => `M ${f(cx + a[0] * r)} ${f(cy + a[1] * r)} L ${f(cx + b[0] * r)} ${f(cy + b[1] * r)}`).join(" ");
  return <path d={d} fill="none" stroke={colour} strokeWidth={Math.max(0.9, r * 0.1)} strokeLinecap="round" strokeLinejoin="round" />;
}

/*
  A low boulder on a flat bottom, lit from the top left: a top face, a front-left face and a darker front-right face,
  meeting on a ridge. In units of the body's radius around its middle; every corner within 0.82 r.
*/
export const ROCK: { top: Pt[]; left: Pt[]; right: Pt[] } = (() => {
  const k = 0.9;
  const P = (x: number, y: number): Pt => [x * k, y * k];
  const A = P(-0.78, 0.48);
  const A2 = P(-0.8, 0.12);
  const B = P(-0.62, -0.18);
  const C = P(-0.32, -0.45);
  const D = P(0.02, -0.56);
  const E = P(0.38, -0.44);
  const F = P(0.66, -0.12);
  const F2 = P(0.78, 0.2);
  const G = P(0.74, 0.48);
  const ridgeL = P(-0.42, 0);
  const ridgeR = P(0.06, -0.14);
  const foot = P(-0.1, 0.48);
  return {
    top: [B, C, D, E, F, ridgeR, ridgeL],
    left: [A, A2, B, ridgeL, foot],
    right: [foot, ridgeL, ridgeR, F, F2, G],
  };
})();

/** `light` the top face, `mid` the front-left, a darker `mid` the front-right, `edge` the lines between faces. */
function Rock({ cx, cy, r, light, mid, edge, keep }: { cx: number; cy: number; r: number; light: string; mid: string; edge: string; keep?: -1 | 1 }) {
  const sw = Math.max(0.4, r * 0.045);
  const faces: Array<[Pt[], string]> = [
    [ROCK.top, light],
    [ROCK.left, mid],
    [ROCK.right, shade(mid, -0.35)],
  ];
  return (
    <g>
      {faces.map(([poly, fill], i) => {
        const pts = keep ? clipPolygon(poly, keep) : poly;
        if (!pts.length) return null;
        return (
          <polygon
            key={i}
            points={pts.map(([x, y]) => `${f(cx + x * r)},${f(cy + y * r)}`).join(" ")}
            fill={fill}
            stroke={edge}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        );
      })}
    </g>
  );
}

/** Half a snowflake top left, half a rock bottom right, the cut drawn as a thin line across the disc. */
function RockIce({ cx, cy, r, colours }: { cx: number; cy: number; r: number; colours: { fill: string; stroke: string; text: string } }) {
  const c = Math.SQRT1_2 * r * 0.96;
  return (
    <g>
      <Rock cx={cx} cy={cy} r={r} light={colours.text} mid={colours.stroke} edge={colours.fill} keep={1} />
      <Snowflake cx={cx} cy={cy} r={r} colour={colours.text} keep={-1} />
      <line x1={f(cx - c)} y1={f(cy + c)} x2={f(cx + c)} y2={f(cy - c)} stroke={colours.text} strokeWidth={Math.max(0.5, r * 0.05)} strokeLinecap="round" />
    </g>
  );
}

/*
  One ingot in its own units: the front a trapezoid (bottom 1 wide, top inset 0.14 each side, 0.5 high), pushed back
  toward the top right by (0.26, -0.2): from there the top and the right side show.
*/
const INGOT = { w: 1, inset: 0.14, h: 0.5, dx: 0.26, dy: -0.2, gap: 0.04 };
/** Bottom-left corners of the six, drawn back to front: 3 on the floor, 2 across their joins, 1 on top. */
const STACK: Array<[number, number]> = (() => {
  const { w, h, gap } = INGOT;
  const step = w + gap;
  return [
    [0, 0],
    [step, 0],
    [2 * step, 0],
    [step / 2, -h],
    [step * 1.5, -h],
    [step, -2 * h],
  ];
})();
const STACK_W = 3 * INGOT.w + 2 * INGOT.gap + INGOT.dx;
const STACK_H = 3 * INGOT.h - INGOT.dy;

/** `light` the fronts, `mid` the right sides, `edge` the lines between bars (the disc's dark fill). */
function Ingots({ cx, cy, r, light, mid, edge }: { cx: number; cy: number; r: number; light: string; mid: string; edge: string }) {
  // 1.62 r wide: the bottom corners stay inside the disc's rim (checked in tests/systemMapGlyphs).
  const s = (1.62 * r) / STACK_W;
  // The stack's middle on the body's middle.
  const ox = cx - (STACK_W * s) / 2;
  const oy = cy + (STACK_H * s) / 2;
  const P = (x: number, y: number) => `${f(ox + x * s)},${f(oy + y * s)}`;
  const { w, inset, h, dx, dy } = INGOT;
  const top = shade(light, 0.45);
  const sw = Math.max(0.4, r * 0.045);
  const parts: ReactElement[] = [];
  STACK.forEach(([x, y], i) => {
    const front = [P(x, y), P(x + w, y), P(x + w - inset, y - h), P(x + inset, y - h)].join(" ");
    const lid = [P(x + inset, y - h), P(x + w - inset, y - h), P(x + w - inset + dx, y - h + dy), P(x + inset + dx, y - h + dy)].join(" ");
    const right = [P(x + w, y), P(x + w + dx, y + dy), P(x + w - inset + dx, y - h + dy), P(x + w - inset, y - h)].join(" ");
    parts.push(
      <g key={i}>
        <polygon points={right} fill={mid} stroke={edge} strokeWidth={sw} strokeLinejoin="round" />
        <polygon points={lid} fill={top} stroke={edge} strokeWidth={sw} strokeLinejoin="round" />
        <polygon points={front} fill={light} stroke={edge} strokeWidth={sw} strokeLinejoin="round" />
      </g>,
    );
  });
  return <g>{parts}</g>;
}

/** A leaf with its midrib, leaning right. */
function Leaf({ cx, cy, r, colour }: { cx: number; cy: number; r: number; colour: string }) {
  const k = r * 0.68;
  const P = (x: number, y: number) => `${f(cx + x * k)} ${f(cy + y * k)}`;
  const outline = `M ${P(-0.75, 0.75)} C ${P(-0.85, -0.2)} ${P(-0.1, -0.85)} ${P(0.8, -0.8)} C ${P(0.85, 0.1)} ${P(0.2, 0.85)} ${P(-0.75, 0.75)} Z`;
  const rib = `M ${P(-0.9, 0.9)} L ${P(0.45, -0.45)}`;
  return (
    <g>
      <path d={outline} fill={colour} fillOpacity={0.85} />
      <path d={rib} fill="none" stroke={shade(colour, -0.65)} strokeWidth={Math.max(0.7, r * 0.07)} strokeLinecap="round" />
    </g>
  );
}

/** A drop with a highlight. */
function Drop({ cx, cy, r, colour }: { cx: number; cy: number; r: number; colour: string }) {
  const k = r * 0.78;
  const P = (x: number, y: number) => `${f(cx + x * k)} ${f(cy + y * k)}`;
  const d = `M ${P(0, -0.95)} C ${P(0.3, -0.5)} ${P(0.58, -0.15)} ${P(0.58, 0.25)} A ${f(0.58 * k)} ${f(0.58 * k)} 0 0 1 ${P(-0.58, 0.25)} C ${P(-0.58, -0.15)} ${P(-0.3, -0.5)} ${P(0, -0.95)} Z`;
  const shine = `M ${P(-0.3, 0.1)} A ${f(0.32 * k)} ${f(0.32 * k)} 0 0 0 ${P(-0.05, 0.5)}`;
  return (
    <g>
      <path d={d} fill={colour} fillOpacity={0.9} />
      <path d={shine} fill="none" stroke={shade(colour, 0.7)} strokeWidth={Math.max(0.7, r * 0.08)} strokeLinecap="round" />
    </g>
  );
}

/*
  NH3 as in the owner's picture: nitrogen in the middle, one hydrogen above, two below left and right, joined by grey
  bonds; the usual model colours (nitrogen blue, hydrogen white). In units of the body's radius around its middle.
*/
export const NH3 = {
  n: { at: [0, 0.04] as Pt, r: 0.25 },
  h: [
    { at: [0, -0.54] as Pt, r: 0.17 },
    { at: [-0.54, 0.36] as Pt, r: 0.18 },
    { at: [0.54, 0.36] as Pt, r: 0.18 },
  ],
  nitrogen: "#2f6fd8",
  hydrogen: "#e6eaf0",
  bond: "#a9b0bb",
};

/** A ball with a highlight toward the top left: reads as a sphere at 10 px without a gradient. */
function Atom({ x, y, r, colour }: { x: number; y: number; r: number; colour: string }) {
  return (
    <g>
      <circle cx={f(x)} cy={f(y)} r={f(r)} fill={colour} stroke={shade(colour, -0.45)} strokeWidth={f(Math.max(0.3, r * 0.12))} />
      <circle cx={f(x - r * 0.32)} cy={f(y - r * 0.32)} r={f(r * 0.34)} fill={shade(colour, 0.6)} fillOpacity={0.85} />
    </g>
  );
}

function Molecule({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const P = ([x, y]: Pt): Pt => [cx + x * r, cy + y * r];
  const [nx, ny] = P(NH3.n.at);
  return (
    <g>
      {NH3.h.map((h, i) => {
        const [hx, hy] = P(h.at);
        return <line key={`b${i}`} x1={f(nx)} y1={f(ny)} x2={f(hx)} y2={f(hy)} stroke={NH3.bond} strokeWidth={f(Math.max(0.6, r * 0.09))} strokeLinecap="round" />;
      })}
      {NH3.h.map((h, i) => {
        const [hx, hy] = P(h.at);
        return <Atom key={`h${i}`} x={hx} y={hy} r={h.r * r} colour={NH3.hydrogen} />;
      })}
      <Atom x={nx} y={ny} r={NH3.n.r * r} colour={NH3.nitrogen} />
    </g>
  );
}

/**
 * The placeholder picture of a body, or null (draw the letter). `text` is the type's light colour, `stroke` its edge
 * colour, `fill` the disc's (bodyColours).
 */
export function BodyGlyph({
  kind,
  cx,
  cy,
  r,
  colours,
}: {
  kind: BodyGlyphKind;
  cx: number;
  cy: number;
  r: number;
  colours: { fill: string; stroke: string; text: string };
}) {
  const inner = (() => {
    switch (kind) {
      case "ice":
        return <Snowflake cx={cx} cy={cy} r={r} colour={colours.text} />;
      case "rock":
        return <Rock cx={cx} cy={cy} r={r} light={colours.text} mid={colours.stroke} edge={colours.fill} />;
      case "rockIce":
        return <RockIce cx={cx} cy={cy} r={r} colours={colours} />;
      case "metal":
        return <Ingots cx={cx} cy={cy} r={r} light={colours.text} mid={colours.stroke} edge={colours.fill} />;
      case "life":
        return <Leaf cx={cx} cy={cy} r={r} colour={colours.text} />;
      case "water":
        return <Drop cx={cx} cy={cy} r={r} colour={colours.text} />;
      case "ammonia":
        return <Molecule cx={cx} cy={cy} r={r} />;
    }
  })();
  return (
    <g className={`system-map-glyph system-map-glyph--${kind}`} pointerEvents="none">
      {inner}
    </g>
  );
}
