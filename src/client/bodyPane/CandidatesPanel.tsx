/**
 * The body pane's Candidate species card (BodyPane.tsx): its switches (Compact, Bacterium, Evidence, Codex new),
 * the likely species by genus, the unknown plants, and the unlikely ones behind their own toggle.
 */
import type { Dispatch, SetStateAction } from "react";
import type { UnknownPlantSlot } from "@shared/unknownPlants";
import type { BodyComputed, PlanetScan } from "@shared/types";
import type { FootfallCertainty } from "@shared/footfallValue";
import { settledMultiplier } from "@shared/footfallValue";
import { fmtCrShort } from "@shared/format";
import { FoldPanel } from "../ui/Fold";
import { SnapshotButton } from "../SnapshotButton";
import type { groupedSortedMatches } from "../speciesMatchHelpers";
import { candidateSpeciesDenomFromFss } from "../bodyHelpers";
import { GenusMatchGroup } from "../GenusMatchGroup";
import { Disclosure } from "../ui/glyphs";
import { UnknownPlantCards } from "./UnknownPlantCards";

type Match = BodyComputed["matches"][0];
type Groups = ReturnType<typeof groupedSortedMatches>;

export function CandidatesPanel({
  body,
  sc,
  bodyFootfall,
  comparisonBodySummary,
  likelyMatches,
  unlikelyMatches,
  likelyGroups,
  unlikelyGroups,
  unknownSlots,
  candidateView,
  compactCandidateView,
  setCompactCandidateView,
  includeBacteriumInSearch,
  onToggleIncludeBacterium,
  evidenceOnly,
  setEvidenceOnly,
  evidenceCount,
  codexNewOnly,
  setCodexNewOnly,
  codexNewCount,
  showUnlikely,
  setShowUnlikely,
}: {
  body: BodyComputed;
  sc: PlanetScan | null;
  bodyFootfall: FootfallCertainty;
  comparisonBodySummary: string;
  likelyMatches: Match[];
  unlikelyMatches: Match[];
  likelyGroups: Groups;
  unlikelyGroups: Groups;
  unknownSlots: readonly UnknownPlantSlot[];
  candidateView: "auto" | "rows" | "cards";
  compactCandidateView: boolean;
  setCompactCandidateView: (next: (v: boolean) => boolean) => void;
  includeBacteriumInSearch: boolean;
  onToggleIncludeBacterium: () => void;
  evidenceOnly: boolean;
  setEvidenceOnly: Dispatch<SetStateAction<boolean>>;
  evidenceCount: number;
  codexNewOnly: boolean;
  setCodexNewOnly: (v: boolean) => void;
  codexNewCount: number;
  showUnlikely: boolean;
  setShowUnlikely: Dispatch<SetStateAction<boolean>>;
}) {
  const s = body.state;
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
            <strong>Bacterium</strong> is off by default because it is low value on most routes; off
            means off, even for a bacterium the catalog remembers from a similar body.{" "}
            <strong>Evidence</strong> keeps only rows something has actually observed: scanned by you
            on this body (on foot or by the composition scanner), or confirmed in this system by Spansh. It filters on evidence, not on
            likelihood. <strong>Codex new</strong> keeps only species that would be a new entry in
            your codex (the ones tagged [CODEX]).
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
        const mult = settledMultiplier(bodyFootfall) ?? 1;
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
          <button
            type="button"
            className={`candidate-species-bacterium-toggle btn-top-toggle${includeBacteriumInSearch ? " btn-top-toggle--on" : ""}`}
            onClick={onToggleIncludeBacterium}
            aria-pressed={includeBacteriumInSearch}
            title="Include bacterium species (off by default: low value)."
          >
            Bacterium
          </button>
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
          <button
            type="button"
            className={`candidate-species-codex-toggle btn-top-toggle${codexNewOnly ? " btn-top-toggle--on" : ""}`}
            onClick={() => setCodexNewOnly(!codexNewOnly)}
            aria-pressed={codexNewOnly}
            disabled={codexNewCount === 0 && !codexNewOnly}
            title={
              codexNewCount === 0
                ? "No candidate here would be a new codex entry for you (or your codex log is not known yet)."
                : `Only the ${codexNewCount} species that would be new in your codex here.`
            }
          >
            {codexNewOnly ? `Codex new (${codexNewCount})` : "Codex new"}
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
              Nothing clears every criterion on this body — the {unlikelyMatches.length} candidate(s)
              below each disagree on one term.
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
