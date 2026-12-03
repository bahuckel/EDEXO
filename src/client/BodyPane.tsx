/**
 * The body pane: glance bar, planetary facts, sell range, candidate species (7.3).
 *
 * The pane keeps its state and what it works out from the body; its cards are components of their own in
 * bodyPane/ (the glance bar, the planetary card, the sell range, Exo-signals, the candidate species).
 */
import { usePressUnit, useTempUnit } from "./useUnits";
import { ArrivalTrip, bodyExpectedValue } from "@shared/systemTriage";
import { fmtLsExact } from "@shared/format";
import { FootfallContext } from "./footfallContext";
import { RowContext, LiveRun } from "./rowContext";
import { readableAtmosphereLead } from "@shared/atmosphereLabel";
import { footfallCertainty } from "@shared/footfallValue";
import { useCallback, memo, Suspense, useMemo, useState } from "react";
import type { BodyComputed, OrganicGenusLock, PlanetScan, SpeciesMatch } from "@shared/types";
import {
  formatPressurePill,
  formatTemperaturePillLine,
  gravityFromScan,
  journalPressureToAtm,
} from "./planetDisplayUtils";
import { exomasteryDetailHasContent, groupedSortedMatches } from "./speciesMatchHelpers";
import { bodyGenusProgress } from "@shared/genusProgress";
import { ExomasteryHabitatMatchModal } from "./SharedModals";
import { EDEXO_CODEX_NEW_ONLY_LS, readLsBool, writeLsBool } from "./lsPrefs";
import { oneOf, usePersistedState } from "./usePersistedState";
import type { JumponiumDTO } from "@shared/jumponium";
import { copyText } from "./copyText";
import { BodyGlanceBar } from "./bodyPane/BodyGlanceBar";
import { PlanetaryInfoPanel } from "./bodyPane/PlanetaryInfoPanel";
import { SellRangeSide } from "./bodyPane/SellRangeSide";
import { ExoSignalsPanel } from "./bodyPane/ExoSignalsPanel";
import { CandidatesPanel } from "./bodyPane/CandidatesPanel";
export { GlanceGenera } from "./BodyGlance";
export { UnknownPlantCards } from "./bodyPane/UnknownPlantCards";
export { expectedValueTitle } from "./bodyPane/expectedValueTitle";

/** One empty list for a body with no on-foot locks, so the rows' context value keeps its identity. */
const NO_LOCKS: readonly OrganicGenusLock[] = [];

export const BodyPane = memo(function BodyPane({
  body,
  liveRun,
  trip,
  includeBacteriumInSearch,
  onToggleIncludeBacterium,
  jumponium,
}: {
  body: BodyComputed;
  /** Jumponium aboard (shared/jumponium.ts), for the Jumponium field's hover. */
  jumponium?: JumponiumDTO | null;
  /** The sampling run in progress on this body, for the rows' n/3 progress; null otherwise. */
  liveRun: LiveRun | null;
  /** This body's flight from the arrival star, against the system's other biological bodies (A2). */
  trip?: ArrivalTrip | null;
  includeBacteriumInSearch: boolean;
  onToggleIncludeBacterium: () => void;
}) {
  const [exoPayoutDetailOpen, setExoPayoutDetailOpen] = useState(false);
  const [journalScanModalOpen, setJournalScanModalOpen] = useState(false);
  /**
   * The unlikely tier stays closed until asked for. Nothing is deleted from the candidate list any
   * more — planet class and atmosphere are weighted terms, not walls — so the default view is kept
   * short by hiding the demoted rows rather than by refusing to compute them.
   */
  const [showUnlikely, setShowUnlikely] = useState(false);
  /**
   * Rows by default from three candidates up (owner, 2026-10-04, plan 3.1), cards below that; the
   * Compact button is the commander's own choice and sticks.
   *
   * On a body with 30 candidates the hero layout renders 11,481 DOM elements and 22,288 px of
   * cards; compact renders 2,185 and 8,544 — the same answers in a fifth of the nodes. A new key:
   * the old one was written on every start whatever was clicked, so it cannot tell a choice from
   * the default.
   */
  const [candidateView, setCandidateView] = usePersistedState<"auto" | "rows" | "cards">(
    "edexo.candidateView",
    "auto",
    oneOf("auto", "rows", "cards"),
  );
  const [tempUnit, setTempUnit] = useTempUnit();
  const [pressUnit, setPressUnit] = usePressUnit();
  const [bodySummaryCopied, setBodySummaryCopied] = useState(false);
  const s = body.state;
  const sc = body.mergedScan?.PlanetClass?.trim()
    ? body.mergedScan
    : ((s.scan as PlanetScan | null | undefined) ?? null);
  const canOpenJournalScanModal =
    body.bodyScanDetail != null && exomasteryDetailHasContent(body.bodyScanDetail);

  const planetType = sc?.PlanetClass?.trim() || "—";
  const atmoRaw = (sc?.AtmosphereType || sc?.Atmosphere || "").trim();
  const atmosphereDisplay =
    !atmoRaw || atmoRaw.toLowerCase() === "none" ? "No Atmosphere" : readableAtmosphereLead(atmoRaw);

  const { gEarth, label: gravLabel } = gravityFromScan(sc ?? {});

  const tempK =
    sc?.SurfaceTemperature != null && !Number.isNaN(sc.SurfaceTemperature) ? sc.SurfaceTemperature : NaN;
  const est = body.estimatedSurfaceTempK;
  const tempLine = formatTemperaturePillLine(Number.isFinite(tempK) ? tempK : null, est, tempUnit);
  const tempStyleK = Number.isFinite(tempK) ? tempK : (est?.midK ?? NaN);

  const surfPressRaw =
    sc?.SurfacePressure != null && !Number.isNaN(sc.SurfacePressure) ? sc.SurfacePressure : null;
  const pressLabel = formatPressurePill(surfPressRaw, pressUnit);
  const pressAtmForStyle = surfPressRaw != null ? journalPressureToAtm(surfPressRaw) : NaN;

  const arrivalLs =
    sc?.distanceFromArrivalLs != null && Number.isFinite(sc.distanceFromArrivalLs)
      ? sc.distanceFromArrivalLs
      : null;
  const fromArrivalDisplay = arrivalLs != null ? fmtLsExact(arrivalLs) : "—";

  const landShort = sc == null ? "No detailed scan" : sc.Landable === true ? "Landable" : "Not landable";

  const bodySummaryOneLine = useMemo(() => {
    const parts = [body.tabLabel, planetType, atmosphereDisplay, landShort, gravLabel, tempLine, pressLabel];
    if (fromArrivalDisplay !== "—") parts.push(`${fromArrivalDisplay} from arrival`);
    return parts.join(" · ");
  }, [
    body.tabLabel,
    planetType,
    atmosphereDisplay,
    landShort,
    gravLabel,
    tempLine,
    pressLabel,
    fromArrivalDisplay,
  ]);

  const copyBodySummary = useCallback(() => {
    void (async () => {
      try {
        await copyText(bodySummaryOneLine);
        setBodySummaryCopied(true);
        window.setTimeout(() => setBodySummaryCopied(false), 1500);
      } catch {
        /* ignore */
      }
    })();
  }, [bodySummaryOneLine]);

  /*
    One row per genus with what has been done to it (guild request, 2026-09-24): the glance bar, the
    Exo-signals card and the on-foot list all read these, so the three can never disagree.
  */
  const genusRows = bodyGenusProgress(s.genusHints, s.organicGenusLocks, liveRun);
  // [CODEX] on a genus: one of its candidates here would be a new codex entry for this region.
  const codexGenera = new Map<string, SpeciesMatch>();
  for (const m of body.matches) {
    // A first beats a plain [CODEX] for the genus row.
    if (!m.unlikely && m.codexNew) {
      const k = m.entry.genus.trim().toLowerCase();
      if (!codexGenera.get(k)?.codexFirst) codexGenera.set(k, m);
    }
  }
  const signalCount = s.biologicalSignals;
  const unnamedSignals = signalCount != null ? Math.max(0, signalCount - genusRows.length) : 0;
  const comparisonBodySummary =
    [body.tabLabel, s.starSystem].filter((x) => (x ?? "").trim().length > 0).join(" · ") || "—";

  // Demoted candidates are computed like any other; they are only hidden from the default view.
  /**
   * Show only rows something has actually observed.
   *
   * Off by default, because the candidate list's job is to say what *could* be here — a species with
   * no evidence yet is the normal case across most of the galaxy, not a defect. Turning it on
   * answers a different and equally real question: "what has anyone actually confirmed around here?"
   * Useful when deciding whether a body is worth landing on rather than what to look for once down.
   *
   * It filters on evidence, never on likelihood, so it cannot be confused with the unlikely split
   * below — a demoted row that you personally scanned still passes.
   */
  const [evidenceOnly, setEvidenceOnly] = useState(false);
  /*
    Only what would be a new codex entry (guild tester report, 2026-09-30: "for people who money isn't
    a factor and just want to complete the Codex"). Remembered, like Compact. Filters on the same
    `codexNew` mark the [CODEX] tags come from, and on nothing else.
  */
  const [codexNewOnly, setCodexNewOnlyState] = useState(() => readLsBool(EDEXO_CODEX_NEW_ONLY_LS, false));
  const setCodexNewOnly = (v: boolean) => {
    setCodexNewOnlyState(v);
    writeLsBool(EDEXO_CODEX_NEW_ONLY_LS, v);
  };
  const codexNewCount = useMemo(() => body.matches.filter((m) => m.codexNew === true).length, [body.matches]);
  const hasEvidence = useCallback(
    (m: BodyComputed["matches"][0]) =>
      // The composition scanner naming it here counts (owner, 2026-10-06), as does any log on the body.
      m.confirmedByCompositionScan === true ||
      m.loggedBy != null ||
      (m.provenance != null && (m.provenance.firstHand || m.provenance.corpusInSystem > 0)),
    [],
  );
  const evidenceCount = useMemo(() => body.matches.filter(hasEvidence).length, [body.matches, hasEvidence]);
  const shownMatches = useMemo(
    () =>
      body.matches.filter((m) => (!evidenceOnly || hasEvidence(m)) && (!codexNewOnly || m.codexNew === true)),
    [evidenceOnly, codexNewOnly, body.matches, hasEvidence],
  );
  /*
    A species he has sampled here is listed with the candidates, banner and all.

    The owner, on Bacterium omentum: *"keep the [unlikely] banner after the name. But do not continue
    to hide it in the unlikely list if the user scans it."* The demotion is still true and still
    shown — `m.unlikely` is untouched, so the card keeps its banner and its reasons — but a row he
    has proved is on this body does not belong behind "show unlikely (N)".
  */
  const likelyMatches = useMemo(() => shownMatches.filter((m) => !m.unlikely || m.sampledHere === true), [shownMatches]);
  const compactCandidateView = candidateView === "auto" ? likelyMatches.length >= 3 : candidateView === "rows";
  const setCompactCandidateView = (next: (v: boolean) => boolean) =>
    setCandidateView(next(compactCandidateView) ? "rows" : "cards");
  const unlikelyMatches = useMemo(() => shownMatches.filter((m) => m.unlikely && m.sampledHere !== true), [shownMatches]);
  // Genus order from the co-occurrence solver, most likely first. Ordering only — the probabilities
  // behind it are not calibrated, so nothing here renders a number.
  const genusOrder = useMemo(() => body.genusLikelihoods?.map((l) => l.genus) ?? null, [body.genusLikelihoods]);
  // Grouped once per change, not in the JSX on every render (UI review P3) — the groups are new objects
  // each time, which also made memo(GenusMatchGroup) never skip.
  const likelyGroups = useMemo(() => groupedSortedMatches(likelyMatches, genusOrder), [likelyMatches, genusOrder]);
  // Computed with the snapshot (shared/unknownPlants.ts), so the HUD shows the same rows.
  const unknownSlots = body.unknownPlants ?? [];
  const unlikelyGroups = useMemo(() => groupedSortedMatches(unlikelyMatches, genusOrder), [unlikelyMatches, genusOrder]);

  // "Is this DSS worth it" (1.2.19): the body's expected value from the listed chances, beside the best case.
  const expected = useMemo(() => bodyExpectedValue(body), [body]);

  /*
    What the species rows read through context, as a value that holds still (audit 2026-10-22). A fresh object each
    render made every memoised GenusMatchGroup and its rows redraw on any render of this pane, undoing the memo above.
  */
  const organicLocks = body.state.organicGenusLocks;
  const rowCtx = useMemo(() => ({ locks: organicLocks ?? NO_LOCKS, live: liveRun }), [organicLocks, liveRun]);

  // The body's first-footfall answer, shared with every species card below (WEBUI-REDESIGN 1.2).
  const bodyFootfall = body.exoPayoutRange
    ? footfallCertainty({
        journalWasFootfalled: body.exoPayoutRange.journalWasFootfalled,
        commanderFirstFootfall: body.exoPayoutRange.commanderFirstFootfall,
      })
    : "unknown";

  return (
    <FootfallContext.Provider value={bodyFootfall}>
      <RowContext.Provider value={rowCtx}>
        <div className={`body-pane${compactCandidateView ? " body-pane--rows" : ""}`}>
          <BodyGlanceBar
            body={body}
            expected={expected}
            likelyCount={likelyMatches.length}
            genusRows={genusRows}
            arrivalLs={arrivalLs}
          />
          <div className="body-pane-left">
            <PlanetaryInfoPanel
              body={body}
              sc={sc}
              jumponium={jumponium}
              trip={trip}
              planetType={planetType}
              atmoRaw={atmoRaw}
              atmosphereDisplay={atmosphereDisplay}
              gEarth={gEarth}
              gravLabel={gravLabel}
              tempK={tempK}
              tempStyleK={tempStyleK}
              tempUnit={tempUnit}
              setTempUnit={setTempUnit}
              pressLabel={pressLabel}
              pressAtmForStyle={pressAtmForStyle}
              setPressUnit={setPressUnit}
              arrivalLs={arrivalLs}
              fromArrivalDisplay={fromArrivalDisplay}
              bodySummaryCopied={bodySummaryCopied}
              copyBodySummary={copyBodySummary}
            />

            {/*
              Sell range beside the planet card, both ending on the same line (owner, 2026-09-25: "cards
              same length, dynamically changing based on contents"); Exo-signals below them across both
              columns, or beside the planet card when there is no sell range. Stacked under the planet
              card, the two right-hand cards left its lower half empty (UI ideas 2026-11-16 §4.2). See
              bridge.css.
            */}
            <SellRangeSide
              body={body}
              includeBacteriumInSearch={includeBacteriumInSearch}
              exoPayoutDetailOpen={exoPayoutDetailOpen}
              setExoPayoutDetailOpen={setExoPayoutDetailOpen}
            />

            {/*
              Exo-signals, on its own (guild request, 2026-09-24): one row per genus with what has been
              done to it, so "what is left to scan here" is a glance, not a read through the candidate
              cards. Replaces the one-line strip that used to sit in the planetary card.
            */}
            <ExoSignalsPanel
              body={body}
              genusRows={genusRows}
              signalCount={signalCount}
              unnamedSignals={unnamedSignals}
              codexGenera={codexGenera}
              canOpenJournalScanModal={canOpenJournalScanModal}
              setJournalScanModalOpen={setJournalScanModalOpen}
            />
          </div>
          <div className="body-pane-right">
            <CandidatesPanel
              body={body}
              sc={sc}
              bodyFootfall={bodyFootfall}
              comparisonBodySummary={comparisonBodySummary}
              likelyMatches={likelyMatches}
              unlikelyMatches={unlikelyMatches}
              likelyGroups={likelyGroups}
              unlikelyGroups={unlikelyGroups}
              unknownSlots={unknownSlots}
              candidateView={candidateView}
              compactCandidateView={compactCandidateView}
              setCompactCandidateView={setCompactCandidateView}
              includeBacteriumInSearch={includeBacteriumInSearch}
              onToggleIncludeBacterium={onToggleIncludeBacterium}
              evidenceOnly={evidenceOnly}
              setEvidenceOnly={setEvidenceOnly}
              evidenceCount={evidenceCount}
              codexNewOnly={codexNewOnly}
              setCodexNewOnly={setCodexNewOnly}
              codexNewCount={codexNewCount}
              showUnlikely={showUnlikely}
              setShowUnlikely={setShowUnlikely}
            />
          </div>

          {journalScanModalOpen &&
          body.bodyScanDetail != null &&
          exomasteryDetailHasContent(body.bodyScanDetail) ? (
            <Suspense fallback={null}>
              <ExomasteryHabitatMatchModal
                variant="journal"
                detail={body.bodyScanDetail}
                varietyHints={null}
                exportBasename={null}
                genusDataDir=""
                comparisonBodySummary={comparisonBodySummary}
                onClose={() => setJournalScanModalOpen(false)}
                title={`Scan detail · ${body.tabLabel}`}
              />
            </Suspense>
          ) : null}
        </div>
      </RowContext.Provider>
    </FootfallContext.Provider>
  );
});
