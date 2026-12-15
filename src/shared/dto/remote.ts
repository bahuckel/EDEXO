import type { ExplorationScanRecord } from "./scan.js";

/**
 * A system nobody on this machine has flown to, fetched from Spansh when the commander looks it up
 * (owner, 2026-09-25). Held apart from the journal-derived state — never merged into it, never
 * counted as a discovery or as unsold data — and cached for 30 days in its own file.
 */
export interface RemoteBioBody {
  bodyId: number;
  bodyName: string;
  /** Spansh `signals.signals["$SAA_SignalType_Biological;"]`, null when it lists none. */
  biologicalSignals: number | null;
  /** Genus tokens (`$Codex_Ent_*`) somebody's surface scan reported to EDDN. */
  genuses: string[];
  /** Every signal type Spansh lists for the body (geological, …) — the fumarole gate reads these. */
  signalTypes: string[];
  /** Species other commanders logged here (Spansh `landmarks`, biology only): genus and species names. */
  loggedSpecies: { genus: string; species: string }[];
}

export interface RemoteSystemRecord {
  systemAddress: number;
  starSystem: string;
  coords: { x: number; y: number; z: number } | null;
  /** When this app fetched it (ISO). The cache keeps it 30 days. */
  fetchedAt: string;
  /** Spansh's own `updated_at` for the system, when it gave one. */
  sourceUpdatedAt: string | null;
  records: ExplorationScanRecord[];
  bio: RemoteBioBody[];
  /**
   * Bodies Spansh holds any signal counts for (biological or not). Zero means nobody uploaded an FSS
   * of the system, so "no biology" is unknown rather than known. Absent on records cached before it.
   */
  signalBodyCount?: number;
  /** The system's bodies as its honk counted them (Spansh `bodyCount`); null or absent when nobody reported it. */
  bodyCount?: number | null;
  /** Who answered: EDEXO-API (owner 2026-12-10, lookupPolicy.ts); absent = Spansh (and every record cached before). */
  source?: "edexo-api";
  /** EDEXO-API's record with the fields it does not keep filled from Spansh (review 2026-12-11 §1.5, "basic" bodies). */
  deepFromSpansh?: boolean;
  /** EDEXO-API's ETag for the answer it was built from: a kept copy asks "anything new?" with it (P4). */
  etag?: string;
}

/** What the main screen shows about a looked-up system that is not in the journals. */
export interface RemoteViewDTO {
  systemAddress: number;
  starSystem: string;
  state: "loading" | "ready" | "error";
  error?: string;
  fetchedAt?: string;
  sourceUpdatedAt?: string | null;
  bodyCount?: number;
  bioBodyCount?: number;
  /** See {@link RemoteSystemRecord.signalBodyCount}. */
  signalBodyCount?: number;
  /** Who answered (ready only): "Spansh" or "EDEXO-API" on the labels (owner 2026-12-10: "Lookups should show EDEXO-API"). */
  source?: "spansh" | "edexo-api";
  /**
   * EDEXO-API's record is being filled from Spansh and lacks a field the species chances read: they may still change
   * (Fable review 2026-12-13 P2). Absent once it lands, or when nothing is missing.
   */
  filling?: boolean;
  /** That fill failed and a field the species chances read is still missing (tried again after 10 minutes). */
  fillFailed?: boolean;
}
