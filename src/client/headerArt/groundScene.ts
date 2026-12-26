/**
 * The header artwork with the ground in 3D: two canvases over a bare sky.
 *   sky     the turning picture (sky.ts), as much of it as the header shows; moved every frame
 *   ground  the finished picture of the land and its plants (ground3d.ts, groundGl.ts), see-through above it; it comes
 *           from the worker, once for a new ground and a few times a second while the star moves
 * Both pictures are handed in and may come later than the scene. scene.ts is the same for a computer without WebGL2.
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
  /** The ground's picture, and the header size it was drawn for. */
  setGround(picture: CanvasImageSource, w: number, h: number): void;
}

const css = (c: Rgb): string => `rgb(${c.map((v) => Math.round(v)).join(",")})`;

export function groundScene(box: HTMLElement, w: number, h: number, dpr: number, look: ArtLook, quiet: number): GroundScenePage {
  const layer = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(w * dpr));
    cv.height = Math.max(1, Math.round(h * dpr));
    // Its size on the page in pixels, not the header's 100 %: while the window is resized it is clipped or leaves a
    // strip bare for a frame, but never stretches.
    cv.style.width = `${w}px`;
    cv.style.height = `${h}px`;
    const cx = cv.getContext("2d")!;
    cx.scale(dpr, dpr);
    cx.imageSmoothingQuality = "high";
    return [cv, cx];
  };
  const [skyCv, sx] = layer();
  const [groundCv, gx] = layer();
  const low = look.zenith.map((z, i) => lerp(z, look.horizon[i]!, 0.18 * look.air)) as Rgb;
  box.style.background = `linear-gradient(${css(look.zenith)}, ${css(low)} ${Math.round(h - groundRise(h))}px)`;
  // The sky is quieter behind the cards and the text, up to where the header is free.
  groundCv.style.background = `linear-gradient(90deg, rgba(0,0,0,.36), rgba(0,0,0,.3) ${Math.round(quiet * 0.62)}px, transparent ${Math.round(quiet)}px)`;
  box.append(skyCv, groundCv);

  let sky: { image: CanvasImageSource; g: SkyGeometry } | null = null;
  let last = 0;
  const step = (turn: number): void => {
    last = turn;
    if (sky) drawSky(sx, sky.image, sky.g, turn, w, h, dpr);
  };
  return {
    step,
    setSky(image, geometry) {
      sky = { image, g: geometry };
      step(last);
    },
    setGround(picture, pw, ph) {
      gx.clearRect(0, 0, w, h);
      // The last size's picture, while the new one is drawn: its free part and lower edge keep their places.
      gx.drawImage(picture, w - pw, h - ph, pw, ph);
    },
  };
}
