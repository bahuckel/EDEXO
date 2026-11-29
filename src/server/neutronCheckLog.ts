import { appendFileSync } from "node:fs";
import { resolveNeutronCheckLogPath } from "./paths.js";

/**
 * The predicted neutron stars of a flown route, checked (owner, 2026-11-29: "make them able to flag wrong
 * predictions, on start after some time we will have an API where they can send the wrong data, we will investigate
 * it and predict based on it after that"). Every check is kept, right or wrong, with what it stood on, so the API can
 * take the file as it is. Append-only JSONL beside the user settings, like the star-miss log; nothing in it changes
 * what the app shows.
 */
export interface NeutronCheckRecord {
  /** ISO timestamp. */
  at: string;
  system: string;
  /** System address (id64), when the route had it. */
  address: number | null;
  /** How likely the plan held it to be a neutron star, 0-1. */
  chance: number;
  /** Whether it is one, as far as known: the game's star class says, or he flagged it as not one. */
  neutron: boolean;
  /** The game's star class (FSDTarget / StartJump), or null for his flag. */
  starClass: string | null;
  /** Where it came from: a journal event, or his "Real neutron: ✓ ✗" in the drawer. */
  source: "FSDTarget" | "StartJump" | "flag";
}

/** Appends one check. Never throws: the log is evidence, the route goes on when the disk says no. */
export function logNeutronCheck(rec: Omit<NeutronCheckRecord, "at">, now: () => Date = () => new Date()): boolean {
  try {
    appendFileSync(resolveNeutronCheckLogPath(), `${JSON.stringify({ at: now().toISOString(), ...rec })}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}
