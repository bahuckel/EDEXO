/**
 * The full species card and its sub-blocks, split out of App.tsx (7.3).
 *
 * 1.4.4 §4: the card's blocks (photo button, compact payout, attribute grid, identity, the Other matching details
 * drawer) and its photo choice are components and a hook of their own under speciesCard/; the card keeps its state
 * and hooks in the order they always ran, lays the blocks out, and keeps the Other matching details modal beside the
 * useModal call that owns its ref.
 */
import { STREAMER_MODE } from "./streamerMode";
import { fmtCrExact } from "@shared/format";
import { useModal } from "./ui/useModal";
import { useFootfallCertainty } from "./footfallContext";
import { settledMultiplier } from "@shared/footfallValue";
import { PhotoCredit, isPlaceholderPhoto } from "./photoCredit";
import { PhotoGallery } from "./PhotoGallery";
import { matchHasDetail, matchOtherCardCount, useMatchDetail } from "./useMatchDetail";
import { useToast } from "./ui/feedback";
import { memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type {
  BodyComputed,
  EstimatedSurfaceTempBand,
  OtherMatchDetailCardDTO,
  PlanetScan,
} from "@shared/types";
import {
  candidateMorphColorShortLabel,
  candidateMorphColorShortLabelForHosts,
} from "@shared/candidateSpawnHints";
import {
  footCatalogBadgeText,
  labelForReasonField,
  primaryMatchQuad,
  predictedColourCause,
  speciesCaptionParts,
  speciesMatchExtraReasons,
  titleCaseSpeciesWords,
} from "./speciesMatchHelpers";
import { ExomasteryHabitatMatchModal, ModalLoading } from "./SharedModals";
import { EMPTY_REASONS, OtherMatchDetailCardsGrid } from "./SpeciesCardBits";
import { ModalHead } from "./ui/ModalHead";
import { useTempUnit } from "./useUnits";
import { Tooltip } from "./ui/Tooltip";
import { FootScanMatchCard } from "./SpeciesCardParts";
import { createPortal } from "react-dom";
import { SpeciesCompactPayout, SpeciesThumbButton } from "./speciesCard/SpeciesCardMedia";
import { SpeciesQuadGrid } from "./speciesCard/SpeciesQuadGrid";
import { SpeciesIdentityNeon } from "./speciesCard/SpeciesIdentityNeon";
import { OtherMatchHelp, SpeciesOtherMatchDrawer } from "./speciesCard/SpeciesOtherMatch";
import { useSpeciesCardPhotos } from "./speciesCard/useSpeciesCardPhotos";
export { ExoMissLogPanel } from "./ExoMissLogPanel";

export const SpeciesCard = memo(function SpeciesCard({
  m,
  scan,
  estimatedSurfaceTempK,
  comparisonBodySummary,
  hostStarType,
  hostStarTypes,
  compactCandidateView,
  genusOdds = null,
}: {
  m: BodyComputed["matches"][0];
  scan: PlanetScan | null;
  estimatedSurfaceTempK: EstimatedSurfaceTempBand | null;
  comparisonBodySummary: string;
  hostStarType?: string;
  /** Every star that could be the host, when the body orbits a barycentre rather than one star. */
  hostStarTypes?: string[];
  compactCandidateView?: boolean;
  /** The genus's species split, shown under the chance bar when the genus has several candidates. */
  genusOdds?: { items: BodyComputed["matches"]; confirmed: boolean } | null;
}) {
  const e = m.entry;
  /*
    The value a card shows is the value this plant pays *here* (WEBUI-REDESIGN 1.2): ×5 when the
    body's first footfall is still open, ×1 when somebody has walked it, ×1 with the ×5 one hover
    away when the journal has not said. The body pane provides the answer.
  */
  const footfall = useFootfallCertainty();
  const priceMult: 1 | 5 = settledMultiplier(footfall) ?? 1;
  const priceTag = footfall === "unwalked" ? "×5" : footfall === "walked" ? "×1" : "×1 ?";
  const priceTitle =
    m.priceCredits == null
      ? ""
      : footfall === "unwalked"
        ? `${fmtCrExact(m.priceCredits * 5)} — first footfall ×5 (list ${fmtCrExact(m.priceCredits)})`
        : footfall === "walked"
          ? `${fmtCrExact(m.priceCredits)} — list price; this body has been walked, the ×5 is gone`
          : `${fmtCrExact(m.priceCredits)} list; ${fmtCrExact(m.priceCredits * 5)} if you take first footfall here (unknown yet)`;
  const [tempUnit, setTempUnit] = useTempUnit();
  const quadCells = useMemo(() => {
    const base = primaryMatchQuad(m, scan, estimatedSurfaceTempK, tempUnit);
    const exo = m.exomasteryProfilePresent && matchHasDetail(m);
    return base.map((c) => (exo && c.key !== "SurfaceTemperature" ? { ...c, openExomasteryModal: true } : c));
  }, [m, scan, estimatedSurfaceTempK, tempUnit]);
  const extras = useMemo(() => speciesMatchExtraReasons(m), [m]);
  const [exoDetailOpen, setExoDetailOpen] = useState(false);
  // Open from the start in streamer mode, where nobody can click it open (owner, 2026-10-03).
  const [otherDetailsOpen, setOtherDetailsOpen] = useState(STREAMER_MODE);
  const [otherMatchModalOpen, setOtherMatchModalOpen] = useState(false);
  // Fetched on first open of the modal or the drawer (UI review P1b); see useMatchDetail.
  /* "Why this chance" (owner, 2026-10-04): the strip under the chance, fetched when opened. */
  const [whyOpen, setWhyOpen] = useState(false);
  const lazyDetail = useMatchDetail(m, exoDetailOpen || otherDetailsOpen || otherMatchModalOpen || whyOpen);
  const lazyCards = lazyDetail.data?.otherCards;
  const otherDetailCards = useMemo((): OtherMatchDetailCardDTO[] => {
    const xs = lazyCards ?? [];
    const fromReasons: OtherMatchDetailCardDTO[] = extras.map((r, i) => ({
      id: `reas-${r.field}-${i}`,
      priority: 920 + i,
      shortTitle: labelForReasonField(r.field),
      topLegend: "Context",
      topValue: r.field === "Source" ? "Import" : "Gate",
      bottomLegend: r.field === "Source" ? "Path or note" : "Reading",
      bottomValue: r.detail?.trim() ? r.detail.trim() : "—",
      tooltip:
        r.field === "Source"
          ? `Source metadata: ${r.detail?.trim() ?? "—"}`
          : `${labelForReasonField(r.field)} — ${r.detail?.trim() ?? "—"}`,
      highlight: "neutral",
    }));
    return [...xs, ...fromReasons].sort(
      (a, b) => a.priority - b.priority || a.shortTitle.localeCompare(b.shortTitle),
    );
  }, [lazyCards, extras]);

  /*
   * The body's own materials decide the colour for material-driven species, and the card already
   * has the scan. Passing it is the whole fix for "Bacterium Vesicula (unknown)" on a body whose
   * only colour-driving material was yttrium.
   */
  const morphColorRaw = useMemo(
    () =>
      // What was actually logged here beats any prediction (bug report 2026-09-26).
      m.confirmedColour ??
      m.predictedColour ??
      (hostStarType
        ? candidateMorphColorShortLabel(e, hostStarType, scan?.materials)
        : candidateMorphColorShortLabelForHosts(e, hostStarTypes, scan?.materials)),
    [m.confirmedColour, m.predictedColour, e, hostStarType, hostStarTypes, scan?.materials],
  );
  const morphColorDisplay =
    morphColorRaw === "(unknown)" ? morphColorRaw : titleCaseSpeciesWords(morphColorRaw);
  const colourCause = useMemo(
    () => predictedColourCause(m, hostStarType, hostStarTypes, scan?.materials),
    [m, hostStarType, hostStarTypes, scan?.materials],
  );

  const { heroPhotoUrl, galleryUrls, galleryVariantLabels, heroSrc, heroBlur } = useSpeciesCardPhotos(m, morphColorRaw);
  const [photoLightbox, setPhotoLightbox] = useState(false);
  const toast = useToast();
  useEffect(() => {
    if (!lazyDetail.error) return;
    toast.error(lazyDetail.error);
    setExoDetailOpen(false);
    setOtherDetailsOpen(false);
    setOtherMatchModalOpen(false);
  }, [lazyDetail.error, toast]);
  const otherDetailsFocusRef = useRef<HTMLDivElement>(null);

  const otherMatchBlock = matchOtherCardCount(m) > 0 || otherDetailCards.length > 0;
  const compact = compactCandidateView === true;

  useEffect(() => {
    if (!compact) setOtherMatchModalOpen(false);
  }, [compact]);

  const otherMatchDialogRef = useModal<HTMLDivElement>(otherMatchModalOpen && compact, () =>
    setOtherMatchModalOpen(false),
  );

  useEffect(() => {
    if (!otherDetailsOpen) return;
    const id = window.requestAnimationFrame(() => {
      otherDetailsFocusRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [otherDetailsOpen]);


  const { genusShow, epithet } = speciesCaptionParts(e.genus, e.displayName);
  const genusDisplay = genusShow ? titleCaseSpeciesWords(genusShow) : "";
  const epithetDisplay = titleCaseSpeciesWords(epithet);
  const identityNote = useMemo(() => {
    const notesPart = (e.notes ?? "").trim();
    const descPart = (e.description ?? "").trim();
    const minD = e.genusMinSampleDistanceM;
    const distPrefix = minD != null && minD > 0 ? `Distance between scans: ${minD.toLocaleString("en-US")} m` : "";
    const descBlock = distPrefix && descPart ? `${distPrefix} — ${descPart}` : distPrefix || descPart;
    return [notesPart, descBlock].filter(Boolean).join("\n\n");
  }, [e.notes, e.description, e.genusMinSampleDistanceM]);
  const showFootfallBadge = m.learnedFromFootScan === true || m.footScanMatch != null;
  /**
   * A demoted candidate has to say what demoted it. A low-probability row with no reason attached is
   * just noise the reader has to take on trust; with the term named, they can judge it themselves —
   * "codex lists Rocky body, this is High metal content" is a claim about our data, not about the
   * planet.
   */
  const demotedBy = m.unlikelyReasons ?? EMPTY_REASONS;
  const demotedFields = [...new Set(demotedBy.map((r) => labelForReasonField(r.field)))];

  const thumbBtn = (
    <SpeciesThumbButton
      compact={compact}
      heroBlur={heroBlur}
      heroSrc={heroSrc}
      heroPhotoUrl={heroPhotoUrl}
      galleryUrls={galleryUrls}
      photoCreditByUrl={m.photoCreditByUrl}
      setPhotoLightbox={setPhotoLightbox}
    />
  );

  const compactPayout = (
    <SpeciesCompactPayout m={m} footfall={footfall} priceTitle={priceTitle} priceMult={priceMult} priceTag={priceTag} />
  );

  const quadGrid = (
    <SpeciesQuadGrid
      quadCells={quadCells}
      compact={compact}
      otherMatchBlock={otherMatchBlock}
      showFootfallBadge={showFootfallBadge}
      entry={e}
      hostStarType={hostStarType}
      setTempUnit={setTempUnit}
      setExoDetailOpen={setExoDetailOpen}
      setOtherMatchModalOpen={setOtherMatchModalOpen}
    />
  );

  const identityNeon = (
    <SpeciesIdentityNeon
      m={m}
      compact={compact}
      footfall={footfall}
      priceTitle={priceTitle}
      priceMult={priceMult}
      priceTag={priceTag}
      genusDisplay={genusDisplay}
      epithetDisplay={epithetDisplay}
      morphColorRaw={morphColorRaw}
      morphColorDisplay={morphColorDisplay}
      colourCause={colourCause}
      demotedBy={demotedBy}
      demotedFields={demotedFields}
      identityNote={identityNote}
      whyOpen={whyOpen}
      setWhyOpen={setWhyOpen}
      setExoDetailOpen={setExoDetailOpen}
      lazyDetail={lazyDetail}
      genusOdds={genusOdds}
    />
  );

  return (
    <article className={`species-card${compact ? " species-card--compact" : ""}`}>
      <div
        className={`species-card-inner${compact ? " species-card-inner--compact" : " species-card-inner--stacked"}`}
      >
        {compact ? (
          <>
            <div className="species-card-compact-media">
              {thumbBtn}
              {compactPayout}
              {m.photoNote ? (
                <p className="species-photo-note species-photo-note--compact-thumb">{m.photoNote}</p>
              ) : null}
            </div>
            <div className="species-card-compact-detail">
              {identityNeon}
              {quadGrid}
            </div>
          </>
        ) : (
          <div className="species-card-hero">
            {/*
              On the photograph, not under it.

              The credit belongs to the image and has to stay with it, but a full-width row below the
              picture is height the picture loses — the owner's words: a black bar hiding a good part
              of them. Laid over the bottom-right corner in its own translucent plate it costs the
              photograph nothing but the corner it sits in, which is the emptiest part of a plant
              photographed from the front.

              The plate is a sibling of the button, not a child, so clicking the credit or the photo
              count cannot open the lightbox by accident. And it is skipped entirely when it would be
              empty: a house-drawn placeholder carries no credit and a lone photograph has no count,
              so both children can render nothing at once, and an empty translucent box laid on the
              picture would be worse than the bar this replaced.
            */}
            <div className="species-hero-photo">
              {thumbBtn}
              {galleryUrls.length > 1 || !isPlaceholderPhoto(heroPhotoUrl) ? (
                <div className="photo-meta-row photo-meta-row--overlay">
                  {galleryUrls.length > 1 ? (
                    <button
                      type="button"
                      className="photo-count-hint"
                      onClick={() => setPhotoLightbox(true)}
                      title={`${galleryUrls.length} photographs of this species — click to browse`}
                    >
                      {galleryUrls.length} photos
                    </button>
                  ) : null}
                  <PhotoCredit photoUrl={heroPhotoUrl} contributor={m.photoCreditByUrl?.[heroPhotoUrl]} />
                </div>
              ) : null}
            </div>
            {identityNeon}
            {quadGrid}
            {m.photoNote ? (
              <p className="species-photo-note species-photo-note--hero">{m.photoNote}</p>
            ) : null}
          </div>
        )}

        <div className="species-body">
          {m.approximateMatch || m.learnedFromFootScan ? (
            <p className="species-title-line">
              {m.approximateMatch ? (
                <span
                  className="badge-approx"
                  title="Strict temperature/pressure gates did not match; this is a closest-distance suggestion"
                >
                  approximate
                </span>
              ) : null}
              {m.learnedFromFootScan ? (
                <Tooltip text="Suggested from data/foot_scanned.json. Label shows whether confirmations in the catalog used ScanOrganic Analyse and/or Sample (not the same as a completed codex line on this body).">
                  <span className="badge-foot-learned">
                    {footCatalogBadgeText(m.footCatalogConfirmations)}
                  </span>
                </Tooltip>
              ) : null}
            </p>
          ) : null}

          {m.learnedFromFootScan && m.footScanMatch ? <FootScanMatchCard payload={m.footScanMatch} /> : null}

          {otherMatchBlock && !compact ? (
            <SpeciesOtherMatchDrawer
              otherDetailsOpen={otherDetailsOpen}
              setOtherDetailsOpen={setOtherDetailsOpen}
              showFootfallBadge={showFootfallBadge}
              otherDetailsFocusRef={otherDetailsFocusRef}
              otherDetailCards={otherDetailCards}
            />
          ) : null}
        </div>
      </div>

      {/* Clicked, its breakdown still on its way from the server: the click shows, the panel follows. */}
      {exoDetailOpen && !lazyDetail.data && !lazyDetail.error ? <ModalLoading /> : null}
      {exoDetailOpen && lazyDetail.data?.detail ? (
        <Suspense fallback={null}>
          <ExomasteryHabitatMatchModal
            variant="profile"
            detail={lazyDetail.data.detail}
            varietyHints={lazyDetail.data.varietyHints}
            exportBasename={m.exomasteryExportBasename}
            genusDataDir={m.entry.genusDataDir}
            comparisonBodySummary={comparisonBodySummary}
            onClose={() => setExoDetailOpen(false)}
            title={`${e.displayName} · exomastery habitat match`}
          />
        </Suspense>
      ) : null}

      {otherMatchModalOpen && compact && otherMatchBlock
        ? createPortal(
            <div className="modal-backdrop" role="presentation" onClick={() => setOtherMatchModalOpen(false)}>
              <div
                ref={otherMatchDialogRef}
                className="modal-panel other-matching-details-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby={`other-match-${e.id}`}
                onClick={(ev) => ev.stopPropagation()}
              >
                <ModalHead
                  title={`Other matching details — ${e.displayName}`}
                  titleId={`other-match-${e.id}`}
                  titleClassName="other-matching-details-modal-title"
                  onClose={() => setOtherMatchModalOpen(false)}
                  helpTitle="What these details show"
                  help={<OtherMatchHelp />}
                />
                <div className="modal-body other-matching-details-modal-body">
                  <OtherMatchDetailCardsGrid cards={otherDetailCards} />
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {photoLightbox
        ? createPortal(
            <PhotoGallery
              urls={galleryUrls}
              note={m.photoNote}
              creditByUrl={m.photoCreditByUrl}
              variantByUrl={galleryVariantLabels}
              onClose={() => setPhotoLightbox(false)}
            />,
            document.body,
          )
        : null}
    </article>
  );
});
