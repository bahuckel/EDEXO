/** Puts the turning sky picture (sky.ts) on a canvas of the header, where it stands at `turn` (0..1). */
import { clamp } from "./maths";
import { skyPlace, type SkyGeometry } from "./sky";

/**
 * Up to four copies of the picture meet in the header. Each is drawn only in its own quarter, and the quarters meet on
 * whole device pixels, so no pixel is drawn twice (the sky is see-through: twice would be brighter) and none is left
 * half-drawn: at a fraction of a pixel the join shows as a dark line. The picture itself sits at a fraction of a pixel
 * and reads into its margin. `each` hears where every copy stands.
 */
export function drawSky(c: CanvasRenderingContext2D, image: CanvasImageSource, g: SkyGeometry, turn: number, w: number, h: number, dpr: number, each?: (ox: number, oy: number) => void): void {
  const { s, y0 } = skyPlace(g, turn);
  c.clearRect(0, 0, w, h);
  c.imageSmoothingQuality = "high";
  const M = g.margin;
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  const jx = clamp(snap(s), 0, w);
  const jy = clamp(snap(y0 + g.Hp), 0, h);
  for (const ox of [s - g.P, s])
    for (const oy of [y0, y0 + g.Hp]) {
      const x0 = ox < s ? 0 : jx;
      const x1 = ox < s ? jx : w;
      const t0 = oy < y0 + g.Hp ? 0 : jy;
      const t1 = oy < y0 + g.Hp ? jy : h;
      if (x1 > x0 && t1 > t0) {
        c.save();
        c.beginPath();
        c.rect(x0, t0, x1 - x0, t1 - t0);
        c.clip();
        c.drawImage(image, ox - M, oy - M, g.P + 2 * M, g.Hp + 2 * M);
        c.restore();
      }
      each?.(ox, oy);
    }
}
