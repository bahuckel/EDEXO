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
import type { PhotoTargetsReport } from "@shared/ownerPhotoTargets";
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

const shortClass = (c: string) => c.replace(/^Sudarsky class (\w+) gas giant$/i, "Class $1").replace(/ gas giant$/i, "");

/** Gas giants worth a System map photo in the boxel he is in (owner 2026-12-05: "build the photo list"). */
function PhotoTargets() {
  const [r, setR] = useState<PhotoTargetsReport | { ok: false; error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/owner/photo-targets");
      setR(res.ok ? ((await res.json()) as PhotoTargetsReport) : { ok: false, error: `HTTP ${res.status}` });
    } catch (e) {
      setR({ ok: false, error: String(e) });
    } finally {
      setBusy(false);
    }
  };
  // Once shown, it follows him: again every 30 s (a jump, a new scan).
  useEffect(() => {
    if (!r) return;
    const t = window.setInterval(() => void run(), 30_000);
    return () => window.clearInterval(t);
  }, [r != null]); // eslint-disable-line react-hooks/exhaustive-deps
  const summary = r && r.ok ? `${r.rows.length} worth a photo${r.boxel ? ` in ${r.boxel}` : ""}` : "System map shots that close open questions";
  return (
    <FoldPanel foldKey="owner-photos" defaultOpen={false} className="options-meta-block" title="Gas giants worth a photo" summary={summary}>
      <p className="dim">
        The gas giants you scanned in the boxel you are in whose class and temperature fall where the looks are not known yet: a class nobody has shot (★), or a
        temperature near an edge between two looks. A boxel with low helium (under 26.5 %) tests whether the edges move. The journal does not say which body a
        screenshot shows, so the last column counts your shots in that system.
      </p>
      <button type="button" className="btn secondary ui-btn ui-btn--secondary ui-btn--sm" disabled={busy} onClick={() => void run()}>
        {busy ? "Looking…" : r ? "Look again" : "Show the list"}
      </button>
      {r && !r.ok ? <p className="dim">{r.error}</p> : null}
      {r && r.ok ? (
        <>
          <p className="dim">
            {r.system ?? "No system"}
            {r.boxel ? ` · boxel ${r.boxel}` : " · not a procedural system: this system only"} · {r.gasGiants} gas giant{r.gasGiants === 1 ? "" : "s"} scanned
            {r.boxelHelium != null ? ` · helium ${r.boxelHelium.toFixed(2)} %${r.lowHelium ? " (low: every edge shot here counts double)" : ""}` : ""}
          </p>
          {r.rows.length ? (
            <table className="owner-table">
              <thead>
                <tr>
                  <th>Body</th>
                  <th>Class</th>
                  <th>K</th>
                  <th>He %</th>
                  <th>ls</th>
                  <th>Why</th>
                  <th title="Screenshots you took in that system">Shots</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((x) => (
                  <tr key={x.body} className={x.here ? "owner-here" : undefined}>
                    <th scope="row" title={x.system}>
                      {x.priority === 1 ? "★ " : x.priority === 3 ? "🎲 " : ""}
                      {x.body}
                    </th>
                    <td>{shortClass(x.cls)}</td>
                    <td>{x.tempK ?? "–"}</td>
                    <td>{x.heliumPct != null ? x.heliumPct.toFixed(1) : "–"}</td>
                    <td>{x.distLs != null ? x.distLs.toLocaleString("en-US") : "–"}</td>
                    <td className="dim">{x.why}</td>
                    <td>{x.shots || ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="dim">Nothing here falls in an open window: every gas giant you scanned in this boxel sits inside a known look.</p>
          )}
        </>
      ) : null}
    </FoldPanel>
  );
}

/** The nudge test switch (server/ownerNudgeTest.ts): every gas giant in a nudge range a photo target, notice and banner. */
function NudgeTestSwitch({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const flip = async (v: boolean) => {
    setErr(null);
    try {
      const j = (await (await sendJson("/api/owner/nudge-test", { on: v })).json()) as { ok: boolean; on?: boolean; error?: string };
      if (j.ok) setOn(j.on === true);
      else setErr(j.error ?? "Not saved");
    } catch (e) {
      setErr(String(e));
    }
  };
  return (
    <p className="options-oneline">
      <label title="A nudged gas giant starts its cloud ladder from a hidden draw, not its own temperature; photos of many per boxel may show whether that draw is per planet or per boxel">
        <input type="checkbox" checked={on} onChange={(e) => void flip(e.target.checked)} /> Nudge test: every gas giant with a random nudge is a photo
        target (class II, class III under 415 K, class I and ammonia life at 80 - 122 K; notice + main screen)
      </label>
      {err ? <span className="dim"> · {err}</span> : null}
    </p>
  );
}

export function OwnerToolsPanel() {
  const [on, setOn] = useState(false);
  const [nudge, setNudge] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void fetch("/api/owner/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { on?: boolean; nudgeTest?: boolean } | null) => {
        if (!live) return;
        setNudge(j?.nudgeTest === true);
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
      <NudgeTestSwitch initial={nudge} />
      <PhotoTargets />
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
