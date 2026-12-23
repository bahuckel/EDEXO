/**
 * The body pane's Candidate species card (BodyPane.tsx): its switches (Compact, Filter, Evidence),
 * the likely species by genus, the unknown plants, and the unlikely ones behind their own toggle.
 */
import type { Dispatch, SetStateAction } from "react";
import type { UnknownPlantSlot } from "@shared/unknownPlants";
import type { BodyComputed, PlanetScan } from "@shared/types";
import { fmtCrShort } from "@shared/format";
import { FoldPanel } from "../ui/Fold";
import { SnapshotButton } from "../SnapshotButton";
import type { groupedSortedMatches } from "../speciesMatchHelpers";
import { candidateSpeciesDenomFromFss } from "../bodyHelpers";
import { GenusMatchGroup } from "../GenusMatchGroup";
import { Disclosure } from "../ui/glyphs";
import { UnknownPlantCards } from "./UnknownPlantCards";
import { useFootfallPrice } from "../footfallContext";
import { FilteredOutLine, NoFilterMatch } from "./FilteredOut";
import { ExoFilterButton } from "../ExoFilterButton";
import type { ExoFilter, ExoFilterView } from "@shared/exoFilter";

type Match = BodyComputed["matches"][0];
type Groups = ReturnType<typeof groupedSortedMatches>;

export function CandidatesPanel({
  body,
  sc,
  comparisonBodySummary,
  likelyMatches,
  unlikelyMatches,
  likelyGroups,
  unlikelyGroups,
  unknownSlots,
  candidateView,
  compactCandidateView,
  setCompactCandidateView,
  filter,
  filterView,
  onOpenFilter,
  evidenceOnly,
  setEvidenceOnly,
  evidenceCount,
  showUnlikely,
  setShowUnlikely,
}: {
  body: BodyComputed;
  sc: PlanetScan | null;
  comparisonBodySummary: string;
  likelyMatches: Match[];
  unlikelyMatches: Match[];
  likelyGroups: Groups;
  unlikelyGroups: Groups;
  unknownSlots: readonly UnknownPlantSlot[];
  candidateView: "auto" | "rows" | "cards";
  compactCandidateView: boolean;
  setCompactCandidateView: (next: (v: boolean) => boolean) => void;
  filter: ExoFilter;
  /** This body through the filter. */
  filterView: ExoFilterView;
  onOpenFilter: () => void;
  evidenceOnly: boolean;
  setEvidenceOnly: Dispatch<SetStateAction<boolean>>;
  evidenceCount: number;
  showUnlikely: boolean;
  setShowUnlikely: Dispatch<SetStateAction<boolean>>;
}) {
  const s = body.state;
  const { mult } = useFootfallPrice(null);
  return (
    <FoldPanel
      foldKey="candidates"
      className="panel--candidate-species"
      help={
        <>
          <p>
            <strong>Chance here</strong> is the one calibrated probability on a row: how likely this
            species is one of the ones actually on this body. <strong>Fit</strong> is a similarity
            score against the bodies the species was found on in the feeder corpus; it is not a
            probability. <strong>Gap</strong> is the minimum distance between the three samples of
            that genus.
          </p>
          <p>
            <strong>Compact</strong> shows one row per species; click a row for its full card.{" "}
            <strong>Filter</strong> opens a window where you choose what you want to see: value, genera, rarity, new
            codex entries, and more. It starts empty, with everything shown.{" "}
            <strong>Evidence</strong> keeps only rows something has actually observed: scanned by you
            on this body (on foot or by the composition scanner), or confirmed in this system by Spansh. It filters on evidence, not on
            likelihood.
          </p>
          <p>
            A chance is yellow under 50 %, orange under 25 % and red under 10 %.
          </p>
          <p>
            <strong>Unlikely</strong> rows disagree with this body on one criterion: planet class,
            atmosphere, or a value just outside its band. Codex lists are not walls; the planet-class
            list alone rejects 4.1 % of the bodies where a species was really found.
          </p>
          {/* Behind the [?] rather than above the list (owner, 2026-09-25). */}
          {body.approximateMatchingUsed ? (
            <p>
              <strong>On this body:</strong> the list includes a species confirmed on foot that the
              codex gates would have excluded.
            </p>
          ) : null}
        </>
      }
      title={`Candidate species (${likelyMatches.length}/${candidateSpeciesDenomFromFss(s)})`}
      summary={(() => {
        const best = likelyMatches.reduce((b, m) => Math.max(b, m.priceCredits ?? 0), 0) * mult;
        return `${likelyMatches.length} candidate${likelyMatches.length === 1 ? "" : "s"}${best > 0 ? ` · best ${fmtCrShort(best)} CR${mult === 5 ? " ×5" : ""}` : ""}`;
      })()}
      aside={
        <div className="candidate-species-toggles">
          <SnapshotButton what="candidates" />
          <button
            type="button"
            className={`candidate-species-compact-toggle btn-top-toggle${compactCandidateView ? " btn-top-toggle--on" : ""}`}
            onClick={() => setCompactCandidateView((v) => !v)}
            aria-pressed={compactCandidateView}
            title={
              candidateView === "auto"
                ? "Rows from three candidates up, cards below; click to choose for yourself. Click a row for its full card."
                : "Compact rows; click a row for its full card."
            }
          >
            Compact
          </button>
          <ExoFilterButton filter={filter} onOpen={onOpenFilter} />
          <button
            type="button"
            className={`candidate-species-evidence-toggle btn-top-toggle${evidenceOnly ? " btn-top-toggle--on" : ""}`}
            onClick={() => setEvidenceOnly((v) => !v)}
            aria-pressed={evidenceOnly}
            disabled={evidenceCount === 0 && !evidenceOnly}
            title={
              evidenceCount === 0
                ? "Nothing confirmed here yet — every row is a prediction."
                : `Only the ${evidenceCount} row${evidenceCount === 1 ? "" : "s"} confirmed by you or by Spansh.`
            }
          >
            {evidenceOnly ? `Evidence (${evidenceCount})` : "Evidence"}
          </button>
        </div>
      }
    >
      {body.state.autoScanOnly ? (
        // AutoScanned only (owner, 2026-10-05): no signal count, so no candidates until the FSS.
        <p className="autoscan-note" role="note">
          <span className="autoscan-note__icon" aria-hidden>
            ◎
          </span>
          Unknown number of signals: the ship only AutoScanned this body. Scan the planet with the FSS to
          see its possible exobiology.
        </p>
      ) : !filterView.match && likelyMatches.length === 0 ? (
        <NoFilterMatch view={filterView} signals={s.biologicalSignals} onOpen={onOpenFilter} />
      ) : body.matches.length === 0 ? (
        unknownSlots.length ? (
          <UnknownPlantCards slots={unknownSlots} />
        ) : (
          <p className="dim">No candidates for this body.</p>
        )
      ) : (
        <>
          {likelyMatches.length === 0 ? (
            <p className="dim tiny">
              {evidenceOnly
                ? "Nothing here is confirmed yet."
                : unlikelyMatches.length
                  ? `Nothing clears every criterion on this body — the ${unlikelyMatches.length} candidate(s) below each disagree on one term.`
                  : "Nothing clears every criterion on this body, and your filter leaves out the candidates that disagree on one term."}
            </p>
          ) : (
            <div className="species-list">
              {likelyGroups.map((group) => (
                <GenusMatchGroup
                  key={group.groupKey}
                  group={group}
                  scan={sc}
                  estimatedSurfaceTempK={body.estimatedSurfaceTempK}
                  comparisonBodySummary={comparisonBodySummary}
                  hostStarType={
                    body.speciesMatchContext?.colourStarType ??
                    body.speciesMatchContext?.parentStarType
                  }
                  hostStarTypes={body.speciesMatchContext?.hostStarClasses}
                  compactCandidateView={compactCandidateView}
                  genusConfirmed={body.genusFilterActive}
                />
              ))}
            </div>
          )}
          {unknownSlots.length ? <UnknownPlantCards slots={unknownSlots} /> : null}
          <FilteredOutLine view={filterView} onOpen={onOpenFilter} />
          {unlikelyMatches.length > 0 ? (
            <div className="candidate-species-unlikely">
              <button
                type="button"
                className={`candidate-species-unlikely-toggle${showUnlikely ? " candidate-species-unlikely-toggle--on" : ""}`}
                onClick={() => setShowUnlikely((v) => !v)}
                title="One criterion off — unlikely, not impossible."
              >
                <Disclosure open={showUnlikely} /> {showUnlikely ? "Hide" : "Show"} unlikely (
                {unlikelyMatches.length})
              </button>
              {showUnlikely ? (
                <>
                  <p className="candidate-species-unlikely-note dim tiny">
                    Each of these disagrees on one criterion, shown on the card. Codex lists are not
                    walls: the planet-class list alone rejects 4.1% of the bodies where a species was
                    really found.
                  </p>
                  <div className="species-list species-list--unlikely">
                    {unlikelyGroups.map((group) => (
                      <GenusMatchGroup
                        key={`unlikely-${group.groupKey}`}
                        group={group}
                        scan={sc}
                        estimatedSurfaceTempK={body.estimatedSurfaceTempK}
                        comparisonBodySummary={comparisonBodySummary}
                        hostStarType={
                          body.speciesMatchContext?.colourStarType ??
                          body.speciesMatchContext?.parentStarType
                        }
                        hostStarTypes={body.speciesMatchContext?.hostStarClasses}
                        compactCandidateView={compactCandidateView}
                        alwaysShowGenus
                      />
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </FoldPanel>
  );
}
