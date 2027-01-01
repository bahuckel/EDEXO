/** A boxel drawn on the galaxy map (`/api/boxel/preview`): its known and its predicted systems. */

export interface BoxelPreviewSystemDTO {
  /** The system number: its name is `prefix` and this. */
  n: number;
  x: number;
  y: number;
  z: number;
  /** In the journals; recorded by somebody; or only its number is known, with the place its address's dice give. */
  state: "visited" | "known" | "predicted";
  /** The place is worked out from the address, not recorded. */
  placed?: true;
  /** The main star as recorded, or as its address predicts it (`starPredicted`). */
  star?: string;
  starPredicted?: true;
}

export interface BoxelPreviewDTO {
  /** "Eol Prou AB-C d1-" */
  prefix: string;
  /** "Eol Prou AB-C d1" */
  name: string;
  massCode: string;
  cubeLy: number;
  /** The cube's low corner; null where the name's sector has no place of its own (then only recorded systems show). */
  origin: [number, number, number] | null;
  /** The highest system number known to exist. */
  end: number;
  systems: BoxelPreviewSystemDTO[];
  visited: number;
  known: number;
  predicted: number;
  /** Numbers up to `end` with no place, recorded or worked out: not on the map. */
  unplaced: number;
  /** Numbers up to `end` that belong to catalogue stars: no system is called by them, so they are not listed. */
  catalogue?: number;
  /** How often a worked-out place is exact, as measured; null when none is worked out. */
  exact: number | null;
  /** Where the boxel's look-up stands (EDEXO-API, else Spansh): more systems may come with it. */
  lookup: { state: "done" | "queued" | "running" | "none"; source?: "edexo-api" | "edsm" };
}
