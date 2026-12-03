/**
 * Which photographs a species card shows (SpeciesCard.tsx): the variant this body will grow, the hero image and
 * its blur, the gallery order and the gallery's labels. Moved out of the card unchanged (1.4.4 §4); its three
 * memos run where the card's did.
 */
import { useMemo } from "react";
import type { BodyComputed } from "@shared/types";
import { speciesPhotoVariant } from "../speciesPhotoVariant";
import { variantPhotoUrlFor } from "../speciesMatchHelpers";

type Match = BodyComputed["matches"][0];

export function useSpeciesCardPhotos(m: Match, morphColorRaw: Parameters<typeof variantPhotoUrlFor>[1]) {
  /**
   * The photograph of the variant this body will actually grow, when somebody has taken it.
   *
   * The rule itself lives in `speciesMatchHelpers` so the rows view can apply the same one — it was
   * inline here, which is how a row came to print "Cactoida Peperatis - Amethyst" beside a
   * photograph of the Teal one.
   */
  const variantPhotoUrl = useMemo(() => variantPhotoUrlFor(m, morphColorRaw), [m, morphColorRaw]);
  const heroPhotoUrl = variantPhotoUrl ?? m.photoUrl;
  /**
   * Every photo of this species, the one you are going to see first.
   *
   * `photoUrls` is optional on the wire so a payload written before galleries existed still parses;
   * a single-photo species is then `[photoUrl]`, which every consumer here can treat identically.
   */
  const galleryUrls = useMemo(() => {
    const all = m.photoUrls?.length ? m.photoUrls : [m.photoUrl];
    if (!variantPhotoUrl) return all;
    // The variant leads, and the rest keep their order behind it.
    return [variantPhotoUrl, ...all.filter((u) => u !== variantPhotoUrl)];
  }, [m.photoUrls, m.photoUrl, variantPhotoUrl]);
  /**
   * What each photograph is of, for the label over the open image.
   *
   * Built from `photoVariants`, which is the only thing that knows a file's colour — the URL is a
   * filename and reading a colour out of it here would duplicate a rule that already lives on the
   * server. A photograph with no variant row gets no label rather than a guessed one.
   */
  const galleryVariantLabels = useMemo(() => {
    const out: Record<string, string> = {};
    for (const v of m.photoVariants ?? []) {
      if (v.url && v.colour) out[v.url] = `${m.entry.displayName} — ${v.colour}`;
    }
    return out;
  }, [m.photoVariants, m.entry.displayName]);
  /**
   * Card artwork comes from the generated 1024 px WebP (~51 KB) rather than the original (~600 KB
   * average, up to 2.8 MB); the lightbox still opens the full-size file.
   */
  const heroSrc = speciesPhotoVariant(heroPhotoUrl, "card");
  // Its 16 px blur under it while it loads (UI ideas 2026-11-16 §4.5); the house placeholder has none.
  const heroBlur = heroPhotoUrl.startsWith("/species-photos/") ? speciesPhotoVariant(heroPhotoUrl, "blur") : null;
  return { heroPhotoUrl, galleryUrls, galleryVariantLabels, heroSrc, heroBlur };
}
