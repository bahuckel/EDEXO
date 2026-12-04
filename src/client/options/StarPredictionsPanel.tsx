/**
 * Options › Star predictions (owner, 2026-12-01, docs/plan-01122026-procgen-checks.md): what the star predictor is
 * used for outside the Boxels screen — all stars, neutron stars only (default) or none — and the check file every
 * visited system goes into (predicted against real, why, and the planets seen), to correct the predictor with.
 */
import { useEffect, useState } from "react";
import {
  DEFAULT_STAR_PREDICTIONS,
  STAR_PREDICTION_MODES,
  type StarPredictionMode,
} from "@shared/starPredictions";
import type { ProcgenChecksStatusDTO } from "@shared/procgenChecks";
import { FoldPanel } from "../ui/Fold";
import { useToast } from "../ui/feedback";
import { postSetting } from "./postSetting";
import { isThisPc } from "../thisPc";

const pct = (x: number) => `${Math.round(x * 100)} %`;

/** The check file's line: how many systems, how many right, the journal pass's progress. */
export function checksLine(s: ProcgenChecksStatusDTO | null, mode: StarPredictionMode): string {
  if (mode === "off") return "Off: no system is checked.";
  if (!s) return "Reading…";
  const parts = [`${s.systems.toLocaleString("en-US")} system${s.systems === 1 ? "" : "s"} checked`];
  if (s.judged > 0) {
    // Told apart (docs/plan-1.4.5.md §2): an answer that did not know the system's age is a guess at whether the star
    // is still itself ("A?"), so the score of the ones that did is shown on its own.
    const u = s.ageUnknown;
    const aged = u ? s.judged - u.judged : 0;
    parts.push(
      u && u.judged > 0 && aged > 0
        ? `predicted right ${pct((s.right - u.right) / aged)} of ${aged.toLocaleString("en-US")} where the age was known, ${pct(u.right / u.judged)} of ${u.judged.toLocaleString("en-US")} where it was not`
        : `predicted right ${pct(s.right / s.judged)} of ${s.judged.toLocaleString("en-US")} with a known star`,
    );
  }
  if (s.pass && s.pass.state === "running")
    parts.push(`going through your journals: ${s.pass.done.toLocaleString("en-US")} of ${s.pass.total.toLocaleString("en-US")}`);
  return parts.join(" · ");
}

export function StarPredictionsPanel({ mode }: { mode: StarPredictionMode | undefined }) {
  const toast = useToast();
  const current = mode ?? DEFAULT_STAR_PREDICTIONS;
  const [shown, setShown] = useState<StarPredictionMode>(current);
  useEffect(() => setShown(current), [current]);
  const [status, setStatus] = useState<ProcgenChecksStatusDTO | null>(null);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () =>
      void fetch("/api/procgen/checks")
        .then((r) => (r.ok ? (r.json() as Promise<{ ok: boolean } & ProcgenChecksStatusDTO>) : null))
        .then((j) => {
          if (alive && j?.ok) setStatus(j);
        })
        .catch(() => {
          /* the line stays as it was */
        });
    load();
    const t = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  const pick = (m: StarPredictionMode) => {
    setShown(m);
    void postSetting("/api/settings/star-predictions", { value: m }).then((r) => {
      if (!r.ok) {
        setShown(current);
        toast.error(r.error ?? "Could not change Star predictions.");
      }
    });
  };
  const label = STAR_PREDICTION_MODES.find((m) => m.key === shown) ?? STAR_PREDICTION_MODES[1]!;
  return (
    <FoldPanel
      foldKey="options-star-predictions"
      defaultOpen={false}
      className="options-meta-block"
      title="Star predictions"
      summary={label.label}
      help={
        <>
          <p>
            EDEXO reads the game&apos;s dice from a system&apos;s address and predicts its arrival star before anyone
            has seen it: the Boxels screen does it for every row. This chooses where else it is used.{" "}
            <strong>All stars</strong>: the galaxy map shows the predicted star of any system whose star nobody has
            recorded (hover, the selected system, the Finder&apos;s main-star filter). <strong>Neutron stars only</strong>:
            the route plotter&apos;s predicted neutron stars. <strong>None</strong>: neither, and nothing runs in the
            background.
          </p>
          <p>
            With All or Neutron, every system you visit is checked: what the prediction would have been before you
            arrived, why, and what the star was, with the planets you saw there. It goes into a file on this PC (
            <code>edexo-star-checks.jsonl</code>, beside your settings) that is used to correct the predictions, as the
            exobiology misses are. Your older journals are gone through once, in the background. Nothing is sent.
          </p>
        </>
      }
    >
      <div className="options-oneline" role="radiogroup" aria-label="Star predictions">
        {STAR_PREDICTION_MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            role="radio"
            aria-checked={shown === m.key}
            className={`btn-top-toggle${shown === m.key ? " btn-top-toggle--on" : ""}`}
            title={m.hint}
            onClick={() => pick(m.key)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="dim tiny">{label.hint}</p>
      <div className="options-oneline">
        <span className="dim tiny" role="status">
          {checksLine(status, shown)}
        </span>
        {isThisPc() && status && status.systems > 0 ? (
          <button
            type="button"
            className="btn secondary tiny ui-btn ui-btn--secondary ui-btn--sm"
            disabled={opening}
            onClick={() => {
              setOpening(true);
              void fetch("/api/procgen/checks/open", { method: "POST" })
                .then((r) => r.json() as Promise<{ ok: boolean; error?: string }>)
                .then((r) => {
                  if (!r.ok) toast.error(r.error ?? "Could not open the check file.");
                })
                .catch(() => toast.error("Could not open the check file."))
                .finally(() => setOpening(false));
            }}
          >
            Open JSON
          </button>
        ) : null}
      </div>
    </FoldPanel>
  );
}
