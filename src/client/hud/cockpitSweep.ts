/*
  The radar's sweep in the cockpit HUD. edexo_hud.dll turns it, by the game's own frames (native/edexo-hud, overlay.cpp
  Sweep): turned in this page it stuttered, as with the game in front the page's pictures reach it unevenly. The page
  leaves its own out (html.cockpit--sweep) and says where the radar is, in `data-sweep` on <html>, which
  electron/cockpitPreload.cjs passes on. An older DLL, or none that draws it: nothing is said and the page turns its own.
*/
import { MAP_R, SWEEP_ALPHA, SWEEP_TURN_S } from "./radar";

type Point = [x: number, y: number];
type Row = [number, number, number];

const cross = (a: Row, b: Row): Row => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * From the page to the radar, as the rows of a 3 x 3 matrix, by where its middle and the ends of its two axes (from -1 to
 * 1) are seen: the panel may be tilted, near things larger. Null for a radar that is not laid out.
 */
export function pageToRadar(middle: Point, right: Point, left: Point, down: Point, up: Point): number[] | null {
  // An axis' ends p and m around the middle c: p (1 + g) = a + c and m (1 - g) = -a + c, with g its own share of the depth.
  const axis = (p: Point, m: Point): Row => {
    const x = p[0] - m[0];
    const y = p[1] - m[1];
    const g = ((2 * middle[0] - p[0] - m[0]) * x + (2 * middle[1] - p[1] - m[1]) * y) / (x * x + y * y);
    return [p[0] * (1 + g) - middle[0], p[1] * (1 + g) - middle[1], g];
  };
  const x = axis(right, left);
  const y = axis(down, up);
  const c: Row = [middle[0], middle[1], 1];
  const rows = [cross(y, c), cross(c, x), cross(x, y)];
  const size = x[0] * rows[0]![0] + x[1] * rows[0]![1] + x[2] * rows[0]![2];
  const out = rows.flat().map((n) => Number((n / size).toFixed(6)));
  return out.every(Number.isFinite) ? out : null;
}

/** Where a point of the radar is seen, in the page's widths. */
function seen(svg: SVGSVGElement, x: number, y: number): Point {
  const id = `at-${x}-${y}`;
  let dot = svg.querySelector<SVGCircleElement>(`[data-at="${id}"]`);
  if (!dot) {
    dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.dataset.at = id;
    for (const [k, v] of Object.entries({ cx: x * MAP_R, cy: y * MAP_R, r: 0.01, fill: "none" })) dot.setAttribute(k, String(v));
    svg.appendChild(dot);
  }
  const b = dot.getBoundingClientRect();
  return [(b.left + b.width / 2) / innerWidth, (b.top + b.height / 2) / innerWidth];
}

/** The sweep as the DLL is to draw it; null while none shows: folded (or on its way), hidden, or motion is not wanted. */
function sweepNow(): string | null {
  const sweep = document.querySelector<SVGPathElement>(".minimap-sweep");
  const svg = sweep?.ownerSVGElement;
  const block = sweep?.closest(".trk");
  if (!sweep || !svg || !block || block.classList.contains("trk--away") || block.getAnimations().length) return null;
  const style = getComputedStyle(sweep);
  const rim = svg.querySelector("#hudSweepGrad stop:last-child");
  const colour = rim && getComputedStyle(rim).stopColor.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  if (style.visibility === "hidden" || !colour || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const to = pageToRadar(seen(svg, 0, 0), seen(svg, 1, 0), seen(svg, -1, 0), seen(svg, 0, 1), seen(svg, 0, -1));
  return to && JSON.stringify({ to, turn: SWEEP_TURN_S, alpha: SWEEP_ALPHA * Number(style.opacity), colour });
}

/** `on`: the DLL draws the sweep. Told again whenever it is somewhere else or looks different. */
export function tellSweep(on: boolean): void {
  const html = document.documentElement;
  html.classList.toggle("cockpit--sweep", on);
  const now = on ? sweepNow() : null;
  if (now === null) html.removeAttribute("data-sweep");
  else if (html.dataset.sweep !== now) html.dataset.sweep = now;
}
