/** A rank with about how many credits to the next one (shared/rankProgress.ts). */
import { fmtCrTick, fmtPct } from "@shared/format";
import type { RankEstimateDTO } from "@shared/rankProgress";

/** The bar is the game's own reading, with what was sold since drawn on top of it as the estimate. */
export function RankRow({ label, e }: { label: string; e: RankEstimateDTO | null }) {
  if (!e) return null;
  const read = e.progressPct ?? 0;
  const est = e.estimatedPct ?? read;
  const basis =
    e.basis === "promotion"
      ? `Measured from your promotion to ${e.name} (${e.basisAt?.slice(0, 10)}): the credits you sold since, against the game's progress reading.`
      : e.basis === "readings"
        ? `Measured between two of the game's progress readings of this rank (from ${e.basisAt?.slice(0, 10)}), against the credits you sold in between.`
        : "";
  const text = !e.next
    ? "Highest rank."
    : e.creditsToNext != null
      ? `about ${fmtCrTick(e.creditsToNext)} CR to ${e.next}`
      : read === 0
        ? `to ${e.next}: sell some data first — the estimate needs progress to measure`
        : `to ${e.next}: not enough progress in your journals yet to measure`;
  return (
    <div
      className="stats-rank"
      title={[
        basis,
        e.progressAt ? `The game's last reading: ${fmtPct(read)} (${e.progressAt.slice(0, 10)}).` : "",
        "Frontier does not publish the thresholds; this is measured from your own journals.",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span className="stats-rank__k">{label}</span>
      <span className="stats-rank__name">
        {e.name}
        {e.next ? <span className="dim"> → {e.next}</span> : null}
      </span>
      <span className="stats-rank__bar" aria-hidden="true">
        <i className="stats-rank__est" style={{ width: `${Math.min(100, est)}%` }} />
        <i className="stats-rank__read" style={{ width: `${Math.min(100, read)}%` }} />
      </span>
      <span className="stats-rank__pct">{fmtPct(Math.floor(est))}</span>
      <span className="stats-rank__to dim">{text}</span>
    </div>
  );
}
