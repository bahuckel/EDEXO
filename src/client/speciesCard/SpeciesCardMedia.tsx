/**
 * The species card's photo button and the compact card's payout block (SpeciesCard.tsx). Moved out of the card
 * unchanged (1.4.4 §4).
 */
import type { BodyComputed } from "@shared/types";
import type { FootfallCertainty } from "@shared/footfallValue";
import { fmtCrShort } from "@shared/format";
import { photoCreditTitle } from "../photoCredit";
import { Done } from "../ui/glyphs";

type Match = BodyComputed["matches"][0];

export function SpeciesThumbButton({
  compact,
  heroBlur,
  heroSrc,
  heroPhotoUrl,
  galleryUrls,
  photoCreditByUrl,
  setPhotoLightbox,
}: {
  compact: boolean;
  heroBlur: string | null;
  heroSrc: string;
  heroPhotoUrl: string;
  galleryUrls: string[];
  photoCreditByUrl: Match["photoCreditByUrl"];
  setPhotoLightbox: (open: boolean) => void;
}) {
  return (
    <button
      type="button"
      className={
        compact ? "species-thumb-btn species-thumb-btn--compact" : "species-thumb-btn species-thumb-btn--hero"
      }
      onClick={() => setPhotoLightbox(true)}
      aria-label="Enlarge species photo"
      data-blur={heroBlur ? "" : undefined}
      style={heroBlur ? { backgroundImage: `url("${heroBlur}")` } : undefined}
      // The compact card has no room for a caption, so the credit rides on the hover here and is
      // shown in full once the photo is opened.
      title={[
        galleryUrls.length > 1 ? `${galleryUrls.length} photos — click to browse` : null,
        photoCreditTitle(heroPhotoUrl, photoCreditByUrl?.[heroPhotoUrl]),
      ]
        .filter(Boolean)
        .join(" — ")}
    >
      {/* Keyed by the photo: a failed one hid itself and its fallback stayed shown for the next (1.2.19 review). */}
      <img
        key={heroSrc}
        src={heroSrc}
        alt=""
        className={compact ? "species-img species-img--compact" : "species-img species-img--hero"}
        decoding="async"
        // In when loaded (ui-system.css fades it); a cached photo is complete before React attaches onLoad.
        ref={(el) => {
          if (el?.complete && el.naturalWidth > 0) el.dataset.in = "1";
        }}
        onLoad={(ev) => {
          (ev.target as HTMLImageElement).dataset.in = "1";
        }}
        onError={(ev) => {
          const el = ev.target as HTMLImageElement;
          el.style.display = "none";
          const ph = el.nextElementSibling;
          if (ph && ph.classList.contains("species-img-ph-fallback"))
            (ph as HTMLElement).style.display = "flex";
        }}
      />
      <div key={`ph-${heroSrc}`} className="species-img-ph species-img-ph-fallback" style={{ display: "none" }}>
        Image failed to load
      </div>
    </button>
  );
}

/**
 * Payout, given its own block under the compact thumbnail.
 *
 * Fixing the thumbnail to the source 16:9 ratio left ~186 px of empty column beside every card.
 * The single number that answers "is this worth landing for?" was a run of inline text at the
 * end of the identity line; here it is the second thing on the card.
 */
export function SpeciesCompactPayout({
  m,
  footfall,
  priceTitle,
  priceMult,
  priceTag,
}: {
  m: Match;
  footfall: FootfallCertainty;
  priceTitle: string;
  priceMult: 1 | 5;
  priceTag: string;
}) {
  return (
    <div className={`species-compact-payout species-compact-payout--${footfall}`}>
      <span className="species-compact-payout-label">Value here</span>
      <span className="species-compact-payout-amount" title={priceTitle}>
        {m.priceCredits != null ? `${fmtCrShort(m.priceCredits * priceMult)} CR` : "—"}
        {m.priceCredits != null ? (
          <span className={`price-tag price-tag--${footfall}`}>{priceTag}</span>
        ) : null}
      </span>
      {m.priceCredits != null && footfall === "unknown" ? (
        <span className="species-compact-payout-alt">
          if first footfall: {fmtCrShort(m.priceCredits * 5)} CR
        </span>
      ) : null}
      {m.organicAnalysisComplete ? (
        <span
          className="species-compact-payout-done"
          title="Journal shows a completed exobiology line for this species on this body."
        >
          <Done /> Analysed
        </span>
      ) : null}
      {/* Named by the composition scanner, never sampled on foot — so the value here is unclaimed. */}
      {/* Who logged it here (owner, 2026-09-25): you, from your journal, or other commanders via Spansh. */}
      {m.loggedBy === "others" ? (
        <span
          className="species-compact-payout-done species-compact-payout-done--others"
          title="Logged on this body by other commanders (Spansh). Not from your journal."
        >
          [OTHER CMDR]
        </span>
      ) : m.loggedBy === "you" ? (
        <span
          className="species-compact-payout-done species-compact-payout-done--you"
          title="Logged on this body in your own journal: a foot scan or the composition scanner."
        >
          Logged by you
        </span>
      ) : null}
      {m.confirmedByCompositionScan ? (
        <span
          className="species-compact-payout-done species-compact-payout-done--compscan"
          title="Confirmed here by the composition scanner. It grows on this body; you have not sampled it."
        >
          [Comp Scan]
        </span>
      ) : null}
    </div>
  );
}
