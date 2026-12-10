/**
 * Where EDEXO looks things up (owner 2026-12-10: "if EDEXO-API is on, users can only send data and have other API
 * services as backup, if enabled"). His answers the same day:
 * - "on" = the service is online: for everyone once it is live, on his PC while his local one runs
 *   (edexoApiUploader.edexoApiAvailable); the Options share switch stays about sending;
 * - Spansh and EDSM become EDEXO-API's backup, behind one Options switch, on by default
 *   ("Use Spansh and EDSM when EDEXO-API can't answer", store.lookupBackupEnabled);
 * - look-ups EDEXO-API cannot do (Spansh route links, EDAstro lists, Colonize's sites, carriers by callsign) keep their
 *   service whatever the switch says: they are the only source, not a backup;
 * - Colonize's station and market searches move later.
 * While EDEXO-API is not online, Spansh and EDSM are asked as before.
 */
import { edexoApiAvailable } from "./edexoApiUploader.js";

let backup = true;

/** The Options switch (store.setLookupBackupEnabled keeps this in step). */
export function setLookupBackupEnabled(on: boolean): void {
  backup = on;
}

export function lookupBackupEnabled(): boolean {
  return backup;
}

/** EDEXO-API is asked first. */
export function edexoApiFirst(): boolean {
  return edexoApiAvailable();
}

/**
 * Spansh / EDSM may be asked for something EDEXO-API can answer too: always while EDEXO-API is not online, as its
 * backup only while the switch allows.
 */
export function otherLookupsAllowed(): boolean {
  return !edexoApiAvailable() || backup;
}

/** The words for a refused backup, where a caller reports why nothing came back. */
export const BACKUP_OFF_NOTE = "EDEXO-API had no answer; Spansh and EDSM are switched off as its backup (Options).";
