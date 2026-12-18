/**
 * "Your runs": the trade runs in his journals (bought at A, sold at B) with what each made and how long it took, and
 * the pace measured on his round trips, which times every route in the search (src/server/traderPace.ts).
 */
import { fmtCrExact, fmtCrShort, fmtLy } from "../../shared/format";
import { EmptyState } from "../ui/EmptyState";
import { FoldPanel } from "../ui/Fold";
import { commodityName, duration } from "./traderFormat";
import type { TraderPace, TradeRun } from "./traderTypes";

/** "today 14:05", "yesterday 09:12", else "4 Jun 18:06": by calendar day, not by 24-hour blocks. */
export function when(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const hm = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const back = Math.round((day(now) - day(d)) / 86_400_000);
  if (back === 0) return `today ${hm}`;
  if (back === 1) return `yesterday ${hm}`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + ` ${hm}`;
}

export function PacePanel({ pace }: { pace: TraderPace | null }) {
  return (
    <FoldPanel
      foldKey="tr-pace"
      heading="h2"
      className="tr-panel"
      title="Your pace"
      summary={pace ? `${pace.secondsPerJump != null ? `${Math.round(pace.secondsPerJump)} s a jump · ` : ""}${duration(pace.stopSeconds)} a stop` : "after your first round trip"}
      help={
        <p>
          Measured on your last round trips A → B → A (bought at A, sold at B, docked at A again): the seconds a jump takes
          you, scooping and aiming included, and a stop's own time, docking and trading included. Supercruise to each
          station comes on top, longer the farther it is from its star.
        </p>
      }
    >
      {pace ? (
        <div className="tr-pacebox">
          <div className="facts tr-facts tr-facts--pace">
            <div className="fact">
              <span className="fact-k">A jump</span>
              <span className="fact-v">{pace.secondsPerJump != null ? `${Math.round(pace.secondsPerJump)} s` : "—"}</span>
            </div>
            <div className="fact">
              <span className="fact-k">A stop</span>
              <span className="fact-v">{duration(pace.stopSeconds)}</span>
            </div>
            <div className="fact">
              <span className="fact-k">Longest jump</span>
              <span className="fact-v">{pace.longestJumpLy != null ? fmtLy(pace.longestJumpLy) : "—"}</span>
            </div>
            <div className="fact tr-fact--wide" title={`Measured on ${pace.roundTrips} round trip${pace.roundTrips === 1 ? "" : "s"}`}>
              <span className="fact-k">Last round trip · {when(pace.lastAt)}</span>
              <span className="fact-v">
                {pace.last.from} ⇄ {pace.last.to} <small>· {pace.last.minutes} min</small>
              </span>
            </div>
          </div>
        </div>
      ) : (
        <p className="tr-dim tr-small tr-pad">
          Fly one round trip: buy at a station (A), sell at another (B), then dock at A again. From then on every route shows
          its time and profit per hour at your own speed.
        </p>
      )}
    </FoldPanel>
  );
}

export function RunsView({
  runs,
  pace,
  error = null,
  onRetry,
}: {
  runs: TradeRun[] | null;
  pace: TraderPace | null;
  error?: string | null;
  onRetry?: () => void;
}) {
  const total = (runs ?? []).reduce((n, r) => n + r.profit, 0);
  const best = (runs ?? []).reduce<TradeRun | null>((b, r) => (r.perHour != null && (b?.perHour == null || r.perHour > b.perHour) ? r : b), null);
  return (
    <div className="tr-runs">
      <PacePanel pace={pace} />
      <FoldPanel
        foldKey="tr-runs"
        heading="h2"
        className="tr-panel tr-panel--flush"
        title="Your trade runs"
        summary={runs?.length ? `the last ${runs.length} of the past year` : "none yet"}
        aside={
          runs?.length ? (
            <span className="tr-aside">
              {fmtCrShort(total)} made{best?.perHour != null ? ` · best ${fmtCrShort(best.perHour)}/h` : ""}
            </span>
          ) : null
        }
      >
        {!runs && error ? (
          <div className="tr-pad">
            <EmptyState
              tone="error"
              action={
                onRetry ? (
                  <button type="button" className="btn-top-neutral" onClick={onRetry}>
                    Try again
                  </button>
                ) : undefined
              }
            >
              {error}
            </EmptyState>
          </div>
        ) : !runs ? (
          <p className="tr-dim tr-pad">Reading your journals…</p>
        ) : runs.length ? (
          <ol className="tr-runlist">
            {runs.map((r) => (
              <li key={r.at} className={`tr-run${r.round ? " tr-run--round" : ""}`}>
                <div className="tr-run__when">
                  {when(r.at)}
                  {r.round ? (
                    <span className="sys-chip sys-chip--ok" title="Part of a round trip your pace is measured on">
                      round trip
                    </span>
                  ) : null}
                </div>
                <div className="tr-run__way">
                  <span title={r.from.system}>{r.from.station}</span>
                  <span className="tr-dim" aria-hidden="true">
                    {" "}
                    →{" "}
                  </span>
                  <span title={r.to.system}>{r.to.station}</span>
                  <span className="tr-dim tr-small">
                    {" "}
                    · {r.from.system === r.to.system ? r.to.system : `${r.from.system} → ${r.to.system}`}
                  </span>
                </div>
                <div className="tr-run__goods">
                  {r.goods.map((g) => `${g.tons.toLocaleString("en-US")} t ${commodityName(g.name)}`).join(", ") || "—"}
                </div>
                <div className="tr-run__num tr-run__num--profit" title={fmtCrExact(r.profit)}>
                  <b className={r.profit >= 0 ? "tr-money" : "tr-loss"}>{fmtCrShort(r.profit)}</b>
                </div>
                <div className="tr-run__num tr-run__num--time tr-small">
                  {r.minutes} min · {r.jumps} j
                </div>
                <div className="tr-run__num tr-run__num--hour tr-small" title="Profit over the time from undocking at A to docking at B">
                  {r.perHour != null ? `${fmtCrShort(r.perHour)}/h` : "—"}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <div className="tr-pad">
            <EmptyState>
              No trade runs in your journals of the past year. Buy at one station and sell at another: the run shows here,
              with what it made and how long it took.
            </EmptyState>
          </div>
        )}
      </FoldPanel>
    </div>
  );
}
