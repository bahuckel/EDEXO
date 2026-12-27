/**
 * On-disk encoding for the journal merge cache.
 *
 * The in-memory payload is written verbatim by `JSON.stringify`, which produced a 20.8 MB file for
 * a 244-log history. 88% of that was the `bodies` array, and most of *that* was repetition rather
 * than data:
 *
 *   - every body repeated its own map key inside the record;
 *   - every `scan` repeated `BodyName` / `BodyID` / `StarSystem` / `SystemAddress`, all of which the
 *     parent body record already carries;
 *   - `materials` and `atmosphereComposition` were arrays of `{ "Name": …, "Percent": … }`, so the
 *     two key names were written ~175,000 times (1.95 MB of pure key text);
 *   - fields at their default (`null`, `[]`, `false`) were written for every body even though the
 *     loader would reconstruct exactly those defaults.
 *
 * This module encodes those away and restores them on load. **Every rule is omit-if-redundant**:
 * a value is dropped only when the decoder can prove what it was — for example `BodyName` is kept
 * whenever it differs from the parent body's name, which it does for 172 of 14,518 scans here.
 * Numbers are never rounded and no field is dropped for being "unimportant", so a decoded payload
 * is deep-equal to the one that was encoded.
 *
 * Result on the reference history: **20.8 MB → 15.1 MB (27% smaller)**, same data. The file is
 * then written through the v8+gzip container in journalMergeCache.ts, landing at ~3 MB.
 */
import { deserialize } from "node:v8";
import type { BodyExoState, PlanetScan } from "../shared/types.js";
import type { JournalMergeCachePayload } from "./gameState.js";
import { splitSoldLists } from "./soldScanLists.js";

/**
 * Bumped when the encoding changes; a mismatch makes the loader rebuild from the journals.
 *
 * 3 adds `soldExplorationScans`. The bump is the point: a cache written by an older build dropped
 * those rows on the way in, and only a rebuild from the logs can bring the physics back.
 *
 * 4 adds `codexLoggedSpecies`, for the same reason — `CodexEntry` lines were read and discarded by
 * every build before this one, so the set can only be filled by replaying the journals. A stale cache
 * would leave the codex badge silent rather than wrong, but silent is indistinguishable from "you
 * have logged everything", which is a lie by omission on a screen built for codex hunters.
 *
 * 5 adds the landing and sampling leg times the triage screen measures per commander (B5). Same
 * shape of reason: the legs are timed from journal events nothing used to read, so only a replay can
 * fill them, and without them the screen quotes a stranger's medians.
 *
 * 6 writes the sold archive as one serialized blob with its count and systems (`soldScansBlob`), read after the first
 * push. Encoding 5 files still read (their rows load as before); older builds see 6 as a
 * miss and rebuild from the journals, which is right: they would read an empty archive from it.
 *
 * 7 writes the sold archive as the store holds it, packed by system (packedSoldScans.ts), and the bodies leave out the
 * lists those packs hold (soldScanLists.ts): a start copies the packs and reads nothing. Encodings 5 and 6 still read,
 * as rows, and the first start with one saves it anew.
 *
 * 8 writes the bodies packed by system too (packedBodies.ts), each row as {@link encodeBody} makes it. The older ones
 * still read, as rows.
 */
export const JOURNAL_MERGE_CACHE_ENCODING = 8;
/** Encodings the decoder still reads. */
const READABLE_ENCODINGS = new Set<number>([5, 6, 7, JOURNAL_MERGE_CACHE_ENCODING]);
/** Whether a cache written with encoding `n` still reads (the meta's check: no replay just for the upgrade). */
export function isReadableCacheEncoding(n: unknown): boolean {
  return typeof n === "number" && READABLE_ENCODINGS.has(n);
}

/** `2023-10-04T01:51:41Z` — the only shape the store writes; anything else is left as a string. */
const ISO_SECONDS_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

type CompositionPairs = { Name?: string; Percent?: number }[];

export type EncodedJournalMergeCacheFile = {
  enc: typeof JOURNAL_MERGE_CACHE_ENCODING;
  payload: JournalMergeCachePayload;
};

function encodeIso(iso: string): string | number {
  if (!ISO_SECONDS_UTC.test(iso)) return iso;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : iso;
}

function decodeIso(v: string | number): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return String(v);
  return `${new Date(v * 1000).toISOString().slice(0, 19)}Z`;
}

/**
 * `[{Name, Percent}]` → `{name: percent}`. Returns the input untouched when an element carries
 * anything beyond those two keys, or when a name repeats — the decoder tells the two apart by type.
 */
function encodeCompositionPairs(arr: CompositionPairs): CompositionPairs | Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const m of arr) {
    if (!m || typeof m !== "object") return arr;
    const keys = Object.keys(m);
    if (keys.some((k) => k !== "Name" && k !== "Percent")) return arr;
    const name = m.Name;
    if (typeof name !== "string" || name === "" || name in out) return arr;
    out[name] = typeof m.Percent === "number" ? m.Percent : null;
  }
  return out;
}

function decodeCompositionPairs(v: unknown): CompositionPairs | undefined {
  if (Array.isArray(v)) return v as CompositionPairs;
  if (!v || typeof v !== "object") return undefined;
  const out: CompositionPairs = [];
  for (const [Name, Percent] of Object.entries(v as Record<string, number | null>)) {
    out.push(Percent === null ? { Name } : { Name, Percent });
  }
  return out;
}

function encodeScan(scan: PlanetScan, body: BodyExoState): Record<string, unknown> {
  // A sold body's lists stay in its packed record: only which ones they are is written (soldScanLists.ts).
  const { own: out, soldLists } = splitSoldLists(scan);
  if (soldLists) out.soldLists = soldLists;
  // Only drop an identity field when it matches the parent record the decoder will read it from.
  if (out.BodyName === body.bodyName) delete out.BodyName;
  if (out.BodyID === body.bodyId) delete out.BodyID;
  if (out.StarSystem === body.starSystem) delete out.StarSystem;
  if (out.SystemAddress === body.systemAddress) delete out.SystemAddress;
  for (const field of ["materials", "atmosphereComposition"] as const) {
    const arr = out[field];
    if (Array.isArray(arr)) out[field] = encodeCompositionPairs(arr as CompositionPairs);
  }
  return out;
}

/** Mutates in place: the object graph comes straight from `v8.deserialize` and is not shared. */
function decodeScan(raw: Record<string, unknown>, body: Record<string, unknown>): PlanetScan {
  if (!("BodyName" in raw)) raw.BodyName = body.bodyName;
  if (!("BodyID" in raw)) raw.BodyID = body.bodyId;
  if (!("StarSystem" in raw)) raw.StarSystem = body.starSystem;
  if (!("SystemAddress" in raw)) raw.SystemAddress = body.systemAddress;
  for (const field of ["materials", "atmosphereComposition"] as const) {
    if (field in raw && !Array.isArray(raw[field])) {
      const decoded = decodeCompositionPairs(raw[field]);
      if (decoded) raw[field] = decoded;
    }
  }
  return raw as unknown as PlanetScan;
}

/** Fields whose default the decoder restores, so they need not be written at all. */
const BODY_DEFAULTS = {
  biologicalSignals: null,
  genusHints: null,
  signalHints: null,
  scan: null,
  dssComplete: false,
  organicGenusLocks: [] as unknown[],
  confirmedVariants: [] as unknown[],
} as const;

const BODY_DEFAULT_FIELDS = Object.keys(BODY_DEFAULTS) as (keyof typeof BODY_DEFAULTS)[];

function isDefaultValue(field: keyof typeof BODY_DEFAULTS, value: unknown): boolean {
  const def = BODY_DEFAULTS[field];
  if (Array.isArray(def)) return Array.isArray(value) && value.length === 0;
  return value === def;
}

/** A body as the cache and the packs hold it (packedBodies.ts). The body itself is not changed. */
export function encodeBody(key: string, body: BodyExoState): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(body as unknown as Record<string, unknown>) };
  if (out.key === key) delete out.key;
  const scan = out.scan;
  if (scan && typeof scan === "object") out.scan = encodeScan(scan as PlanetScan, body);
  for (const field of BODY_DEFAULT_FIELDS) {
    if (field in out && isDefaultValue(field, out[field])) delete out[field];
  }
  if (typeof out.updatedAt === "string") out.updatedAt = encodeIso(out.updatedAt);
  return out;
}

/** Mutates in place; see {@link decodeScan}. Avoids ~30k object copies on a 15 MB cache. */
export function decodeBody(key: string, raw: Record<string, unknown>): BodyExoState {
  if (!("key" in raw)) raw.key = key;
  for (const field of BODY_DEFAULT_FIELDS) {
    if (!(field in raw)) {
      const def = BODY_DEFAULTS[field];
      raw[field] = Array.isArray(def) ? [] : def;
    }
  }
  if (raw.scan && typeof raw.scan === "object")
    raw.scan = decodeScan(raw.scan as Record<string, unknown>, raw);
  if (typeof raw.updatedAt === "number") raw.updatedAt = decodeIso(raw.updatedAt);
  return raw as unknown as BodyExoState;
}

export function encodeJournalMergeCache(payload: JournalMergeCachePayload): EncodedJournalMergeCacheFile {
  return {
    enc: JOURNAL_MERGE_CACHE_ENCODING,
    payload: {
      ...payload,
      bodies: payload.bodies.map(([key, body]) => [key, encodeBody(key, body) as unknown as BodyExoState]),
    },
  };
}

/** Returns null when the file is not this encoding, so the caller rebuilds from the journals. */
export function decodeJournalMergeCache(doc: unknown): JournalMergeCachePayload | null {
  if (!doc || typeof doc !== "object") return null;
  const file = doc as Partial<EncodedJournalMergeCacheFile>;
  if (!isReadableCacheEncoding(file.enc) || !file.payload) return null;
  // Encoding 6: the sold archive's rows as one serialized blob.
  const { soldScansBlob, ...payload } = file.payload as JournalMergeCachePayload & { soldScansBlob?: { blob: Uint8Array } };
  if (!Array.isArray(payload.bodies)) return null;
  if (soldScansBlob) payload.soldExplorationScans = deserialize(soldScansBlob.blob) as NonNullable<JournalMergeCachePayload["soldExplorationScans"]>;
  for (const entry of payload.bodies) {
    entry[1] = decodeBody(entry[0], entry[1] as unknown as Record<string, unknown>);
  }
  internStrings(payload);
  return payload;
}

/** A guard, not a limit: the payload is JSON-shaped (no cycles); this only stops a walk that could never end. */
const INTERN_MAX_NODES = 50_000_000;

/**
 * One copy of each repeated string in the decoded payload, replaced in place (audit 2026-10-22).
 *
 * `v8.deserialize` makes a new string for every occurrence, and the payload stays in memory for the whole
 * session. The owner's holds 1,366,359 string values but only 167,921 distinct ones: 284 k body keys across
 * 17 maps for 57 k bodies, "journal" 97 k times, "Detailed" 32 k, "Icy body" 30 k, each material name 19 k.
 * One walk measured 155.8 MB → 124.1 MB of heap (Node 24), for about 0.18 s of boot.
 *
 * A string is only ever replaced by an equal one, so the payload stays deep-equal to what was written. Only
 * arrays and plain objects are walked; object keys are already shared by the engine.
 */
export function internStrings(root: unknown): void {
  if (root === null || typeof root !== "object") return;
  const seen = new Map<string, string>();
  const intern = (s: string): string => {
    const first = seen.get(s);
    if (first !== undefined) return first;
    seen.set(s, s);
    return s;
  };
  const plain = (v: object): boolean => {
    const proto = Object.getPrototypeOf(v) as unknown;
    return proto === Object.prototype || proto === null;
  };
  const stack: object[] = [root];
  let nodes = 0;
  while (stack.length > 0 && ++nodes <= INTERN_MAX_NODES) {
    const node = stack.pop()!;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const v: unknown = node[i];
        if (typeof v === "string") node[i] = intern(v);
        else if (v !== null && typeof v === "object") stack.push(v);
      }
    } else if (plain(node)) {
      const o = node as Record<string, unknown>;
      // for…in rather than Object.keys: no array per object, and a plain object inherits nothing enumerable.
      for (const k in o) {
        const v = o[k];
        if (typeof v === "string") o[k] = intern(v);
        else if (v !== null && typeof v === "object") stack.push(v);
      }
    }
  }
}
