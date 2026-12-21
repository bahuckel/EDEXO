/**
 * Options › Research, the owner's own exe only (owner 2026-12-05, docs/plan-1.4.5.md §4l: "Only in my .exe, not
 * shipping to others"). Nothing renders unless /api/owner/status answers (server/ownerTools.ts). Two trackers worked
 * out from his journals on request: body counts predicted against the discovery scan, and planets' materials by the
 * boxel's metallicity; "Save CSVs" writes every row for the research scripts.
 */
import { useEffect, useState } from "react";
import {
  BODY_PREDICTORS,
  BODY_PREDICTOR_WORDS,
  type BodyTrackGroup,
  type BodyTrackReport,
  type MaterialsReport,
} from "@shared/ownerTrackers";
import { FoldPanel } from "../ui/Fold";
import { sendJson } from "../http";

const pct = (x: number) => `${Math.round(x * 100)} %`;
const fx = (x: number | null, d = 2) => (x == null ? "–" : x.toFixed(d));
const signed = (x: number) => `${x > 0 ? "+" : ""}${x.toFixed(1)}`;

function GroupTable({ groups, head }: { groups: BodyTrackGroup[]; head: string }) {
  return (
    <table className="owner-table">
      <thead>
        <tr>
          <th>{head}</th>
          <th>Systems</th>
          {BODY_PREDICTORS.map((p) => (
            <th key={p} title={BODY_PREDICTOR_WORDS[p]}>
              {p}
            </th>
          ))}
          <th title="Systems scanned whole: the predicted share with planets against the real share">Planets pred / real</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => (
          <tr key={g.key}>
            <th scope="row">{g.key}</th>
            <td>{g.err.dice.n.toLocaleString("en-US")}</td>
            {BODY_PREDICTORS.map((p) => (
              <td key={p} title={`bias ${signed(g.err[p].bias)}`}>
                {g.err[p].miss.toFixed(1)} <span className="dim">({signed(g.err[p].bias)})</span>
              </td>
            ))}
            <td>{g.planets.n ? `${pct(g.planets.predicted)} / ${pct(g.planets.real)} (${g.planets.n})` : "–"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BodyTracker() {
  const [r, setR] = useState<BodyTrackReport | { ok: false; error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/owner/bodies");
      setR(res.ok ? ((await res.json()) as BodyTrackReport) : { ok: false, error: `HTTP ${res.status}` });
    } catch (e) {
      setR({ ok: false, error: String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <FoldPanel foldKey="owner-bodies" defaultOpen={false} className="options-meta-block" title="Body count tracker" summary={r && r.ok ? `${r.systems.toLocaleString("en-US")} systems` : "predicted vs the discovery scan"}>
      <p className="dim">
        Every procedural system in your journals with a discovery scan: its body count as each step predicts it, against the honk. Miss = mean bodies off a system,
        (bias: + predicted too many). Each column adds one thing to the one before.
      </p>
      <button type="button" className="btn secondary ui-btn ui-btn--secondary ui-btn--sm" disabled={busy} onClick={() => void run()}>
        {busy ? "Working…" : r ? "Work it out again" : "Work it out"}
      </button>
      {r && !r.ok ? <p className="dim">{r.error}</p> : null}
      {r && r.ok ? (
        <>
          <ul className="owner-legend dim">
            {BODY_PREDICTORS.map((p) => (
              <li key={p}>
                <b>{p}</b>: {BODY_PREDICTOR_WORDS[p]}
              </li>
            ))}
          </ul>
          <GroupTable head="All" groups={[r.all]} />
          <GroupTable head="Mass code" groups={r.byCode} />
          <GroupTable head="Metallicity" groups={r.byLevel} />
          <p className="dim">
            Off by (as shown): {r.missBands.map((b) => `${b.label} ${b.n.toLocaleString("en-US")}`).join(" · ")} · worked out in {r.ms} ms{r.journalMs != null ? ` (+ ${r.journalMs} ms reading your boxels, the app free in between)` : ""}
          </p>
          <table className="owner-table">
            <thead>
              <tr>
                <th>Newest systems</th>
                <th>Real</th>
                <th>Shown</th>
                <th>Dice</th>
                <th>Star</th>
                <th>Metallicity</th>
                <th>Planets</th>
              </tr>
            </thead>
            <tbody>
              {r.recent.slice(0, 40).map((x) => (
                <tr key={x.id64}>
                  <th scope="row" title={x.visitedAt ?? ""}>
                    {x.system}
                  </th>
                  <td>{x.real}</td>
                  <td>{x.pred.shown.toFixed(1)}</td>
                  <td>{x.pred.dice.toFixed(1)}</td>
                  <td>{x.star ?? "–"}</td>
                  <td>{x.metal ? `${x.metal.level} ${x.metal.factor} (${x.metal.from})` : "–"}</td>
                  <td>{x.whole ? x.planets : <span className="dim">{x.scanned} scanned</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </FoldPanel>
  );
}

function MaterialsTracker() {
  const [r, setR] = useState<MaterialsReport | { ok: false; error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/owner/materials");
      setR(res.ok ? ((await res.json()) as MaterialsReport) : { ok: false, error: `HTTP ${res.status}` });
    } catch (e) {
      setR({ ok: false, error: String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <FoldPanel foldKey="owner-materials" defaultOpen={false} className="options-meta-block" title="Materials by metallicity" summary={r && r.ok ? `${r.bodies.toLocaleString("en-US")} planets` : "composition, helium, surface materials"}>
      <p className="dim">
        Every planet you scanned in a procedural system, by its boxel's metallicity and its class: mean ice / rock / metal, gas giant helium, and the landables'
        surface materials (mean %, the most common first).
      </p>
      <button type="button" className="btn secondary ui-btn ui-btn--secondary ui-btn--sm" disabled={busy} onClick={() => void run()}>
        {busy ? "Working…" : r ? "Work it out again" : "Work it out"}
      </button>
      {r && !r.ok ? <p className="dim">{r.error}</p> : null}
      {r && r.ok
        ? r.levels.map((l) => (
            <table key={l.level} className="owner-table">
              <caption>
                {l.level}: {l.systems.toLocaleString("en-US")} systems, {l.bodies.toLocaleString("en-US")} planets
              </caption>
              <thead>
                <tr>
                  <th>Class</th>
                  <th>Planets</th>
                  <th>Share</th>
                  <th>Ice</th>
                  <th>Rock</th>
                  <th>Metal</th>
                  <th>He %</th>
                  <th>Surface materials</th>
                </tr>
              </thead>
              <tbody>
                {l.cells.map((c) => (
                  <tr key={c.cls}>
                    <th scope="row">{c.cls}</th>
                    <td>{c.n}</td>
                    <td>{pct(c.share)}</td>
                    <td>{fx(c.ice)}</td>
                    <td>{fx(c.rock)}</td>
                    <td>{fx(c.metal)}</td>
                    <td>{fx(c.helium, 1)}</td>
                    <td className="dim">
                      {c.materials
                        .slice(0, 6)
                        .map((m) => `${m.name} ${m.pct.toFixed(1)}`)
                        .join(", ") || "–"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))
        : null}
    </FoldPanel>
  );
}

export function OwnerToolsPanel() {
  const [on, setOn] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void fetch("/api/owner/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { on?: boolean } | null) => {
        if (!live) return;
        setOn(j?.on === true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!on) return null;
  return (
    <>
      <h4 className="options-group-head" title="Research tools in your own exe only: they never ship to others">
        Research (your exe only)
      </h4>
      <BodyTracker />
      <MaterialsTracker />
      <p className="options-oneline">
        <button
          type="button"
          className="btn secondary ui-btn ui-btn--secondary ui-btn--sm"
          onClick={() =>
            void sendJson("/api/owner/export", {})
              .then(async (r) => (r.ok ? ((await r.json()) as { ok: boolean; bodies?: string; materials?: string; error?: string }) : { ok: false, error: `HTTP ${r.status}` }))
              .then((j) => setSaved(j.ok ? `${j.bodies}\n${j.materials}` : (j.error ?? "Failed")))
              .catch((e: unknown) => setSaved(String(e)))
          }
        >
          Save both as CSV
        </button>
        {saved ? <span className="dim owner-saved">{saved}</span> : null}
      </p>
    </>
  );
}
