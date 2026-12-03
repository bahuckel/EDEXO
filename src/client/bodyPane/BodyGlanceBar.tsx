/**
 * The body pane's glance bar (BodyPane.tsx): body, price, expected value, candidates against signals, DSS, the
 * genera and the distance, in one line that stays put while the rest scrolls.
 */
import type { GenusProgressRow } from "@shared/genusProgress";
import type { TriageRow } from "@shared/systemTriage";
import type { BodyComputed } from "@shared/types";
import { fmtCrRangeShort, fmtCrShort } from "@shared/format";
import { payoutHeadline } from "../ExoPayoutRangePanel";
import { GlanceGenera } from "../BodyGlance";
import { Done, NotDone } from "../ui/glyphs";
import { expectedValueTitle } from "./expectedValueTitle";

export function BodyGlanceBar({
  body,
  expected,
  likelyCount,
  genusRows,
  arrivalLs,
}: {
  body: BodyComputed;
  /** The body's expected value from the listed chances (shared/systemTriage.ts), null without candidates. */
  expected: TriageRow | null;
  /** The candidates listed by default (not the unlikely ones). */
  likelyCount: number;
  genusRows: GenusProgressRow[];
  /** Light-seconds from the arrival point, null without a detailed scan. */
  arrivalLs: number | null;
}) {
  /* The glance bar (WEBUI-REDESIGN 5.1 / 5.2): what you look at on approach, and it stays put while
  the rest scrolls — body, price, candidates vs signals, DSS, distance, footfall. */
  return (
    <div className="glance" role="status">
      <span className="glance-body">{body.tabLabel}</span>
      <span className="glance-sep" aria-hidden="true" />
      {body.exoPayoutRange
        ? (() => {
            const h = payoutHeadline(body.exoPayoutRange);
            return (
              <span className={`glance-price glance-price--${h.certainty}`} title={`${h.tag}`}>
                {fmtCrRangeShort(h.min, h.max)} <small>CR</small>
                <span className={`price-tag price-tag--${h.certainty}`}>
                  {h.mult === 5 ? "×5" : h.certainty === "walked" ? "×1" : "×1 ?"}
                </span>
              </span>
            );
          })()
        : null}
      {expected && expected.expectedCredits > 0 ? (
        <span className="glance-item" title={expectedValueTitle(expected, !!body.state.dssComplete)}>
          ≈{fmtCrShort(expected.expectedCredits)} <small>exp</small>
          {expected.risk.mapFirst && !body.state.dssComplete ? (
            <span className="price-tag price-tag--map-first">DSS first</span>
          ) : null}
        </span>
      ) : null}
      <span className="glance-item">
        {likelyCount} <small>cand</small> / {body.state.biologicalSignals ?? "?"}{" "}
        <small>bio</small>
      </span>
      {/* The same mark as the Exo-signals card (review V5). */}
      <span
        className="glance-item"
        title={body.state.dssComplete ? "Mapped with the DSS" : "Not mapped with the DSS yet"}
      >
        <small>DSS</small> {body.state.dssComplete ? <Done /> : <NotDone />}
      </span>
      <GlanceGenera rows={genusRows} />
      {arrivalLs != null ? (
        <span className="glance-item">
          {arrivalLs === 0 ? "0" : arrivalLs.toLocaleString("en-US", { maximumFractionDigits: 0 })}{" "}
          {/* The game's spelling, Ls, as in the cards (review V5); the glance bar's capitals skip it. */}
          <small className="glance-unit-ls">Ls</small>
        </span>
      ) : null}
    </div>
  );
}
