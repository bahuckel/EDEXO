/**
 * Where EDEXO looks things up: EDEXO-API first, Spansh and EDSM behind it, as Options > Online data ticks them.
 * - EDEXO-API is asked while it is online (edexoApiAddress.edexoApiAvailable); while it is not, Spansh is asked instead.
 * - What only Spansh can answer (route links, who sells a ship or a module, Colonize's sites, carriers by callsign)
 *   keeps being asked of it whatever Options says: it is the only source, not a backup.
 * - How whole EDEXO-API's data is, front by front, is the service's own word (edexoApiFronts.ts: whole, basic, thin, off).
 * - EDSM has a switch of its own (edsmAllowed): with it off EDEXO asks EDSM nothing by itself, backup or not.
 *
 * The two ticks of EDEXO-API and Spansh are kept as one choice of three:
 * - "api-then-others" (default): EDEXO-API first; Spansh when it can't be asked, merged in on thin fronts, and
 *   the deep body fields from Spansh on the "basic" bodies front;
 * - "api-only": Spansh is no backup;
 * - "others-only": as before EDEXO-API (a user who does not want it, or a service gone stale).
 */
import { edexoApiAvailable } from "./edexoApiAddress.js";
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

/** EDEXO-API is asked first for this front: online, not switched off in Options, and the service has the front on. */
export function edexoApiFirst(front: ApiFront = "systems"): boolean {
  return edexoApiAvailable() && mode !== "others-only" && frontState(front) !== "off";
}

/**
 * Spansh may be asked for something EDEXO-API can answer too: always while EDEXO-API is not asked for this
 * front, as its backup (or beside it, on a thin front) only while Options allows.
 */
export function otherLookupsAllowed(front: ApiFront = "systems"): boolean {
  return !edexoApiFirst(front) || mode === "api-then-others";
}

let edsm = true;

/** Options' Receive box of EDSM (store.setEdsmLookupsEnabled keeps this in step). */
export function setEdsmLookups(on: boolean): void {
  edsm = on;
}

/** EDSM may be asked, as a backup or where only it can answer. A wing's cargo, asked for by name, is not held by it. */
export function edsmAllowed(): boolean {
  return edsm;
}

export const EDSM_OFF = "EDSM is switched off (Options › Online data).";

/** A thin front: both are asked and the answers merged, while Options allows Spansh. */
export function askBothFor(front: ApiFront): boolean {
  return edexoApiFirst(front) && mode === "api-then-others" && frontState(front) === "thin";
}

/** The "basic" bodies front: EDEXO-API's records get the fields it does not keep from Spansh (see remoteSystemView). */
export function deepFieldsFromSpansh(): boolean {
  return edexoApiFirst("bodies") && mode === "api-then-others" && frontState("bodies") === "basic";
}
