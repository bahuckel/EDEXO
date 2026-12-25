/**
 * The Scan route's bodies as the System map draws them (owner 2026-12-19: "I want those same planet icons in the Scan
 * Route tab for the bodies and planets, instead of the simplistic circles"): the same pictures from the same code and
 * seeds, flattened into one image per body for the 3-D view to show facing the camera.
 * - stars: their surface, spots, corona, jets or dust (starLook.ts), seeded "<address>:<body id>";
 * - gas giants: their disc in the colours read from the game, else as predicted (shared/giantRealLook.ts giantDisc),
 *   seeded "<address>:<body id>";
 * - every other planet: its type's look (shared/planetLook.ts), half a turn of its surface under a darker limb, seeded
 *   from the same body key, so a body looks the same on both;
 * - a planet of no known type: its type's flat colour and rim (SystemMapDrawing bodyColours).
 * Each picture is drawn once and kept (oldest dropped past {@link CACHE_MAX}); null where no canvas can draw (tests).
 */
import type { ScanRouteBodyDTO, ScanRouteDTO } from "@shared/dto/routeSystem.js";
import { predictGasGiantLook, type GasGiantLook } from "@shared/gasGiantLook";
import { giantDisc, type ReadColours } from "@shared/giantRealLook";
import { PLANET_TEXTURE_H, PLANET_TEXTURE_W, planetKindOf, planetSeed, renderPlanetTexture } from "@shared/planetLook";
import {
  DUST_TILT,
  dustBands,
  jetTilt,
  prominencePaths,
  renderStarAround,
  renderStarSurface,
  STAR_AROUND_PX,
  STAR_COLOURS,
  STAR_LIMB,
  STAR_TEXTURE_W,
  starLookOf,
  type StarLook,
} from "../starLook";
import { bodyColours } from "../SystemMapDrawing";
import { starOf } from "./scanRouteSceneParts";
import { planetClassToMapBaseLabel } from "../planetDisplayUtils";

/** The disc's radius in the picture, in pixels. */
const R = 48;
/** The same for a star, which may fill more of the screen, and for a giant. */
const STAR_R_PX = 72;
const GIANT_R_PX = 128;
const CACHE_MAX = 300;
/** Stars' pictures are up to a megabyte each. */
const STARS_MAX = 40;

export interface BodyIcon {
  canvas: HTMLCanvasElement;
  /** The picture's half-width in disc radii: the sprite is drawn this many times the body's size across each way. */
  extent: number;
}

const cache = new Map<string, BodyIcon | null>();
const stars = new Map<string, BodyIcon | null>();

/** The System map's short label for a planet class (planetDisplayUtils.ts, the one the planet pills use); "?" for none. */
export function mapLabelOf(cls: string | null): string {
  return (cls && planetClassToMapBaseLabel(cls)) || "?";
}

function canDraw(): boolean {
  return typeof document !== "undefined" && !(typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent));
}

function newCanvas(side: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  const c = document.createElement("canvas");
  c.width = side;
  c.height = side;
  const ctx = c.getContext("2d");
  return ctx ? [c, ctx] : null;
}

/** RGBA pixels as a canvas (to draw from with the 2-D context's compositing). */
function pixelsCanvas(px: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement | null {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(w, h);
  img.data.set(px);
  ctx.putImageData(img, 0, 0);
  return c;
}

function circle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
}

/** The rim over the picture, as the System map's 1.6 px rim on a disc of its usual size. */
function rim(ctx: CanvasRenderingContext2D, cx: number, cy: number, colour: string): void {
  circle(ctx, cx, cy, R - 1.5);
  ctx.lineWidth = 3;
  ctx.strokeStyle = colour;
  ctx.stroke();
}

/** A star as the System map draws it, standing still. */
function starIcon(look: StarLook, giant: boolean): BodyIcon | null {
  const r = giant ? GIANT_R_PX : STAR_R_PX;
  const side = Math.ceil(2 * r * look.reach) + 2;
  const made = newCanvas(side);
  if (!made) return null;
  const [canvas, ctx] = made;
  const c = side / 2;
  /** Drawn in star radii about its centre. */
  const inRadii = (turn: number, paint: () => void) => {
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate((turn * Math.PI) / 180);
    ctx.scale(r, r);
    paint();
    ctx.restore();
  };
  const bands = dustBands(look);
  const dust = (near: boolean) =>
    inRadii(DUST_TILT, () => {
      for (const b of bands) {
        ctx.globalAlpha = near ? b.opacity : b.opacity * 0.6;
        ctx.strokeStyle = b.colour;
        ctx.lineWidth = b.width;
        ctx.stroke(new Path2D(near ? b.near : b.far));
      }
    });
  dust(false);
  const ap = Math.round(STAR_AROUND_PX * (giant ? 1.6 : 1));
  const around = pixelsCanvas(renderStarAround(look, ap), ap, ap);
  if (around) inRadii(jetTilt(look), () => ctx.drawImage(around, -look.reach, -look.reach, 2 * look.reach, 2 * look.reach));
  inRadii(0, () => {
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = `rgb(${look.hi.map(Math.round).join(",")})`;
    ctx.lineWidth = 0.035;
    ctx.lineCap = "round";
    for (const d of prominencePaths(look)) ctx.stroke(new Path2D(d));
  });
  // Under the picture, the System map's gradient: centred a little up and left (40 %, 38 %), 65 % of the disc's box.
  const sc = STAR_COLOURS[look.key];
  const body = ctx.createRadialGradient(c - 0.2 * r, c - 0.24 * r, 0, c - 0.2 * r, c - 0.24 * r, 1.3 * r);
  body.addColorStop(0, sc.core);
  body.addColorStop(1, sc.edge);
  circle(ctx, c, c, r);
  ctx.fillStyle = look.key === "H" ? "#000000" : body;
  ctx.fill();
  const w = STAR_TEXTURE_W * (giant ? 2 : 1);
  const px = renderStarSurface(look, w);
  const surface = px && pixelsCanvas(px, w, w / 2);
  if (surface) {
    ctx.save();
    circle(ctx, c, c, r);
    ctx.clip();
    // Half a turn shows on the disc.
    ctx.drawImage(surface, 0, 0, w / 2, w / 2, c - r, c - r, 2 * r, 2 * r);
    const limb = ctx.createRadialGradient(c, c, 0, c, c, r);
    for (const [at, a] of STAR_LIMB) limb.addColorStop(at, `rgba(0,0,0,${a})`);
    ctx.fillStyle = limb;
    ctx.fillRect(c - r, c - r, 2 * r, 2 * r);
    ctx.restore();
  }
  dust(true);
  return { canvas, extent: side / 2 / r };
}

function giantIcon(look: GasGiantLook, colours: ReadColours): BodyIcon | null {
  const side = 2 * R + 4;
  const made = newCanvas(side);
  const disc = pixelsCanvas(giantDisc(look, colours, 2 * R), 2 * R, 2 * R);
  if (!made || !disc) return null;
  const [canvas, ctx] = made;
  ctx.drawImage(disc, 2, 2);
  rim(ctx, side / 2, side / 2, bodyColours("GG").stroke);
  return { canvas, extent: side / 2 / R };
}

function planetIcon(label: string, seed: number): BodyIcon | null {
  const kind = planetKindOf(label);
  const colours = bodyColours(label);
  const side = 2 * R + 4;
  const made = newCanvas(side);
  if (!made) return null;
  const [canvas, ctx] = made;
  const c = side / 2;
  circle(ctx, c, c, R);
  ctx.fillStyle = colours.fill;
  ctx.fill();
  if (kind) {
    const tex = pixelsCanvas(renderPlanetTexture(kind, seed), PLANET_TEXTURE_W, PLANET_TEXTURE_H);
    if (tex) {
      ctx.save();
      circle(ctx, c, c, R - 0.8);
      ctx.clip();
      // Half a turn shows on the disc (the System map slides the whole turn behind it).
      ctx.drawImage(tex, 0, 0, PLANET_TEXTURE_W / 2, PLANET_TEXTURE_H, c - R, c - R, 2 * R, 2 * R);
      const limb = ctx.createRadialGradient(c, c, 0, c, c, R);
      limb.addColorStop(0.62, "rgba(0,0,0,0)");
      limb.addColorStop(1, "rgba(0,0,0,0.55)");
      ctx.fillStyle = limb;
      ctx.fillRect(c - R, c - R, 2 * R, 2 * R);
      ctx.restore();
    }
  }
  rim(ctx, c, c, colours.stroke);
  return { canvas, extent: side / 2 / R };
}

/** The picture under `key`, drawn when it is not there yet; past `max` the oldest goes. */
function kept(from: Map<string, BodyIcon | null>, max: number, key: string, make: () => BodyIcon | null): BodyIcon | null {
  const hit = from.get(key);
  if (hit !== undefined) return hit;
  const icon = make();
  if (from.size >= max) from.delete(from.keys().next().value!);
  from.set(key, icon);
  return icon;
}

/** The System map's picture of a body, or null where none can be drawn (the scene keeps its plain sphere). */
export function bodyIcon(b: ScanRouteBodyDTO, mainStar: ScanRouteDTO["mainStar"], systemAddress?: number): BodyIcon | null {
  if (!canDraw()) return null;
  const bodyKey = systemAddress != null ? `${systemAddress}:${b.id}` : `${b.name}:${b.id}`;
  if (b.kind === "star") {
    const { key, giant, suns, r } = starOf(b);
    const look = starLookOf(key, giant, planetSeed(bodyKey), { tempK: b.tempK, ageMy: b.ageMy, rotationS: b.rotationS, suns });
    const large = r > 38;
    return kept(stars, STARS_MAX, `${large}|${JSON.stringify(look)}`, () => starIcon(look, large));
  }
  const look = predictGasGiantLook({
    planetClass: b.cls,
    surfaceTempK: b.tempK ?? null,
    massEM: b.massEM ?? null,
    radiusM: b.radiusKm != null ? b.radiusKm * 1000 : null,
    mainStar: mainStar ?? null,
    seed: bodyKey,
    tempPrecise: !b.edsmTemp,
    bodyName: b.name,
  });
  if (look) return kept(cache, CACHE_MAX, `giant|${JSON.stringify(look)}|${b.giantColours?.join() ?? ""}`, () => giantIcon(look, b.giantColours));
  const label = mapLabelOf(b.cls);
  const seed = planetSeed(bodyKey);
  return kept(cache, CACHE_MAX, `planet|${label}|${planetKindOf(label) ? seed : ""}`, () => planetIcon(label, seed));
}
