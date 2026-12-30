/**
 * What says where a picture is from: the EDEXO mark on the left, the lines it is given on the right, in a strip under it.
 * Under the camera buttons' pictures of a panel (panelSnapshot.ts), and under the second picture of a screenshot
 * (launcher/screenshots.js).
 */
const ICON_URL = "/edexo-icon-124.webp";
/** For a picture so large that the small mark would be drawn blurred. */
const ICON_LARGE_URL = "/edexo-icon.png";
const iconFor = (size: number) => loadImage(size > 124 ? ICON_LARGE_URL : ICON_URL);
const PAD = 14;
const ICON = 36;
const LINE = 17;
const CORNER_ICON = 48;

export function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export const pageColour = (): string => getComputedStyle(document.body).backgroundColor || cssVar("--ink", "#07060a");

/** `2026-09-26 21:58 UTC` — one clock for every commander who reads the picture. */
export function stampTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

export interface Strip {
  /** Pixels it takes under the picture. */
  height: number;
  /** Draws it from `y0` down, over the whole width of the canvas. */
  draw: (g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, y0: number) => void;
}

/** The strip at `scale` pixels to one of the page. `by`: the small line under the mark. */
export async function stampStrip(scale: number, by: string, lines: readonly string[], background = pageColour()): Promise<Strip> {
  const pad = PAD * scale;
  const iconSize = ICON * scale;
  const icon = await iconFor(iconSize);
  const height = Math.round(Math.max(iconSize, lines.length * LINE * scale) + pad * 2);
  return {
    height,
    draw(g, y0) {
      const width = g.canvas.width;
      const accent = cssVar("--hud", "#ff8a1f");
      const dim = cssVar("--hud-dim", "rgba(255, 138, 31, 0.55)");
      const font = cssVar("--hud-font", "Bahnschrift, 'Segoe UI', system-ui, sans-serif");
      g.fillStyle = background;
      g.fillRect(0, y0, width, height);
      // A thin rule in the HUD colour between the picture and the stamp.
      g.fillStyle = dim;
      g.fillRect(0, y0, width, Math.max(1, scale));

      let x = pad;
      const midY = y0 + height / 2;
      if (icon) {
        g.drawImage(icon, x, midY - iconSize / 2, iconSize, iconSize);
        x += iconSize + 10 * scale;
      }
      g.textBaseline = "middle";
      g.textAlign = "left";
      g.fillStyle = accent;
      g.font = `700 ${15 * scale}px ${font}`;
      g.fillText("EDEXO", x, midY - 8 * scale);
      g.fillStyle = dim;
      g.font = `400 ${11 * scale}px ${font}`;
      g.fillText(by, x, midY + 9 * scale);

      // The lines, right-aligned, one under the other.
      g.textAlign = "right";
      g.fillStyle = cssVar("--hud-text", "#ffe6cf");
      g.font = `500 ${12.5 * scale}px ${font}`;
      const top = midY - ((lines.length - 1) * LINE * scale) / 2;
      lines.forEach((l, i) => g.fillText(l, width - pad, top + i * LINE * scale));
    },
  };
}

/** The same without a strip: the see-through mark at the picture's bottom left, the lines on it at the bottom right. */
export async function stampCorners(scale: number, lines: readonly string[]): Promise<Strip> {
  const pad = PAD * scale;
  const iconSize = CORNER_ICON * scale;
  const icon = await iconFor(iconSize);
  return {
    height: 0,
    draw(g, y0) {
      const bottom = y0 - pad;
      g.save();
      if (icon) {
        g.globalAlpha = 0.6;
        g.drawImage(icon, pad, bottom - iconSize, iconSize, iconSize);
        g.globalAlpha = 1;
      }
      g.textBaseline = "alphabetic";
      g.textAlign = "right";
      g.font = `600 ${13.5 * scale}px ${cssVar("--hud-font", "Bahnschrift, 'Segoe UI', system-ui, sans-serif")}`;
      g.fillStyle = cssVar("--hud-text", "#ffe6cf");
      // Dark around the letters: they are read on snow and on a black sky alike.
      g.lineJoin = "round";
      g.lineWidth = 3 * scale;
      g.strokeStyle = "rgba(0, 0, 0, 0.7)";
      lines.forEach((l, i) => {
        const y = bottom - 3 * scale - (lines.length - 1 - i) * (LINE + 1) * scale;
        g.strokeText(l, g.canvas.width - pad, y);
        g.fillText(l, g.canvas.width - pad, y);
      });
      g.restore();
    },
  };
}
