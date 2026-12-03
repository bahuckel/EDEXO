/**
 * The species card's Other matching details (SpeciesCard.tsx): the drawer on the full card, and the help behind
 * the "?" of the modal the compact card opens. Moved out of the card unchanged (1.4.4 §4). The modal itself stays
 * in SpeciesCard.tsx beside the useModal call that owns its ref.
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

/** Behind the "?" beside the × of Other matching details (owner, 2026-10-23). */
export function OtherMatchHelp() {
  return (
    <>
      <p>
        This body set against the species' exomastery profile, one field per tile: the profile's most common
        value (or, for the host star, the most common star among the profile's bodies) above this body's own
        value from your journal scans.
      </p>
      <p>
        The profile is built by the data feeder from EDSM sample data. The tile's colour says how far this body
        is from the typical value; hover a tile for the full reading. Tiles marked Context are the match's own
        notes: a gate it checked, or where an imported reading came from.
      </p>
    </>
  );
}
