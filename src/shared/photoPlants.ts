/**
 * Plants whose photograph is still missing (the owner's own build only, server/ownerTools.ts): the mark on a candidate
 * and the list of the nearest place to photograph each.
 */

/** What the app shows for the plant today: a picture of another one (or none), or ED-DSN's, on loan until replaced. */
export type PhotoWanted = "none" | "ed-dsn";

export const PHOTO_WANTED_TITLE: Record<PhotoWanted, string> = {
  none: "No photo of this plant yet: the picture shown is another one of its genus, or a placeholder. Take one!",
  "ed-dsn": "Only ED-DSN's photo so far, which is on loan: one of yours takes its place.",
};

/** Where the plant was logged on the body, in degrees. */
export interface PlantSpot {
  lat: number;
  lon: number;
}

export interface PhotoPlace {
  system: string;
  /** The SystemAddress, as text (past 2^53 in places). */
  addr: string | null;
  /** The body's full name; null when only the system is known. */
  body: string | null;
  x: number;
  y: number;
  z: number;
  /** From the point that was asked about. */
  distanceLy: number;
  distanceLs: number | null;
  gravityG: number | null;
  tempK: number | null;
  atmosphere: string | null;
  /** Where somebody logged it there; empty when nobody noted the place. */
  spots: PlantSpot[];
  /** Other plants still without a photo, on this body or elsewhere in the system. */
  also: { name: string; body: string | null }[];
}

export interface PhotoPlant {
  id: string;
  name: string;
  have: PhotoWanted;
  /** He has photographed it; the photo is not in the app yet. */
  taken?: true;
  /** The nearest place with a noted spot first, then the others by distance. */
  places: PhotoPlace[];
  /** The search for this one failed. */
  error?: string;
}

export interface PhotoPlantsAnswer {
  ok: true;
  from: { x: number; y: number; z: number };
  /** Nearest first; the ones nobody has a place for last. */
  plants: PhotoPlant[];
}
