/**
 * Two events hold over half the bytes of a long history and say next to nothing to a reading of all of it: the ship
 * locker, written out in full time and again, of which only the last one counts, and a construction depot's state, which
 * the store does not use (Colonize reads its lines itself). They come in short, as the event alone, unparsed.
 */
import type { JournalLine } from "../shared/types.js";

/** `{ "timestamp":"2026-12-18T15:32:39Z", "event":"...`: where the game puts them. A line laid out otherwise is read whole. */
const TIME_AT = 15;
const EVENT_AT = 38;
const LOCKER = '"event":"ShipLocker", "Items":[';
const DEPOT = '"event":"ColonisationConstructionDepot",';

/** The last full locker among these lines: the one to read whole; -1 without one. */
export function lastFullLocker(lines: readonly string[]): number {
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i]!.startsWith(LOCKER, EVENT_AT)) return i;
  return -1;
}

/** The line in short, or null for one to read whole. */
export function shortJournalLine(line: string): JournalLine | null {
  const event = line.startsWith(LOCKER, EVENT_AT) ? "ShipLocker" : line.startsWith(DEPOT, EVENT_AT) ? "ColonisationConstructionDepot" : null;
  return event && { timestamp: line.slice(TIME_AT, TIME_AT + 20), event };
}
