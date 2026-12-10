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
  The jump view (owner 2026-12-10): from StartJump to FSDJump the section shows a hexagon of six triangles taking turns,
  "Hyperspace jump in progress...", and the jump's length and fuel on two rows at the right (server/hyperspaceJump.ts;
  the fuel is the drive's law at the ship's mass, so "≈"). FSDJump ends it and the honk line comes back.
*/
type Jump = NonNullable<HudSnapshot["hyperspaceJump"]>;
const HEX_R = 44;
const HEX = Array.from({ length: 6 }, (_, k) => {
  const a = ((k * 60 - 90) * Math.PI) / 180;
  return [HEX_R * Math.cos(a), HEX_R * Math.sin(a)] as const;
});
/** Tonnes as a jump takes them: a long jump in tenths or hundredths, a short hop in thousandths (0.0021 t). */
const fuelText = (t: number) => (t >= 10 ? t.toFixed(1) : t >= 0.1 ? t.toFixed(2) : t >= 0.0001 ? t.toFixed(4) : "0");
const pts = (ps: readonly (readonly [number, number])[]) => ps.map(([x, y]) => x.toFixed(2) + "," + y.toFixed(2)).join(" ");
// Each triangle: the centre and two neighbouring corners, drawn a little inside its own outline so the six stand apart.
const TRIS = HEX.map((v, k) => {
  const w = HEX[(k + 1) % 6]!;
  const cx = (v[0] + w[0]) / 3;
  const cy = (v[1] + w[1]) / 3;
  const s = 0.8;
  return pts([[0, 0], v, w].map(([x, y]) => [cx + (x - cx) * s, cy + (y - cy) * s] as const));
});

function Hyperspace({ j }: { j: Jump }) {
  return (
    <>
      <Head title="Discovery scan" status="Jumping" />
      <div className="fss-jump" data-f="hyperspace" title={"Hyperspace jump to " + j.starSystem}>
        <svg className="fss-jump__hex" viewBox="-50 -50 100 100" aria-hidden="true">
          <polygon className="fss-jump__rim" points={pts(HEX)} />
          {TRIS.map((p, i) => (
            <polygon key={i} className="fss-jump__tri" points={p} style={{ animationDelay: (i * 0.18).toFixed(2) + "s" }} />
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
