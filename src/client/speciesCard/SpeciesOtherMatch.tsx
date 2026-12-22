/**
 * The species card's Other matching details drawer (SpeciesCard.tsx).
 */
import type { RefObject } from "react";
import type { OtherMatchDetailCardDTO } from "@shared/types";
import { OtherMatchDetailCardsGrid } from "../SpeciesCardBits";

export function SpeciesOtherMatchDrawer({
  otherDetailsOpen,
  setOtherDetailsOpen,
  showFootfallBadge,
  otherDetailsFocusRef,
  otherDetailCards,
}: {
  otherDetailsOpen: boolean;
  setOtherDetailsOpen: (next: (v: boolean) => boolean) => void;
  showFootfallBadge: boolean;
  otherDetailsFocusRef: RefObject<HTMLDivElement | null>;
  otherDetailCards: OtherMatchDetailCardDTO[];
}) {
  return (
    <div className="species-other-match-shell species-other-match-shell--drawer">
      <div className="species-other-match-drawer-toolbar">
        <button
          type="button"
          className="species-other-match-drawer-toggle"
          aria-expanded={otherDetailsOpen}
          onClick={() => setOtherDetailsOpen((v) => !v)}
        >
          <span
            className={`species-other-match-drawer-chevron${otherDetailsOpen ? " species-other-match-drawer-chevron--open" : ""}`}
            aria-hidden
          >
            ›
          </span>
          <span className="species-other-match-shell-title">Other matching details</span>
        </button>
        {showFootfallBadge ? (
          <span
            className="species-other-match-footfall-pill"
            title="Includes foot-catalog confirmation context"
          >
            FOOTFALL
          </span>
        ) : null}
      </div>
      <div
        ref={otherDetailsFocusRef}
        tabIndex={-1}
        className={`species-other-match-drawer-panel${otherDetailsOpen ? " species-other-match-drawer-panel--open" : ""}`}
      >
        <div className="species-other-match-shell-collapse-inner">
          <OtherMatchDetailCardsGrid cards={otherDetailCards} />
        </div>
      </div>
    </div>
  );
}
