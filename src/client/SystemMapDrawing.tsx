/**
 * The system map drawing: the layout from `systemMapLayout.ts`, drawn to look like the game's map.
 * A schematic with the game's language:
 * - stars sized by class and radius, each with its own surface and what surrounds it (systemMapStars.tsx), the class letter
 *   inside, their full class under the name; their asteroid belts in place between the planets (systemMapBelts.tsx);
 * - planets and moons tinted by type with a placeholder picture inside (snowflake for ice, a rock for rocky, half of
 *   each for rocky ice, stacked ingots for metal, leaf / drop / NH3 molecule for Earth-like / water / ammonia worlds;
 *   systemMapGlyphs.tsx), else the type letter;
 * - a **full ring = atmosphere**, a **⅔ arc = landable** (the game's two blue marks);
 * - a badge with the biological signal count, orange with ×5 when first footfall pays;
 * - ▼ where the ship is, the planet's rings, and a faint grid behind it all;
 * - a green ring on a green gas giant: solid when confirmed or catalogued, dashed for a guess;
 * - gas giants drawn with their predicted look (owner, 2026-12-07): colours from the cloud ladder and the palette
 *   fitted on his photos, tinted by the system's main star (shared/gasGiantLook.ts); the belt pattern is
 *   illustrative, seeded per body.
 *
 * Every colour and stroke is an SVG attribute, never a CSS class: the snapshot camera clones the
 * SVG without its stylesheet, and a class-only stroke is why snapshots used to lose every line.
 */
import { useId } from "react";
import type { SystemMapBodyDetailDTO, SystemMapSnapshot } from "@shared/types";
import { RECORD_GOLD } from "./noticesClient";
import { MARK_PAD, NAME_FONT, type MapItem, type MapLayout, type StarClassKey } from "./systemMapLayout";
import { atmosphereRingColor } from "./planetDisplayUtils";
import { greenGiantLabel, type GreenGiantVerdict } from "@shared/greenGasGiant";
import { isGiantStarType, starTypeLabel } from "@shared/starTypeNames";
import { BodyGlyph, bodyGlyphOf, GLYPH_MIN_R } from "./systemMapGlyphs";
import { RingBack, RingFront, ringBands, ringWords } from "./systemMapRings";
import { brightestStar, predictGasGiantLook, rgbCss, type GasGiantLook } from "@shared/gasGiantLook";
import { isDefaultGreen } from "@shared/giantColours";
import { giantDisc, giantStripes, type ReadColours } from "@shared/giantRealLook";
import { PLANET_TEXTURE_H, PLANET_TEXTURE_W, planetKindOf, planetSeed, planetTurnSeconds, renderPlanetTexture, type PlanetKind } from "@shared/planetLook";
import { usePicture } from "./mapPictures";
import { motionLevel } from "./motionCore";
import { STAR_COLOURS, STAR_LIMB } from "./starLook";
import { Belt, BeltDefs } from "./systemMapBelts";
import { StarDisc } from "./systemMapStars";

/** The game's blue for the landable arc (and the atmosphere ring when its gas has no colour). */
export const MAP_BLUE = "#4aa3ff";
const LINE = "#7b8496";
const LINE_LIT = "#ffb347";
const NAME = "#a9a6b8";
const HALO = "#07080c";
export const MAP_BG = "#07080c";
/** The green gas giant ring (owner, 2026-10-09: "Mark GGGs on system map"). */
export const GGG_GREEN = "#6dff8f";

/** Solid for a confirmed or catalogued green, dashed for a likely one, dotted and fainter for a possible one. */
export function gggRingStyle(v: Pick<GreenGiantVerdict, "level">): { dash?: string; opacity: number } {
  if (v.level === "likely") return { dash: "5 3", opacity: 0.95 };
  if (v.level === "possible") return { dash: "2 3", opacity: 0.7 };
  return { opacity: 1 };
}

/** Body tints by type — the colours the old map and the body pills already use. */
export function bodyColours(label: string): { fill: string; stroke: string; text: string } {
  const bl = label.replace(/[*+]/g, "");
  if (bl === "ELW") return { fill: "#123d1f", stroke: "#4ade80", text: "#c6f6d5" };
  if (bl === "WW") return { fill: "#14305e", stroke: "#60a5fa", text: "#cfe2ff" };
  if (bl === "AW") return { fill: "#40340c", stroke: "#facc15", text: "#fff0a0" };
  if (bl === "I" || bl === "RI") return { fill: "#123a44", stroke: "#22d3ee", text: "#c9f6ff" };
  /*
    Owner, 2026-10-01 (D3): no accent orange for rock — a slight tint difference instead, rocky
    darker, HMC grey-brown; metal-rich a steel grey beside them.
  */
  if (bl === "R") return { fill: "#241c16", stroke: "#8f7258", text: "#dcc6ae" };
  if (bl === "HMC") return { fill: "#2b2925", stroke: "#a69a88", text: "#e4ddd2" };
  if (bl === "MR") return { fill: "#26272c", stroke: "#a9aebb", text: "#e2e4ea" };
  if (/GG/.test(bl)) return { fill: "#3a3022", stroke: "#c4a574", text: "#f0e0c4" };
  if (bl === "?") return { fill: "#1c1d24", stroke: "#8b909c", text: "#d4d6dc" };
  return { fill: "#33240f", stroke: "#fb923c", text: "#fdba74" };
}

function hasAtmosphere(det: SystemMapBodyDetailDTO | undefined): string | null {
  if (!det) return null;
  const raw = det.atmosphereType || det.atmosphere;
  const s = (raw ?? "").trim();
  if (!s || /^no\s*atmosphere/i.test(s) || s.toLowerCase() === "none") return null;
  return atmosphereRingColor(s) ?? MAP_BLUE;
}

/** The ⅔ arc, open on the right like the game's. */
function arcPath(cx: number, cy: number, r: number): string {
  const a0 = (60 * Math.PI) / 180;
  const a1 = (300 * Math.PI) / 180;
  const x0 = cx + r * Math.cos(a0);
  const y0 = cy + r * Math.sin(a0);
  const x1 = cx + r * Math.cos(a1);
  const y1 = cy + r * Math.sin(a1);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 1 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/** Gradients for every star class and the grid. Put once inside each <svg> that draws a map. */
export function SystemMapDefs() {
  return (
    <defs>
      {(Object.keys(STAR_COLOURS) as StarClassKey[]).map((k) => (
        <radialGradient key={k} id={`smStar-${k}`} cx="40%" cy="38%" r="65%">
          <stop offset="0%" stopColor={STAR_COLOURS[k].core} />
          <stop offset="100%" stopColor={STAR_COLOURS[k].edge} />
        </radialGradient>
      ))}
      <radialGradient id="smStarGlow" cx="50%" cy="50%" r="50%">
        <stop offset="55%" stopColor="#ffffff" stopOpacity="0.28" />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
      </radialGradient>
      {/* The limb of a drawn gas giant: clear in the middle, darker to the edge (the same in every map). */}
      <radialGradient id="smGasLimb" cx="50%" cy="50%" r="50%">
        <stop offset="62%" stopColor="#000000" stopOpacity="0" />
        <stop offset="100%" stopColor="#000000" stopOpacity="0.55" />
      </radialGradient>
      <radialGradient id="smStarLimb" cx="50%" cy="50%" r="50%">
        {STAR_LIMB.map(([at, dark]) => (
          <stop key={at} offset={`${at * 100}%`} stopColor="#000000" stopOpacity={dark} />
        ))}
      </radialGradient>
      <BeltDefs />
      <pattern id="smGrid" width="40" height="40" patternUnits="userSpaceOnUse">
        <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#5a7aa8" strokeOpacity="0.16" strokeWidth="1" />
      </pattern>
    </defs>
  );
}

/** The dark backdrop and its grid, reaching well past the map so panning never shows an edge. */
export function SystemMapGrid({ layout }: { layout: MapLayout }) {
  const m = Math.max(layout.width, layout.height) * 3 + 400;
  return (
    <g pointerEvents="none">
      <rect
        x={layout.minX - m}
        y={layout.minY - m}
        width={layout.width + 2 * m}
        height={layout.height + 2 * m}
        fill={MAP_BG}
      />
      <rect
        x={layout.minX - m}
        y={layout.minY - m}
        width={layout.width + 2 * m}
        height={layout.height + 2 * m}
        fill="url(#smGrid)"
      />
    </g>
  );
}

function Cross({
  cx,
  cy,
  r,
  stroke,
  width,
}: {
  cx: number;
  cy: number;
  r: number;
  stroke: string;
  width: number;
}) {
  const d = r * 0.72;
  return (
    <>
      <line
        x1={cx - d}
        y1={cy - d}
        x2={cx + d}
        y2={cy + d}
        stroke={stroke}
        strokeWidth={width}
        strokeLinecap="round"
      />
      <line
        x1={cx - d}
        y1={cy + d}
        x2={cx + d}
        y2={cy - d}
        stroke={stroke}
        strokeWidth={width}
        strokeLinecap="round"
      />
    </>
  );
}

export function itemTitle(it: MapItem, det: SystemMapBodyDetailDTO | undefined): string {
  const n = it.node;
  if (it.kind === "bary" || it.kind === "hub") {
    return it.inferred
      ? `Barycentre ${n.bodyName} (from the body names)`
      : `Barycentre${n.bodyName ? ` ${n.bodyName}` : ""}`;
  }
  const parts = [n.bodyName];
  if (it.starClass) {
    // A giant in words beside its notation ("M4 III · M red giant"), never the game's code ("M_RedGiant").
    const giant = det?.starType && isGiantStarType(det.starType) ? starTypeLabel(det.starType) : null;
    parts.push(det?.fullSpectralNotation || giant || det?.starType || "star");
    if (giant && det?.fullSpectralNotation) parts.push(giant);
  }
  else if (det?.planetClass) parts.push(det.planetClass);
  if (det?.landable) parts.push("landable");
  const atmo = det?.atmosphereType || det?.atmosphere;
  if (atmo && !/^no\s*atmosphere/i.test(atmo))
    parts.push(`${atmo} atmosphere`.replace(/atmosphere atmosphere/i, "atmosphere"));
  const bio = n.bioSignals ?? 0;
  if (bio > 0)
    parts.push(
      `${bio} biological signal${bio === 1 ? "" : "s"}${n.firstFootfallX5 ? ", first footfall ×5" : ""}`,
    );
  if ((n.rings ?? 0) > 0) parts.push(ringWords(det?.ringList, n.rings ?? 0));
  if (det?.green) parts.push(greenGiantLabel(det.green));
  const look = it.starClass ? null : lookOf(det, null);
  if (look && det?.giantColours) {
    const green = det.giantColours.findIndex(isDefaultGreen);
    parts.push(
      `drawn in its own cloud colours, read from the game${green >= 0 ? `: cloud layer ${green + 1} is the default green` : ""} (belt pattern generated)`,
    );
  } else if (look)
    parts.push(
      look.hiddenTempK != null && look.greenStop != null
        ? `drawn from its measured hidden temperature of ${+look.hiddenTempK.toFixed(2)} K: cloud layer ${look.greenStop + 1} sits exactly on a colour border and keeps the default green${look.greenStop === 1 ? "; the pink beside it is the game's colour curve overshooting" : ""} (belt pattern generated)`
        : look.nudge === "always" && look.nudgeRangeK
        ? `drawn as predicted (its clouds use a hidden temperature of ${look.nudgeRangeK[0]}-${Math.round(look.nudgeRangeK[1])} K; the middle is shown; belt pattern generated)`
        : look.greenStop != null
          ? `drawn as predicted: cloud layer ${look.greenStop + 1} sits exactly on a colour border and keeps the default green${look.blend === "spline" && look.greenStop === 1 ? "; the pink beside it is the game's colour curve overshooting" : ""} (belt pattern generated)`
          : "drawn as predicted (cloud layers from its temperature and density; belt pattern generated)",
    );
  if (n.youAreHere) parts.push("you are here");
  return parts.join(" — ");
}

export function SystemMapDrawing({
  layout,
  map,
  dimmed,
  selectedId = null,
  recordIds,
  chain,
  onSelect,
  onSelectBelt,
  onHover,
}: {
  layout: MapLayout;
  map: SystemMapSnapshot;
  /** Bodies that broke a personal record: a gold ring (shared/notices.ts). */
  recordIds?: ReadonlyMap<number, unknown>;
  /** Bodies a filter fades (they stay in place so the tree still reads). */
  dimmed?: (it: MapItem) => boolean;
  selectedId?: number | null;
  /** The hovered or selected body's chain to the top: its lines are lit. */
  chain?: Set<number>;
  onSelect?: (it: MapItem) => void;
  onSelectBelt?: (id: number) => void;
  onHover?: (it: MapItem | null) => void;
}) {
  const lit = (ids: number[]) => chain != null && chain.size > 0 && ids.some((id) => chain.has(id));
  const sorted = [...layout.lines].sort((a, b) => Number(lit(a.ids)) - Number(lit(b.ids)));
  const mainStar = mainStarOf(map);
  return (
    <>
      <g>
        {sorted.map((s, i) => {
          const on = lit(s.ids);
          return (
            <line
              key={`l-${i}-${s.x1}-${s.y1}-${s.x2}-${s.y2}`}
              x1={s.x1}
              y1={s.y1}
              x2={s.x2}
              y2={s.y2}
              stroke={on ? LINE_LIT : LINE}
              strokeOpacity={on ? 1 : s.kind === "bracket" ? 0.9 : 0.75}
              strokeWidth={on ? 1.9 : 1.25}
              strokeLinecap="square"
            />
          );
        })}
      </g>
      {layout.belts.map((b) => (
        <Belt key={b.id} b={b} selected={b.id === selectedId} onSelect={onSelectBelt} />
      ))}
      {layout.items.map((it) => (
        <MapNode
          key={it.id}
          it={it}
          det={map.detailsByBodyId[String(it.id)]}
          dim={dimmed?.(it) ?? false}
          selected={selectedId != null && it.id === selectedId}
          record={recordIds?.has(it.id) === true}
          mainStar={mainStar}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
    </>
  );
}

type MainStar = { starType: string; subclass: number | null } | null;

/**
 * The system's main star for the System map's tint: the brightest (radius² × T⁴, shared/gasGiantLook.ts brightestStar),
 * the same star the scan route and the photo alerts take.
 */
export function mainStarOf(map: SystemMapSnapshot): MainStar {
  const stars = Object.values(map.detailsByBodyId).filter((d): d is SystemMapBodyDetailDTO => !!d?.isStar && !!d.starType);
  const best = brightestStar(stars);
  if (!best?.starType) return null;
  const m = /^[A-Z]+[a-z]*\s*(\d)/.exec(best.fullSpectralNotation ?? "");
  return { starType: best.starType, subclass: m ? Number(m[1]) : null };
}

/** The predicted look of a gas giant on the map, or null for every other body. */
function lookOf(det: SystemMapBodyDetailDTO | undefined, mainStar: MainStar): GasGiantLook | null {
  if (!det || det.isStar || det.isInferredPlaceholder) return null;
  return predictGasGiantLook({
    planetClass: det.planetClass,
    surfaceTempK: det.surfaceTemperature,
    massEM: det.massEM,
    radiusM: det.radius,
    mainStar,
    seed: det.bodyKey || det.bodyName,
    tempPrecise: !det.edsmTemp,
    bodyName: det.bodyName,
  });
}

/**
 * The disc of a gas giant, in the colours read from the game or its predicted look: the generated picture where a
 * canvas can draw it; otherwise horizontal stripes cut to the circle (each a chord, no clip path, so snapshots keep the
 * colours as SVG attributes) with a darker limb on top.
 */
function GasGiantDisc({ look, colours, cx, cy, r }: { look: GasGiantLook; colours: ReadColours; cx: number; cy: number; r: number }) {
  const px = Math.max(24, Math.min(96, Math.ceil(r * 4)));
  // The whole look (the green stop and the class III tail too), the colours read from the game, the size.
  const key = `${JSON.stringify(look)}|${colours?.join() ?? ""}|${px}`;
  // A picture not drawn yet: the stripes until it is (about 30 ms at 96 px, in its own task).
  const url = usePicture(key, px, px, () => giantDisc(look, colours, px));
  if (url) {
    return (
      <g pointerEvents="none">
        <image href={url} x={cx - r} y={cy - r} width={2 * r} height={2 * r} />
      </g>
    );
  }
  const n = Math.max(8, Math.min(48, Math.round(r * 2)));
  const stripes = giantStripes(look, colours, n);
  return (
    <g pointerEvents="none">
      <circle cx={cx} cy={cy} r={r} fill={rgbCss(stripes[n >> 1]!.rgb)} />
      {stripes.map((s, i) => {
        const ya = cy - r + 2 * r * s.y0;
        const yb = cy - r + 2 * r * s.y1;
        const ym = Math.min(Math.abs(ya - cy), Math.abs(yb - cy));
        const half = Math.sqrt(Math.max(0, r * r - ym * ym));
        return <rect key={i} x={cx - half} y={ya} width={2 * half} height={yb - ya + 0.35} fill={rgbCss(s.rgb)} />;
      })}
      <circle cx={cx} cy={cy} r={r} fill="url(#smGasLimb)" />
    </g>
  );
}

/**
 * A planet's disc in its type's look (plan-1.4.8 item 20): one turn of its surface slides behind the disc, so the body
 * turns, each at its own pace; still with Motion below "full". Nothing until the picture is drawn (after paint, one per
 * task, as the gas giants): the plain disc in the type's colour stays under it.
 */
function PlanetDisc({ kind, seed, cx, cy, r }: { kind: PlanetKind; seed: number; cx: number; cy: number; r: number }) {
  const clip = `sm-pl-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const cached = usePicture(`planet|${kind}|${seed}`, PLANET_TEXTURE_W, PLANET_TEXTURE_H, () => renderPlanetTexture(kind, seed));
  if (!cached) return null;
  // Half a turn shows on the disc: the whole picture is twice the disc wide; a second copy follows it round.
  const w = 4 * r;
  const rr = Math.max(0.5, r - 0.8);
  const turning = motionLevel() === "full";
  return (
    <g pointerEvents="none">
      <clipPath id={clip}>
        <circle cx={cx} cy={cy} r={rr} />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <g>
          <image href={cached} x={cx - r} y={cy - r} width={w} height={2 * r} preserveAspectRatio="none" />
          <image href={cached} x={cx - r + w} y={cy - r} width={w} height={2 * r} preserveAspectRatio="none" />
          {turning ? (
            <animateTransform attributeName="transform" type="translate" from="0 0" to={`${-w} 0`} dur={`${planetTurnSeconds(seed)}s`} repeatCount="indefinite" />
          ) : null}
        </g>
      </g>
      <circle cx={cx} cy={cy} r={rr} fill="url(#smGasLimb)" />
    </g>
  );
}

function MapNode({
  it,
  det,
  dim,
  selected,
  record = false,
  mainStar = null,
  onSelect,
  onHover,
}: {
  it: MapItem;
  det: SystemMapBodyDetailDTO | undefined;
  dim: boolean;
  selected: boolean;
  record?: boolean;
  mainStar?: MainStar;
  onSelect?: (it: MapItem) => void;
  onHover?: (it: MapItem | null) => void;
}) {
  const n = it.node;
  const { cx, cy, r } = it;
  const handlers = {
    onClick: (ev: React.MouseEvent) => {
      ev.stopPropagation();
      onSelect?.(it);
    },
    onMouseEnter: () => onHover?.(it),
    onMouseLeave: () => onHover?.(null),
  };
  const title = <title>{itemTitle(it, det)}</title>;

  if (it.kind === "bary" || it.kind === "hub") {
    const big = it.kind === "hub";
    return (
      <g className="system-map-node-g" style={{ cursor: "pointer" }} opacity={dim ? 0.3 : 1} {...handlers}>
        <circle cx={cx} cy={cy} r={r + 5} fill="#000000" fillOpacity={0.01} />
        {it.inferred ? (
          <circle
            cx={cx}
            cy={cy}
            r={r + 3}
            fill="none"
            stroke="#9aa3b5"
            strokeWidth={1}
            strokeDasharray="2 2.5"
          />
        ) : null}
        {selected ? (
          <circle cx={cx} cy={cy} r={r + 5} fill="none" stroke={LINE_LIT} strokeWidth={1.6} />
        ) : null}
        <Cross cx={cx} cy={cy} r={r} stroke={big ? "#e2e8f0" : "#b8c0cf"} width={big ? 2.2 : 1.6} />
        {title}
      </g>
    );
  }

  const starLike = it.starClass != null;
  const sc = starLike ? STAR_COLOURS[it.starClass!] : null;
  const bc = starLike ? null : bodyColours(n.isInferredPlaceholder ? "?" : n.label);
  const look = starLike ? null : lookOf(det, mainStar);
  // Every other planet in its type's look (plan-1.4.8 item 20; shared/planetLook.ts).
  const planetKind = starLike || look || n.isInferredPlaceholder ? null : planetKindOf(n.label);
  const drawn = starLike || look != null || planetKind != null;
  const atmo = starLike || n.isInferredPlaceholder ? null : hasAtmosphere(det);
  const landable = !starLike && det?.landable === true;
  const bio = n.bioSignals ?? 0;
  const ringed = (n.rings ?? 0) > 0;
  const ringRx = r + 9;
  const ringRy = Math.max(3, ringRx * 0.3);
  const ringTilt = `rotate(-18 ${cx} ${cy})`;
  // Each ring at its distance, in its class's colour and density (systemMapRings.tsx); a count only: the old ring.
  const bands = ringed ? ringBands(det?.ringList, det?.radius, r) : [];
  const letter = starLike
    ? STAR_COLOURS[it.starClass!].label
    : n.isInferredPlaceholder
      ? "?"
      : n.label.replace(/[*+]/g, "");
  const letterSize = Math.min(r * 0.95, (r * 1.45) / Math.max(1, letter.length * 0.62));
  // A placeholder picture instead of the letter, for the types that have one (owner 2026-12-10), not over a drawn giant.
  const glyph = starLike || drawn || n.isInferredPlaceholder || r < GLYPH_MIN_R ? null : bodyGlyphOf(n.label);
  const name =
    (!n.isStar && !n.isInferredPlaceholder && n.mapLabel.includes("*") ? "*" : "") +
    n.bodyName +
    (starLike && n.namePlus
      ? "+"
      : !starLike
        ? n.exoValueTier === 2
          ? "++"
          : n.exoValueTier === 1
            ? "+"
            : ""
        : "");
  const nameSize = it.kind === "moon" ? NAME_FONT - 0.5 : NAME_FONT;
  const arcR = r + (atmo ? 5.5 : 3);

  return (
    <g className="system-map-node-g" style={{ cursor: "pointer" }} opacity={dim ? 0.25 : 1} {...handlers}>
      {bands.length && starLike ? <RingBack bands={bands} cx={cx} cy={cy} tilt={ringTilt} /> : null}
      {starLike ? <StarDisc it={it} det={det} /> : null}
      {record ? (
        <circle
          className="system-map-record-ring"
          cx={cx}
          cy={cy}
          r={r + 7}
          fill="none"
          stroke={RECORD_GOLD}
          strokeWidth={2}
          pointerEvents="none"
        />
      ) : null}
      {det?.green && !starLike ? (
        <circle
          className="system-map-ggg-ring"
          cx={cx}
          cy={cy}
          r={r + (record ? 10 : 7)}
          fill="none"
          stroke={GGG_GREEN}
          strokeWidth={2}
          strokeDasharray={gggRingStyle(det.green).dash}
          opacity={gggRingStyle(det.green).opacity}
          pointerEvents="none"
        />
      ) : null}
      {bands.length && !starLike ? <RingBack bands={bands} cx={cx} cy={cy} tilt={ringTilt} /> : null}
      {ringed && !bands.length ? (
        <ellipse
          cx={cx}
          cy={cy}
          rx={ringRx}
          ry={ringRy}
          transform={ringTilt}
          fill="none"
          stroke="#d8c39a"
          strokeWidth={2}
          opacity={0.5}
          pointerEvents="none"
        />
      ) : null}
      {look ? <GasGiantDisc look={look} colours={det?.giantColours} cx={cx} cy={cy} r={r} /> : null}
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill={look || starLike ? MAP_BG : bc!.fill}
        fillOpacity={look || starLike ? 0.01 : undefined}
        stroke={starLike ? "none" : bc!.stroke}
        strokeWidth={1.6}
        strokeDasharray={n.isInferredPlaceholder ? "3 2.5" : undefined}
      />
      {planetKind ? <PlanetDisc kind={planetKind} seed={planetSeed(det?.bodyKey ?? `${n.bodyName}:${n.bodyId}`)} cx={cx} cy={cy} r={r} /> : null}
      {bands.length ? <RingFront bands={bands} cx={cx} cy={cy} tilt={ringTilt} /> : null}
      {ringed && !bands.length ? (
        <path
          d={`M ${cx - ringRx} ${cy} A ${ringRx} ${ringRy} 0 0 0 ${cx + ringRx} ${cy}`}
          transform={ringTilt}
          fill="none"
          stroke="#e8d6ae"
          strokeWidth={2}
          opacity={0.95}
          pointerEvents="none"
        />
      ) : null}
      {atmo ? (
        <circle
          cx={cx}
          cy={cy}
          r={r + 3}
          fill="none"
          stroke={atmo}
          strokeWidth={1.6}
          opacity={0.95}
          pointerEvents="none"
        />
      ) : null}
      {landable ? (
        <path
          d={arcPath(cx, cy, arcR)}
          fill="none"
          stroke={MAP_BLUE}
          strokeWidth={2}
          strokeLinecap="round"
          pointerEvents="none"
        />
      ) : null}
      {selected ? (
        <>
          <path
            d={`M ${cx - (r + MARK_PAD + 2)} ${cy - 4} A ${r + MARK_PAD + 2} ${r + MARK_PAD + 2} 0 0 1 ${cx + r + MARK_PAD + 2} ${cy - 4}`}
            fill="none"
            stroke={LINE_LIT}
            strokeWidth={2}
            pointerEvents="none"
          />
          <path
            d={`M ${cx - (r + MARK_PAD + 2)} ${cy + 4} A ${r + MARK_PAD + 2} ${r + MARK_PAD + 2} 0 0 0 ${cx + r + MARK_PAD + 2} ${cy + 4}`}
            fill="none"
            stroke={LINE_LIT}
            strokeWidth={2}
            pointerEvents="none"
          />
        </>
      ) : null}
      {glyph ? <BodyGlyph kind={glyph} cx={cx} cy={cy} r={r} colours={bc!} /> : null}
      <text
        x={cx}
        y={cy}
        textAnchor="middle"
        dominantBaseline="central"
        visibility={glyph ? "hidden" : undefined}
        fill={drawn ? "#f4f0ff" : bc!.text}
        stroke={drawn ? HALO : undefined}
        strokeWidth={drawn ? Math.max(1.5, letterSize * 0.16) : undefined}
        strokeOpacity={drawn ? 0.85 : undefined}
        paintOrder={drawn ? "stroke" : undefined}
        fontSize={drawn ? letterSize * 0.6 : letterSize}
        fontWeight={800}
        pointerEvents="none"
      >
        {letter}
      </text>
      {bio > 0 ? (
        <g pointerEvents="none">
          <rect
            x={cx + r * 0.45}
            y={cy - r - 11}
            width={n.firstFootfallX5 ? 25 : 12}
            height={11}
            rx={2}
            // ×5 in the first-footfall blue it has everywhere else (review O-26), not accent orange.
            style={{ fill: n.firstFootfallX5 ? "var(--ok, #4fd0ff)" : "#5fcf6a" }}
            stroke={HALO}
            strokeWidth={1}
          />
          <text
            x={cx + r * 0.45 + (n.firstFootfallX5 ? 12.5 : 6)}
            y={cy - r - 5.5}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={8.5}
            fontWeight={800}
            fill="#07060a"
          >
            {n.firstFootfallX5 ? `${bio} ×5` : bio}
          </text>
        </g>
      ) : null}
      {n.youAreHere ? (
        <path
          d={`M ${cx - 5.5} ${cy - r - 15} L ${cx + 5.5} ${cy - r - 15} L ${cx} ${cy - r - 5} Z`}
          fill="#5fe0ff"
          stroke="#10333c"
          strokeWidth={1}
          pointerEvents="none"
        />
      ) : null}
      <text
        x={it.nameX}
        y={it.nameY}
        textAnchor={it.nameAnchor}
        fill={NAME}
        fontSize={nameSize}
        fontWeight={600}
        stroke={HALO}
        strokeWidth={3}
        paintOrder="stroke"
        pointerEvents="none"
      >
        {name}
      </text>
      {it.subName ? (
        <text
          x={it.nameX}
          y={it.nameY + 11}
          textAnchor="middle"
          fill={sc?.edge ?? NAME}
          fontSize={NAME_FONT - 1}
          fontWeight={700}
          stroke={HALO}
          strokeWidth={3}
          paintOrder="stroke"
          pointerEvents="none"
        >
          {it.subName}
        </text>
      ) : null}
      {title}
    </g>
  );
}
