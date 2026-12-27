/**
 * The header artwork with the ground in 3D: two canvases over a bare sky.
 *   sky     the turning picture (sky.ts), as much of it as the header shows; moved every frame
 *   ground  the finished picture of the land and its plants (ground3d.ts, groundGl.ts), see-through above it; it comes
 *           from the worker, once for a new ground and a few times a second while the star moves
 * Both pictures are handed in and come later than the scene. scene.ts is the same for a computer without WebGL2.
 */
import type { GroundScene } from "./ground3d";
import { envelope, type Layout } from "./layout";
import { freePart } from "./land";
import type { ArtLook } from "./looks";
import type { TurningScene } from "./scene";
import { drawSky } from "./skyDraw";
import { groundRise, lerp, type Rgb } from "./maths";
import type { SkyGeometry } from "./sky";

/** The header's free part for the ground: where no card stands along the lower edge, and what is drawn above it. */
export function groundRoom(L: Layout): Pick<GroundScene, "free" | "roof" | "text"> {
  const { env, cap } = envelope(L);
  const [from, to] = freePart(env, cap, L.w);
  if (to - from <= 90) return { free: null, roof: 0, text: L.text ?? [] };
  const land = L.h - groundRise(L.h) * 0.8;
  let roof = 0;
  for (const [l, , r, b] of L.taken) if (r > from + 12 && l < to - 12 && b < land) roof = Math.max(roof, b);
  return { free: [from, to], roof, text: [] };
}

export interface GroundScenePage extends TurningScene {
  /** The ground's picture, made for this scene's header size. */
  setGround(picture: ImageBitmap): void;
}

const css = (c: Rgb): string => `rgb(${c.map((v) => Math.round(v)).join(",")})`;

/** The air's colours: straight up, and low over the horizon. */
export const airOf = (look: ArtLook): [string, string] => [css(look.zenith), css(look.zenith.map((z, i) => lerp(z, look.horizon[i]!, 0.18 * look.air)) as Rgb)];

export function groundScene(box: HTMLElement, w: number, h: number, dpr: number, look: ArtLook, quiet: number): GroundScenePage {
  const layer = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const cv = document.createElement("canvas");
    return [cv, cv.getContext("2d")!];
  };
  const [skyCv, sx] = layer();
  const [groundCv, gx] = layer();
  const [high, low] = airOf(look);
  // The sky is quieter behind the cards and the text, up to where the header is free.
  groundCv.style.background = `linear-gradient(90deg, rgba(0,0,0,.36), rgba(0,0,0,.3) ${Math.round(quiet * 0.62)}px, transparent ${Math.round(quiet)}px)`;
  box.append(skyCv, groundCv);

  let sky: { image: CanvasImageSource; g: SkyGeometry } | null = null;
  let ground: ImageBitmap | null = null;
  // The header size the ground's pictures are made for: `fit` changes w and h, not this.
  const made = { w, h };
  let last = 0;
  const step = (turn: number): void => {
    last = turn;
    if (sky) drawSky(sx, sky.image, sky.g, turn, w, h, dpr);
  };
  const drawGround = (): void => {
    gx.clearRect(0, 0, w, h);
    // In a header of another size its free part and lower edge keep their places.
    if (ground) gx.drawImage(ground, w - made.w, h - made.h, made.w, made.h);
  };
  const fit = (nw: number, nh: number): void => {
    w = nw;
    h = nh;
    for (const [cv, cx] of [
      [skyCv, sx],
      [groundCv, gx],
    ] as const) {
      cv.width = Math.max(1, Math.round(w * dpr));
      cv.height = Math.max(1, Math.round(h * dpr));
      // Its size on the page in pixels, not the header's 100 %: while the window is resized it is clipped or leaves a
      // strip bare for a frame, but never stretches.
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
      cx.scale(dpr, dpr);
      cx.imageSmoothingQuality = "high";
    }
    box.style.background = `linear-gradient(${high}, ${low} ${Math.round(h - groundRise(h))}px)`;
    step(last);
    drawGround();
  };
  fit(w, h);
  return {
    step,
    fit,
    setSky(image, geometry) {
      sky = { image, g: geometry };
      step(last);
    },
    get sky() {
      return sky?.image ?? null;
    },
    setGround(picture) {
      ground?.close();
      ground = picture;
      drawGround();
    },
    end() {
      ground?.close();
      ground = null;
    },
  };
}
