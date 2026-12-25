/** What the galaxy map's side panel says of a picked system besides its bodies (`/api/system/about`). */
import type { SystemKind } from "./hud.js";

export interface SystemAboutDTO {
  name: string;
  /** The SystemAddress (id64) as text; null when neither the pick, the journals nor the name's own numbers give it. */
  addr: string | null;
  /** The full jump range as flown (ly); null until enough long jumps are in the journals. */
  jumpLy: number | null;
  /** When the commander last arrived there (ISO); null: never, or not in the journals. */
  visitedAt: string | null;
  visited: boolean;
  /** The commander discovered it; null while that is not known. */
  firstDiscovered: boolean | null;
  kind: SystemKind | null;
  bookmarks: { body: string | null; tags: string[]; note: string }[];
  pois: { name: string; typeLabel: string; summary: string; rating: number | null; url: string | null }[];
  /** Fleet carriers last seen there: how many, and the first few by last sighting. */
  carriers: { count: number; shown: { callsign: string; name: string; lastSeenDays: number | null }[] };
}
