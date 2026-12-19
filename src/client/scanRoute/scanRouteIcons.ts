/**
 * The Scan route's bodies as the System map draws them (owner 2026-12-19: "I want those same planet icons in the Scan
 * Route tab for the bodies and planets, instead of the simplistic circles"): the same pictures from the same code and
 * seeds, flattened into one image per body for the 3-D view to show facing the camera.
 * - stars: the class's gradient (core to edge), its glow and rim (SystemMapDrawing STAR_COLOURS);
 * - gas giants: their predicted disc (shared/gasGiantLook.ts renderGasGiantDisc), seeded "<address>:<body id>";
 * - every other planet: its type's look (shared/planetLook.ts), half a turn of its surface under a darker limb, seeded
 *   from the same body key, so a body looks the same on both;
 * - a planet of no known type: its type's flat colour and rim (SystemMapDrawing bodyColours).
 * Each picture is drawn once and kept (oldest dropped past {@link CACHE_MAX}); null where no canvas can draw (tests).
 */
import type { ScanRouteBodyDTO, ScanRouteDTO } from "@shared/dto/routeSystem.js";
import { predictGasGiantLook, renderGasGiantDisc } from "@shared/gasGiantLook";
import { PLANET_TEXTURE_H, PLANET_TEXTURE_W, planetKindOf, planetSeed, renderPlanetTexture } from "@shared/planetLook";
import { STAR_COLOURS, bodyColours } from "../SystemMapDrawing";
import { starClassOf } from "../systemMapModel";

/** The disc's radius in the picture, in pixels. */
const R = 48;
/** How far out a star's glow reaches, in disc radii (as the System map's: 1.45 r). */
const GLOW = 1.45;
const CACHE_MAX = 300;

export interface BodyIcon {
  canvas: HTMLCanvasElement;
  /** The picture's half-width in disc radii: the sprite is drawn this many times the body's size across each way. */
  extent: number;
}

const cache = new Map<string, BodyIcon | null>();

/** The System map's short label for a planet class (server/systemMapParts.ts shortLabel, the planets' half). */
export function mapLabelOf(cls: string | null): string {
  const pc = cls ?? "";
  if (pc === "High metal content body") return "HMC";
  if (pc === "Earthlike body") return "ELW";
  if (pc === "Water world") return "WW";
  if (pc === "Ammonia world") return "AW";
  if (pc === "Metal rich body") return "MR";
  if (pc === "Rocky body") return "R";
  if (pc === "Rocky ice body") return "RI";
  if (pc === "Icy body") return "I";
  if (pc === "Water giant") return "WG";
  if (/gas giant/i.test(pc)) return "GG";
  return "?";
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

function starIcon(cls: string | null): BodyIcon | null {
  const key = starClassOf(cls ?? undefined).key;
  const sc = STAR_COLOURS[key];
  const side = Math.ceil(2 * R * GLOW) + 2;
  const made = newCanvas(side);
  if (!made) return null;
  const [canvas, ctx] = made;
  const c = side / 2;
  const glow = ctx.createRadialGradient(c, c, 0, c, c, R * GLOW);
  glow.addColorStop(0.55, "rgba(255,255,255,0.28)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  circle(ctx, c, c, R * GLOW);
  ctx.fillStyle = glow;
  ctx.fill();
  // The System map's gradient: centred a little up and left (40 %, 38 %), reaching 65 % of the disc's box.
  const body = ctx.createRadialGradient(c - 0.2 * R, c - 0.24 * R, 0, c - 0.2 * R, c - 0.24 * R, 1.3 * R);
  body.addColorStop(0, sc.core);
  body.addColorStop(1, sc.edge);
  circle(ctx, c, c, R);
  ctx.fillStyle = body;
  ctx.fill();
  circle(ctx, c, c, R - 1);
  ctx.lineWidth = 2;
  ctx.strokeStyle = sc.edge;
  ctx.stroke();
  return { canvas, extent: side / 2 / R };
}

function giantIcon(look: NonNullable<ReturnType<typeof predictGasGiantLook>>): BodyIcon | null {
  const side = 2 * R + 4;
  const made = newCanvas(side);
  const disc = pixelsCanvas(renderGasGiantDisc(look, 2 * R), 2 * R, 2 * R);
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

/** The System map's picture of a body, or null where none can be drawn (the scene keeps its plain sphere). */
export function bodyIcon(b: ScanRouteBodyDTO, mainStar: ScanRouteDTO["mainStar"], systemAddress?: number): BodyIcon | null {
  if (!canDraw()) return null;
  const bodyKey = systemAddress != null ? `${systemAddress}:${b.id}` : `${b.name}:${b.id}`;
  let key: string;
  let make: () => BodyIcon | null;
  if (b.kind === "star") {
    key = `star|${starClassOf(b.cls ?? undefined).key}`;
    make = () => starIcon(b.cls);
  } else {
    const look = predictGasGiantLook({
      planetClass: b.cls,
      surfaceTempK: b.tempK ?? null,
      massEM: b.massEM ?? null,
      radiusM: b.radiusKm != null ? b.radiusKm * 1000 : null,
      mainStar: mainStar ?? null,
      seed: bodyKey,
      tempPrecise: !b.edsmTemp,
    });
    if (look) {
      key = `giant|${JSON.stringify(look)}`;
      make = () => giantIcon(look);
    } else {
      const label = mapLabelOf(b.cls);
      const seed = planetSeed(bodyKey);
      key = `planet|${label}|${planetKindOf(label) ? seed : ""}`;
      make = () => planetIcon(label, seed);
    }
  }
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const icon = make();
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, icon);
  return icon;
}
