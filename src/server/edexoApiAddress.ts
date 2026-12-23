/**
 * Where EDEXO-API is, EDEXO's own galaxy service, and whether it answers right now (edexoApiLocal.ts asks its health).
 */
export const EDEXO_API_URL = (process.env.EDEXO_API_URL ?? "https://api.bahuckel.com").replace(/\/+$/, "");

/**
 * The owner's own EDEXO-API on this PC (owner 2026-12-10: "When I ask, the API should be able to run on this PC so I
 * can test how things are being called before throwing it on the NAS (my PC only, others get the coming soon mark)").
 * Watched in his exe only (owner tools; edexoApiLocal.ts): while a service answers here, EDEXO-API is on and every
 * call goes to it; when it stops, back to "not answering". EDEXO-API's own default address (its main.ts).
 */
export const OWNER_LOCAL_EDEXO_API = "http://127.0.0.1:8790";
let ownerLocalUp = false;
/** edexoApiLocal.ts: the owner's local service answered (true) or stopped answering (false). */
export function setOwnerLocalEdexoApi(up: boolean): void {
  ownerLocalUp = up;
}
export function ownerLocalEdexoApiUp(): boolean {
  return ownerLocalUp;
}

/** Where EDEXO-API is asked and sent to right now: EDEXO_API_URL when set, the owner's local service while it answers. */
export function edexoApiUrl(): string {
  const set = process.env.EDEXO_API_URL?.trim();
  if (set) return set.replace(/\/+$/, "");
  return ownerLocalUp ? OWNER_LOCAL_EDEXO_API : EDEXO_API_URL;
}

/**
 * Online only while the public service answers its health and has a front on (edexoApiLocal.ts asks); else it is "not
 * answering". Setting EDEXO_API_URL (a local service, a test) turns it on, and so does the owner's local service while
 * it answers.
 */
let publicUp = false;
/** Called when EDEXO-API answers again after an outage (the uploader sends what waited, at once). */
const backListeners = new Set<() => void>();
export function onEdexoApiBack(fn: () => void): () => void {
  backListeners.add(fn);
  return () => backListeners.delete(fn);
}
export function setPublicEdexoApiUp(up: boolean): void {
  const back = up && !publicUp;
  publicUp = up;
  if (back) for (const fn of backListeners) fn();
}
export function edexoApiAvailable(): boolean {
  return publicUp || !!process.env.EDEXO_API_URL?.trim() || ownerLocalUp;
}
