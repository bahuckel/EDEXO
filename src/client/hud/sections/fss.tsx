import type { CSSProperties } from "react";
import type { HudSnapshot } from "../types";
import { Head, type HudSection } from "../parts";

/* ============================================================== Discovery scan (FSS honk) ==== */
function complete(d: HudSnapshot): boolean {
  const s = d.dScanBodies;
  if (!s || s.total == null) return false;
  // No honk: the total is only what was scanned by hand, so found = total proves nothing.
  const honked = s.honked !== false;
  return !!(s.complete || (honked && s.found >= s.total));
}

/*
  The jump view (owner 2026-12-10): from StartJump to FSDJump the section shows the game's jump mark, "Hyperspace jump in
  progress...", and the jump's length and fuel on two rows at the right (server/hyperspaceJump.ts; the fuel is the
  drive's law at the ship's mass, so "≈"). FSDJump ends it and the honk line comes back.

  The mark as the game draws it (owner 2026-12-13, with a shot of it): a flat-topped hexagon of 24 small triangles as a
  spinner going round: triangles fly in at the head and light up brightest, the trail behind dims to a dark ember and
  goes out, and a gap stays empty until the head comes round again (hud.css fss-jump-turn).

  Opacity only (review 2026-12-15; owner: "apply it"): animating `fill` made the browser restyle and repaint the mark
  every frame (84 ms a second in the HUD). Each triangle is a group that carries the opacity and the fly-in, holding
  one copy per colour of the trail (near white, bright, HUD, ember); the next colour fades in over the last, so the
  group shows the same colour at the same opacity (docs/perf/1.4.7/jumpmark: 1.6 ms a second instead of 123, mean
  difference 2 of 255).
*/
type Jump = NonNullable<HudSnapshot["hyperspaceJump"]>;
/** Tonnes as a jump takes them: a long jump in tenths or hundredths, a short hop in thousandths (0.0021 t). */
const fuelText = (t: number) => (t >= 10 ? t.toFixed(1) : t >= 0.1 ? t.toFixed(2) : t >= 0.0001 ? t.toFixed(4) : "0");
const pts = (ps: readonly (readonly [number, number])[]) => ps.map(([x, y]) => x.toFixed(2) + "," + y.toFixed(2)).join(" ");

export interface JumpTri {
  points: string;
  /** Its own brightness, 0.7-1 (fixed per triangle, as the game's vary a little). */
  base: number;
  /** Where the head reaches it: its angle round the centre, 0-1 of a turn, clockwise from the top. */
  turn: number;
  /** Where it flies in from (outward, the outer ring farther), in the drawing's units. */
  dx: number;
  dy: number;
}

/**
 * The hexagon's small triangles: a flat-topped hexagon of side n triangles (6·n² of them), rows of up and down
 * triangles with horizontal bases, each shrunk a little inside its own outline so the gaps show.
 */
export function jumpTriangles(n = 2, radius = 46): JumpTri[] {
  const a = radius / n;
  const h = (a * Math.sqrt(3)) / 2;
  const top = n * h;
  const inside = (x: number, y: number) => Math.abs(y) < top - 1e-6 && Math.abs(x) < radius - Math.abs(y) / Math.sqrt(3) - 1e-6;
  const out: JumpTri[] = [];
  for (let r = 0; r < 2 * n; r++) {
    const y0 = -top + r * h;
    const y1 = y0 + h;
    for (let k = -4 * n; k <= 4 * n; k++) {
      const x = (k * a) / 2;
      const up = (((k + r + n) % 2) + 2) % 2 === 0;
      const tri: [number, number][] = up
        ? [
            [x - a / 2, y1],
            [x + a / 2, y1],
            [x, y0],
          ]
        : [
            [x - a / 2, y0],
            [x + a / 2, y0],
            [x, y1],
          ];
      const cx = (tri[0]![0] + tri[1]![0] + tri[2]![0]) / 3;
      const cy = (tri[0]![1] + tri[1]![1] + tri[2]![1]) / 3;
      if (!inside(cx, cy)) continue;
      const shrink = 0.84;
      const i = out.length;
      // A fixed spread of brightness (a small hash, not random: the same on every render).
      const base = 0.7 + 0.3 * (((((i * 7919 + r * 104729 + k * 1299709) % 997) + 997) % 997) / 996);
      const ang = Math.atan2(cy, cx);
      const dist = Math.hypot(cx, cy);
      const fly = dist > radius * 0.55 ? 14 : 8;
      out.push({
        points: pts(tri.map(([px, py]) => [cx + (px - cx) * shrink, cy + (py - cy) * shrink] as const)),
        base: Math.round(base * 100) / 100,
        turn: (ang / (2 * Math.PI) + 1.25) % 1,
        dx: (cx / dist) * fly,
        dy: (cy / dist) * fly,
      });
    }
  }
  return out;
}

const JUMP_TRIS = jumpTriangles();
/** The trail's colours, bottom to top (hud.css .fss-jump__c0-3). */
const JUMP_LAYERS = [0, 1, 2, 3] as const;
/** One turn of the spinner, seconds. */
const TURN_S = 1.5;

function Hyperspace({ j }: { j: Jump }) {
  return (
    <>
      <Head title="Discovery scan" status="Jumping" />
      <div className="fss-jump" data-f="hyperspace" title={"Hyperspace jump to " + j.starSystem}>
        <svg className="fss-jump__hex" viewBox="-56 -56 112 112" aria-hidden="true">
          {JUMP_TRIS.map((t, i) => (
            <g
              key={i}
              className="fss-jump__tri"
              style={
                {
                  "--b": t.base,
                  "--dx": t.dx.toFixed(2) + "px",
                  "--dy": t.dy.toFixed(2) + "px",
                  // Negative: every triangle is mid-turn from the first frame, so the spinner is already going round.
                  "--delay": (-(1 - t.turn) * TURN_S).toFixed(3) + "s",
                } as CSSProperties
              }
            >
              {JUMP_LAYERS.map((c) => (
                <polygon key={c} className={"fss-jump__c" + c} points={t.points} />
              ))}
            </g>
          ))}
        </svg>
        <div className="fss-jump__text">Hyperspace jump in progress...</div>
        <div className="fss-jump__nums">
          <div>
            {j.distanceLy != null ? j.distanceLy.toFixed(2) : "—"}
            <small>ly</small>
          </div>
          <div title="Fuel for this jump by the drive's law at the ship's mass: an estimate">
            {j.fuelT != null ? "≈ " + fuelText(j.fuelT) : "—"}
            <small>t fuel</small>
          </div>
        </div>
      </div>
    </>
  );
}

function Fss({ d }: { d: HudSnapshot }) {
  if (d.hyperspaceJump) return <Hyperspace j={d.hyperspaceJump} />;
  const dscan = d.dScanBodies;
  if (!dscan || dscan.total == null) {
    return (
      <>
        <Head title="Discovery scan" status="Standby" />
        <div className="fss-line" data-f="dline">
          <span className="sys">—</span>
          <span className="nums">
            — / —<small>bodies</small>
          </span>
        </div>
        <Bar width="0%" />
        <Explain />
      </>
    );
  }
  const honked = dscan.honked !== false;
  const done = complete(d);
  const sys = dscan.systemName || "—";
  const pct = dscan.total > 0 ? Math.max(0, Math.min(100, (dscan.found / dscan.total) * 100)) : 0;
  return (
    <>
      <Head title="Discovery scan" status={done ? "Complete" : "Scanning " + Math.round(pct) + "%"} />
      <div className="fss-line" data-f="dline">
        <span className="sys" title={sys}>
          {sys}
        </span>
        <span className="nums">
          {`${dscan.found} / ${dscan.total}`}
          <small>bodies</small>
        </span>
        <span className={"honk" + (honked ? "" : " honk--no")}>Honk: {honked ? "Yes" : "No"}</span>
      </div>
      <Bar width={pct.toFixed(1) + "%"} />
      <Explain />
    </>
  );
}

function Bar({ width }: { width?: string }) {
  return (
    <div className="hud-bar" aria-hidden="true">
      <div className="hud-bar__fill" data-f="bar" style={width ? { width } : undefined} />
      <div className="hud-bar__ticks" />
    </div>
  );
}

function Explain() {
  return (
    <div className="hud-note hud-explain">Honk progress against bodies found, same as the main D-Scan readout.</div>
  );
}

// Before the first snapshot: no width on the bar, as the page's markup had (its first frame grows it from there).
function Waiting() {
  return (
    <>
      <Head title="Discovery scan" status="Standby" />
      <div className="fss-line" data-f="dline">
        <span className="sys">—</span>
        <span className="nums">
          — / —<small>bodies</small>
        </span>
      </div>
      <Bar />
      <Explain />
    </>
  );
}

export const fss: HudSection = {
  // What it reads of the snapshot: drawn again only when one of these changed (Panel.tsx; tests/hudSectionKeys.test.tsx).
  keys: ["dScanBodies", "hyperspaceJump"],
  initial: () => <Waiting />,
  /* "Only when relevant": a jump under way, or the system still has bodies to find. */
  relevant: (d) => {
    if (d.hyperspaceJump) return true;
    const s = d.dScanBodies;
    if (!s || s.total == null) return false;
    return !complete(d);
  },
  title: "Discovery scan",
  state: (d) => (!d.hyperspaceJump && complete(d) ? "ok" : null),
  render: (d) => <Fss d={d} />,
};
