/**
 * The order under "BODY" on the app's side. The orders themselves are in shared/bodySort.ts; the server keeps the choice
 * and sends the bodies in it. Which tab opens: shared/bodyPick.ts.
 */
import { parseBodySort, type BodySortMode } from "@shared/bodySort";

/** The order this browser kept before the server did: told to it once, when it has none. */
export function keptBodySort(): BodySortMode | null {
  try {
    return parseBodySort(localStorage.getItem("edexo.bodySort"));
  } catch {
    return null;
  }
}
