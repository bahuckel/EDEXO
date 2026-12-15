/**
 * The "basic" bodies front's background fill, seen from the screen (Fable review 2026-12-13 P2): while Spansh's deep
 * fields for an EDEXO-API record are on their way, the species chances shown can still change; the System card says
 * "filling in" until they land, unless the record already carries every field a species rule reads.
 */
import type { RemoteSystemRecord } from "../shared/dto/remote.js";

/** Systems whose Spansh deep fill is being asked right now (remoteSystemView.ts fillDeepFields). */
export const remoteDeepPending = new Set<number>();
/**
 * Systems whose deep fill failed, and when (Fable review 2026-12-15, §2 small): the card says the fields are still
 * missing, and the fill is asked again after DEEP_RETRY_MS (it was never asked again that run).
 */
export const remoteDeepFailed = new Map<number, number>();
export const DEEP_RETRY_MS = 10 * 60_000;

const present = (v: unknown) => v != null && !(Array.isArray(v) && !v.length) && !(typeof v === "object" && !Array.isArray(v) && !Object.keys(v as object).length);

/**
 * Whether a record already carries what the species chances read: every star its subclass and luminosity; every
 * landable body with an atmosphere or biology signals its orbit, its gases (with an atmosphere) and its materials.
 * Those are the fields the narrow fill keeps (EDEXO-API tools/narrow_extras.ts).
 */
export function predictionFieldsComplete(rec: Pick<RemoteSystemRecord, "records" | "bio">): boolean {
  const bio = new Set(rec.bio.filter((b) => (b.biologicalSignals ?? 0) > 0).map((b) => b.bodyId));
  for (const r of rec.records as unknown as Array<Record<string, unknown>>) {
    if (r.starType) {
      if (r.subclass == null || !r.luminosity) return false;
      continue;
    }
    if (!r.planetClass || r.landable !== true) continue;
    const atm = typeof r.atmosphereType === "string" ? r.atmosphereType : typeof r.atmosphere === "string" ? r.atmosphere : "";
    const hasAtm = !!atm && !/no atmosphere|^none$/i.test(atm);
    if (!hasAtm && !bio.has(Number(r.bodyId))) continue;
    if (r.semiMajorAxis == null || !present(r.materials)) return false;
    if (hasAtm && !present(r.atmosphereComposition)) return false;
  }
  return true;
}

/** The System card's "filling in": an EDEXO-API record whose deep fill is on its way and still lacks a species field. */
export function remoteFillingIn(rec: RemoteSystemRecord): boolean {
  return rec.source === "edexo-api" && !rec.deepFromSpansh && remoteDeepPending.has(rec.systemAddress) && !predictionFieldsComplete(rec);
}

/** The System card's "not filled in": the deep fill failed and a species field is still missing. */
export function remoteFillFailed(rec: RemoteSystemRecord): boolean {
  return (
    rec.source === "edexo-api" &&
    !rec.deepFromSpansh &&
    !remoteDeepPending.has(rec.systemAddress) &&
    remoteDeepFailed.has(rec.systemAddress) &&
    !predictionFieldsComplete(rec)
  );
}
