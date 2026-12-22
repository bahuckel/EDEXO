/**
 * The species card's photo button (SpeciesCard.tsx).
 */
import type { BodyComputed } from "@shared/types";
import { photoCreditTitle } from "../photoCredit";

type Match = BodyComputed["matches"][0];

export function SpeciesThumbButton({
  heroBlur,
  heroSrc,
  heroPhotoUrl,
  galleryUrls,
  photoCreditByUrl,
  setPhotoLightbox,
}: {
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
      className="species-thumb-btn species-thumb-btn--hero"
      onClick={() => setPhotoLightbox(true)}
      aria-label="Enlarge species photo"
      data-blur={heroBlur ? "" : undefined}
      style={heroBlur ? { backgroundImage: `url("${heroBlur}")` } : undefined}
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
        className="species-img species-img--hero"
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
