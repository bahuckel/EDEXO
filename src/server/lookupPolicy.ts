/**
 * Where EDEXO looks things up (owner 2026-12-10: "if EDEXO-API is on, users can only send data and have other API
 * services as backup, if enabled"). His answers the same day:
 * - "on" = the service is online: for everyone once it is live, on his PC while his local one runs
 *   (edexoApiUploader.edexoApiAvailable); the Options share switch stays about sending;
 * - look-ups EDEXO-API cannot do (Spansh route links, EDAstro lists, Colonize's sites, carriers by callsign) keep their
 *   service whatever Options says: they are the only source, not a backup;
 * - Colonize's station and market searches move later.
 * While EDEXO-API is not online, Spansh and EDSM are asked as before.
 *
 * Fable review 2026-12-11 §1.5 (owner: "proceed with the plan"): one rule per front (edexoApiFronts.ts: whole, basic,
 * thin, off, as the service says), and Options' one choice of three in place of the backup switch:
 * - "api-then-others" (default): EDEXO-API first; Spansh / EDSM when it can't be asked, merged in on thin fronts, and
 *   the deep body fields from Spansh on the "basic" bodies front;
 * - "api-only": EDEXO-API only (the old switch off);
 * - "others-only": Spansh and EDSM only, as before EDEXO-API (a user who does not want it, or a service gone stale).
 */
import { edexoApiAvailable } from "./edexoApiUploader.js";
import { frontState, type ApiFront } from "./edexoApiFronts.js";

export type LookupMode = "api-then-others" | "api-only" | "others-only";
export const LOOKUP_MODES: readonly LookupMode[] = ["api-then-others", "api-only", "others-only"];

let mode: LookupMode = "api-then-others";

/** Options' choice (store.setLookupMode keeps this in step). */
export function setLookupMode(m: LookupMode): void {
  mode = m;
}

export function lookupMode(): LookupMode {
  return mode;
}

/** The old switch (settings files before the choice of three): on = EDEXO-API then Spansh / EDSM, off = EDEXO-API only. */
export function setLookupBackupEnabled(on: boolean): void {
  mode = on ? "api-then-others" : "api-only";
}

export function lookupBackupEnabled(): boolean {
  return mode !== "api-only";
}

/** EDEXO-API is asked first for this front: online, not switched off in Options, and the service has the front on. */
export function edexoApiFirst(front: ApiFront = "systems"): boolean {
  return edexoApiAvailable() && mode !== "others-only" && frontState(front) !== "off";
}

/**
 * Spansh / EDSM may be asked for something EDEXO-API can answer too: always while EDEXO-API is not asked for this
 * front, as its backup (or beside it, on a thin front) only while Options allows.
 */
export function otherLookupsAllowed(front: ApiFront = "systems"): boolean {
  return !edexoApiFirst(front) || mode === "api-then-others";
}

/** A thin front (review §1.5): both are asked and the answers merged, while Options allows Spansh / EDSM. */
export function askBothFor(front: ApiFront): boolean {
  return edexoApiFirst(front) && mode === "api-then-others" && frontState(front) === "thin";
}

/** The "basic" bodies front: EDEXO-API's records get the fields it does not keep from Spansh (see remoteSystemView). */
export function deepFieldsFromSpansh(): boolean {
  return edexoApiFirst("bodies") && mode === "api-then-others" && frontState("bodies") === "basic";
}

/** The words for a refused backup, where a caller reports why nothing came back. */
export const BACKUP_OFF_NOTE = "EDEXO-API had no answer; Spansh and EDSM are switched off as its backup (Options).";
