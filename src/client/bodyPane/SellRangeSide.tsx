/**
 * The body pane's Organic sell range card beside the planet card (BodyPane.tsx), and the detail view its price
 * opens.
 */
import type { BodyComputed } from "@shared/types";
import { fmtCrRangeShort } from "@shared/format";
import { ExoPayoutRangePanel, payoutHeadline } from "../ExoPayoutRangePanel";
import { FoldPanel } from "../ui/Fold";
import { ExoPayoutRangeDetailModal } from "../ExoPayoutRangeDetailModal";

export function SellRangeSide({
  body,
  includeBacteriumInSearch,
  exoPayoutDetailOpen,
  setExoPayoutDetailOpen,
}: {
  body: BodyComputed;
  includeBacteriumInSearch: boolean;
  exoPayoutDetailOpen: boolean;
  setExoPayoutDetailOpen: (open: boolean) => void;
}) {
  return body.exoPayoutRange ? (
    <div className="dossier-side">
      <FoldPanel
        foldKey="sell-range"
        className="exo-payout-collapsible card-neon"
        title="Organic sell range"
        help={
          <>
            <p>
              <strong>One price, the right one.</strong> First footfall on a body pays five times
              the list price for every species there. When your journal shows the footfall is
              still open you see the ×5 figures; when the body has been walked, ×1; when it is
              unknown, ×1 with the ×5 as a second line.
            </p>
            <p>
              <strong>The band</strong> takes k = min(bio signals, priced candidates) and shows
              the k cheapest against the k priciest distinct list prices. The detail view (click
              the price) has the per-species table.
            </p>
            <p>
              <strong>Bio signals</strong> is the FSS or DSS count from the journal, falling back
              to the DSS genus list length. <strong>Candidates</strong> counts species after the
              same gates as the candidate list; only rows with a strict price-list match are
              priced. Fewer candidates than signals means a gate is too narrow: try Include
              Bacterium or narrow with a DSS or an on-foot confirmation.
            </p>
          </>
        }
        summary={(() => {
          const h = payoutHeadline(body.exoPayoutRange);
          return `${fmtCrRangeShort(h.min, h.max)} CR · ${h.tag}`;
        })()}
      >
        <button
          type="button"
          className="exo-payout-range-panel exo-payout-range-panel--clickable exo-payout-inner-click"
          onClick={() => setExoPayoutDetailOpen(true)}
        >
          <ExoPayoutRangePanel pr={body.exoPayoutRange} variant="main" />
        </button>
      </FoldPanel>
      {exoPayoutDetailOpen ? (
        <ExoPayoutRangeDetailModal
          pr={body.exoPayoutRange}
          bodyTabLabel={body.tabLabel}
          includeBacteriumInSearch={includeBacteriumInSearch}
          onClose={() => setExoPayoutDetailOpen(false)}
        />
      ) : null}
    </div>
  ) : null;
}
