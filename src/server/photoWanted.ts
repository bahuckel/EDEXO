/**
 * Which species still need a photograph: none of their own in the app, or only ED-DSN's, on loan until a contributed
 * one replaces it. Read off the photo folders and photo-credits.json, so a photo that comes in takes its species off
 * the list by itself. The Thargoid ones are left out (the owner's choice).
 */
import type { PhotoWanted } from "../shared/photoPlants.js";
import type { SpeciesEntry } from "../shared/types.js";
import { resolveSpeciesPhoto } from "./speciesPhotos.js";

export function photoWantedFor(entry: SpeciesEntry, root: string): PhotoWanted | null {
  if (/thargoid/i.test(entry.displayName)) return null;
  const p = resolveSpeciesPhoto(entry, root);
  if (p.standIn) return "none";
  return p.photoUrls.some((u) => p.photoCreditByUrl?.[u]) ? null : "ed-dsn";
}
