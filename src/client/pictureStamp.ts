/**
 * The strip under a picture that says where it is from: the EDEXO mark on the left, the lines it is given on the right.
 * Under the camera buttons' pictures of a panel (panelSnapshot.ts), and under the second picture of a screenshot
 * (launcher/screenshots.js).
 */
const ICON_URL = "/edexo-icon-124.webp";
const PAD = 14;
const ICON = 36;
const LINE = 17;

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
  const icon = await loadImage(ICON_URL);
  const pad = PAD * scale;
  const iconSize = ICON * scale;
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
