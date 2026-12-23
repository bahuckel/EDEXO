/**
 * Systems the commander looks up but has never been to (owner, 2026-09-25, Discord batch O-E1).
 *
 * Pasting a system name from EDSM or Spansh used to end at "no data": the header search only knew
 * the journals, and the manual "load bodies" buttons filled the map but never the biology. Now a
 * looked-up system is fetched from Spansh and shown like any other — bio counts, the genera somebody
 * mapped, the species somebody logged, and the app's prediction for the rest.
 *
 * Two Spansh records, both public and keyless:
 *   - `GET /api/dump/<id64>` — every body's physics (the EDSM-shaped fields the mapper already reads)
 *     and `signals`: the biological count and, where a surface scan reached EDDN, the genera;
 *   - `GET /api/system/<id64>` — `landmarks`, the species commanders logged on each body, and the
 *     system's coordinates. Optional: without it there are no logged species, only predictions.
 *
 * EDEXO-API first (owner 2026-12-10; lookupPolicy.ts): while it is online its /v1/system answers, shaped as a Spansh
 * dump (edexoApiRemoteSystem.ts), and Spansh is its backup only while Options allows. The record says which answered
 * (`source`), and the UI says so.
 *
 * Kept apart from everything the journals say. Nothing here enters the journal merge cache, the
 * discoveries, the data value or the visited-systems list; it lives in its own file in the user data
 * folder for 30 days, then is fetched again.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BodyExoState, GenusHint, RemoteBioBody, RemoteSystemRecord } from "../shared/types.js";
import { APP_USER_AGENT } from "./appVersion.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { spanshDumpToExplorationRecords } from "./spanshSystemHydration.js";
import { planetScanFromExplorationRecord } from "./footScannedCatalog.js";
import { genusNameForCodexToken, genusNameOfSpecies } from "../shared/codexGenusNames.js";
import { bodyKey } from "../shared/bodyKey.js";
import { writeFileAtomic } from "./atomicWrite.js";
import { errorText } from "./errorText.js";
import { edexoApiSystemDump, edexoApiSystemEtag } from "./edexoApiRemoteSystem.js";
import { edexoApiFirst, otherLookupsAllowed } from "./lookupPolicy.js";
import { BIOLOGICAL_SIGNAL } from "./eddn/eddnFields.js";

const DUMP_URL = "https://spansh.co.uk/api/dump";
const SYSTEM_URL = "https://spansh.co.uk/api/system";
export const REMOTE_CACHE_DAYS = 30;
const MAX_CACHED = 400;

type FetchLike = typeof fetch;

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** Bio counts, genera and signal types per body from a Spansh dump. Exported for tests. */
export function remoteBioFromDump(dump: unknown): Map<number, Omit<RemoteBioBody, "loggedSpecies">> {
  const root = obj(dump);
  const sys = obj(root?.system) ?? root;
  const out = new Map<number, Omit<RemoteBioBody, "loggedSpecies">>();
  const bodies = sys?.bodies;
  if (!Array.isArray(bodies)) return out;
  for (const b of bodies) {
    const body = obj(b);
    if (!body) continue;
    const bodyId = num(body.bodyId);
    const bodyName = str(body.name);
    const sig = obj(body.signals);
    if (bodyId === undefined || !bodyName || !sig) continue;
    const counts = obj(sig.signals) ?? {};
    const bio = num(counts[BIOLOGICAL_SIGNAL]);
    const genuses = Array.isArray(sig.genuses)
      ? sig.genuses.filter((g): g is string => typeof g === "string")
      : [];
    out.set(bodyId, {
      bodyId,
      bodyName,
      biologicalSignals: bio ?? null,
      genuses,
      signalTypes: Object.keys(counts),
    });
  }
  return out;
}

/**
 * Logged species per body name from `/api/system/<id64>`: biology only — geology comes in the same
 * list (fumaroles, vents) with a value of 0. Exported for tests.
 */
export function loggedSpeciesFromSystem(system: unknown): {
  byBodyName: Map<string, { genus: string; species: string }[]>;
  coords: { x: number; y: number; z: number } | null;
  updatedAt: string | null;
} {
  const root = obj(system);
  const rec = obj(root?.record) ?? root;
  const byBodyName = new Map<string, { genus: string; species: string }[]>();
  const bodies = rec?.bodies;
  if (Array.isArray(bodies)) {
    for (const b of bodies) {
      const body = obj(b);
      const name = str(body?.name);
      if (!body || !name || !Array.isArray(body.landmarks)) continue;
      const species: { genus: string; species: string }[] = [];
      for (const l of body.landmarks) {
        const lm = obj(l);
        const sub = str(lm?.subtype);
        if (!sub || (num(lm?.value) ?? 0) <= 0 || species.some((x) => x.species === sub)) continue;
        // The genus as the journal names it, from the species name (P1); else what the record says.
        species.push({ genus: genusNameOfSpecies(sub) ?? (str(lm?.type) || sub.split(" ")[0]!), species: sub });
      }
      if (species.length) byBodyName.set(name, species);
    }
  }
  const x = num(rec?.x);
  const y = num(rec?.y);
  const z = num(rec?.z);
  return {
    byBodyName,
    coords: x !== undefined && y !== undefined && z !== undefined ? { x, y, z } : null,
    updatedAt: str(rec?.updated_at) ?? null,
  };
}

async function getJson(
  fetchImpl: FetchLike,
  url: string,
  ms: number,
): Promise<{ ok: true; data: unknown } | { ok: false; status?: number; error: string }> {
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: "application/json", "User-Agent": APP_USER_AGENT },
      signal: AbortSignal.timeout(ms),
    });
    if (!res.ok) return { ok: false, status: res.status, error: `Spansh answered HTTP ${res.status}` };
    return { ok: true, data: await res.json() };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
}

type RemoteResult = { ok: true; system: RemoteSystemRecord } | { ok: false; error: string };

/** EDEXO-API's "no record": the answer, not a failure (owner 2026-12-10); the route list shows it as "not on EDEXO-API". */
export const EDEXO_API_NO_RECORD = "EDEXO-API has no record of this system.";

/** A system EDEXO-API gave in a batch (edexoApiSystemDumps), shaped as the cached record (routeSystemValues.ts). */
export function remoteFromEdexoApiDump(dump: unknown, systemAddress: number, nameHint: string, now: () => Date = () => new Date()): RemoteResult {
  return shapeRemote(dump, null, Math.trunc(systemAddress), nameHint, now, "edexo-api");
}

/**
 * Fetch one system and shape it: from EDEXO-API while it is online, Spansh behind it as Options allows (lookupPolicy);
 * from Spansh otherwise. `edexoApi` stands in for EDEXO-API in tests.
 */
export async function fetchRemoteSystem(
  systemAddress: number,
  nameHint: string,
  fetchImpl: FetchLike = fetch,
  now: () => Date = () => new Date(),
  edexoApi: (id: number) => Promise<Record<string, unknown> | null | undefined> = edexoApiSystemDump,
): Promise<RemoteResult> {
  const id = Math.trunc(systemAddress);
  let apiSaid = "";
  if (edexoApiFirst("bodies")) {
    const dump = await edexoApi(id).catch(() => undefined);
    if (dump) {
      const r = shapeRemote(dump, null, id, nameHint, now, "edexo-api");
      if (r.ok) {
        // Kept with the record: a later look at the kept copy asks "anything new?" with it (P4).
        const etag = edexoApiSystemEtag(id);
        return etag ? { ok: true, system: { ...r.system, etag } } : r;
      }
    }
    // Its "no record" is the answer (owner 2026-12-10): Spansh is its backup only when it could not be asked.
    if (dump === null) return { ok: false, error: EDEXO_API_NO_RECORD };
    apiSaid = "EDEXO-API could not be asked.";
    if (!otherLookupsAllowed("bodies")) return { ok: false, error: `${apiSaid} Spansh is switched off as its backup (Options).` };
  }
  const r = await fetchFromSpansh(id, nameHint, fetchImpl, now);
  return r.ok || !apiSaid ? r : { ok: false, error: `${apiSaid} ${r.error}` };
}

/**
 * Whether EDEXO-API's record already carries what the "basic" front would fetch from Spansh (owner 2026-12-12: "use
 * Spansh only for things that are not in EDEXO"): every star its subclass and luminosity, every planet its orbit
 * (both come with a full Scan, which EDEXO-API keeps from EDDN since 2b.1). Belts and barycentres are not judged.
 */
export function hasDeepFields(rec: Pick<RemoteSystemRecord, "records">): boolean {
  let judged = 0;
  for (const r of rec.records as unknown as { starType?: string; planetClass?: string; subclass?: number | null; luminosity?: string | null; semiMajorAxis?: number | null }[]) {
    if (r.starType) {
      judged++;
      if (r.subclass == null || !r.luminosity) return false;
    } else if (r.planetClass) {
      judged++;
      if (r.semiMajorAxis == null) return false;
    }
  }
  return judged > 0;
}

/**
 * The "basic" bodies front (review 2026-12-11 §1.5): EDEXO-API's record with what it does not keep yet filled from
 * Spansh's (orbits, star subclass and luminosity, gas shares, materials, ice / rock / metal; the honk's count). Its own
 * values win, its body list stays (a body only Spansh has is not added: its "no record" is final), its species stay.
 */
export function withDeepFields(api: RemoteSystemRecord, spansh: RemoteSystemRecord): RemoteSystemRecord {
  const byId = new Map(spansh.records.map((r) => [r.bodyId, r]));
  const records = api.records.map((r) => {
    const sp = byId.get(r.bodyId);
    if (!sp) return r;
    const out: Record<string, unknown> = { ...r };
    for (const [k, v] of Object.entries(sp)) if (out[k] == null && v != null) out[k] = v;
    return out as unknown as typeof r;
  });
  return { ...api, records, bodyCount: api.bodyCount ?? spansh.bodyCount ?? null, deepFromSpansh: true };
}

/** Spansh's record of one system (the deep fields for withDeepFields; the backup). */
export function fetchSpanshRemoteSystem(id: number, nameHint: string, fetchImpl: FetchLike = fetch, now: () => Date = () => new Date()): Promise<RemoteResult> {
  return fetchFromSpansh(Math.trunc(id), nameHint, fetchImpl, now);
}

async function fetchFromSpansh(id: number, nameHint: string, fetchImpl: FetchLike, now: () => Date): Promise<RemoteResult> {
  const [dump, sys] = await Promise.all([
    getJson(fetchImpl, `${DUMP_URL}/${id}`, 25_000),
    getJson(fetchImpl, `${SYSTEM_URL}/${id}`, 25_000),
  ]);
  if (!dump.ok) {
    return {
      ok: false,
      error:
        dump.status === 404
          ? "Spansh has no record of this system."
          : `Could not fetch from Spansh: ${dump.error}`,
    };
  }
  return shapeRemote(dump.data, sys.ok ? sys.data : null, id, nameHint, now, "spansh");
}

/** A dump (Spansh's, or EDEXO-API's in its shape) and Spansh's optional system record, as the cached record. */
function shapeRemote(
  dumpData: unknown,
  sysData: unknown,
  id: number,
  nameHint: string,
  now: () => Date,
  source: "spansh" | "edexo-api",
): RemoteResult {
  const shaped = spanshDumpToExplorationRecords(dumpData, id, nameHint, { exactWhole: source === "edexo-api" });
  if (!shaped.ok) return { ok: false, error: source === "edexo-api" ? shaped.error.replace(/^Spansh/, "EDEXO-API") : shaped.error };
  const bio = remoteBioFromDump(dumpData);
  // EDEXO-API's species seen per body ride in its dump (edexoApiRemoteSystem.ts edexoLogged), Spansh's in its record.
  const apiLogged = source === "edexo-api" ? obj(dumpData)?.edexoLogged : undefined;
  const logged = sysData
    ? loggedSpeciesFromSystem(sysData)
    : apiLogged
      ? loggedSpeciesFromSystem(apiLogged)
      : {
        byBodyName: new Map<string, { genus: string; species: string }[]>(),
        coords: null,
        updatedAt: null,
      };
  const dumpSys = obj(obj(dumpData)?.system) ?? obj(dumpData);
  const dc = obj(dumpSys?.coords);
  const coords =
    logged.coords ??
    (dc && num(dc.x) !== undefined && num(dc.y) !== undefined && num(dc.z) !== undefined
      ? { x: num(dc.x)!, y: num(dc.y)!, z: num(dc.z)! }
      : null);

  // Every body with biology: a signal count, a genus, or a species somebody logged.
  const nameToId = new Map(shaped.records.map((r) => [r.bodyName, r.bodyId]));
  const ids = new Set<number>([...bio.keys()]);
  for (const name of logged.byBodyName.keys()) {
    const bid = nameToId.get(name);
    if (bid !== undefined) ids.add(bid);
  }
  const out: RemoteBioBody[] = [];
  for (const bodyId of ids) {
    const b = bio.get(bodyId);
    const bodyName = b?.bodyName ?? shaped.records.find((r) => r.bodyId === bodyId)?.bodyName;
    if (!bodyName) continue;
    const entry: RemoteBioBody = {
      bodyId,
      bodyName,
      biologicalSignals: b?.biologicalSignals ?? null,
      genuses: b?.genuses ?? [],
      signalTypes: b?.signalTypes ?? [],
      loggedSpecies: logged.byBodyName.get(bodyName) ?? [],
    };
    if ((entry.biologicalSignals ?? 0) > 0 || entry.genuses.length || entry.loggedSpecies.length) {
      out.push(entry);
    }
  }
  out.sort((a, b) => a.bodyId - b.bodyId);
  return {
    ok: true,
    system: {
      systemAddress: id,
      starSystem: shaped.starSystem,
      coords,
      fetchedAt: now().toISOString(),
      sourceUpdatedAt: logged.updatedAt ?? str(dumpSys?.date) ?? null,
      records: shaped.records,
      bio: out,
      signalBodyCount: bio.size,
      bodyCount: num(dumpSys?.bodyCount) ?? null,
      ...(source === "edexo-api" ? { source } : {}),
    },
  };
}

/* ----------------------------------------------------------------------------- the 30-day cache */

export function remoteSystemsCachePath(): string {
  return join(dirname(resolveUserSettingsJsonPath()), "edexo-remote-systems.json");
}

/**
 * Format 2 (2026-09-27): body pressures in pascals, not Spansh's atmospheres — format 1 is refetched. Format 3
 * (2026-10-30): every body's whole orbit with its time, and the system's body count (the scan view, R-4); 4: the
 * orbit times read right (Spansh's "+00" was not). 5 (2026-11-11): solid composition as the journal's fractions, not
 * per cent (review 2026-11-10 A4).
 */
type CacheFile = { format: 5; systems: RemoteSystemRecord[] };

function fresh(r: RemoteSystemRecord, nowMs: number): boolean {
  const t = Date.parse(r.fetchedAt);
  return Number.isFinite(t) && nowMs - t < REMOTE_CACHE_DAYS * 86_400_000;
}

/** Cached systems younger than 30 days. A missing or unreadable file is an empty cache. */
export function readRemoteSystemsCache(nowMs = Date.now()): RemoteSystemRecord[] {
  const p = remoteSystemsCachePath();
  if (!existsSync(p)) return [];
  try {
    const j = JSON.parse(readFileSync(p, "utf8").replace(/^\uFEFF/, "")) as CacheFile;
    if (j?.format !== 5 || !Array.isArray(j.systems)) return [];
    return j.systems.filter((r) => r && typeof r.systemAddress === "number" && fresh(r, nowMs));
  } catch {
    return [];
  }
}

/** Add or replace one system; drops anything older than 30 days and keeps the newest {@link MAX_CACHED}. */
export function writeRemoteSystemToCache(system: RemoteSystemRecord, nowMs = Date.now()): void {
  const keep = readRemoteSystemsCache(nowMs).filter((r) => r.systemAddress !== system.systemAddress);
  const systems = [system, ...keep]
    .sort((a, b) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt))
    .slice(0, MAX_CACHED);
  const p = remoteSystemsCachePath();
  try {
    mkdirSync(dirname(p), { recursive: true });
    writeFileAtomic(p, JSON.stringify({ format: 5, systems } satisfies CacheFile), "utf8");
  } catch {
    /* a cache that cannot be written only costs a fetch next time */
  }
}

/* ------------------------------------------------------------------------ as bodies the app reads */

/** Spansh's signal keys to the words the fumarole gate looks for ("geological", "$saa_signaltype_…"). */
function signalHintsFor(types: string[]): string[] {
  const out: string[] = [];
  for (const t of types) {
    out.push(t);
    const m = /^\$SAA_SignalType_(\w+);$/.exec(t);
    if (m) out.push(m[1]!);
  }
  return out;
}

/**
 * Runs `work` with the looked-up system on the store, and takes it out after: what goes by the store's system (the
 * species prediction, the map's details) then reads a system the main screen is not on. Synchronous work only.
 */
export function withRemoteSystem<T>(store: { readonly remoteSystems: Map<number, RemoteSystemRecord> }, sys: RemoteSystemRecord, work: () => T): T {
  const had = store.remoteSystems.get(sys.systemAddress);
  store.remoteSystems.set(sys.systemAddress, sys);
  try {
    return work();
  } finally {
    if (had) store.remoteSystems.set(sys.systemAddress, had);
    else store.remoteSystems.delete(sys.systemAddress);
  }
}

/**
 * The fetched bodies with biology, shaped like journal bodies so the whole prediction path runs on
 * them unchanged. Logged species become locks marked `spansh`: they narrow the prediction the way a
 * foot scan would, and they are never this commander's progress.
 */
export function remoteBodyStates(sys: RemoteSystemRecord): BodyExoState[] {
  const out: BodyExoState[] = [];
  for (const b of sys.bio) {
    const rec = sys.records.find((r) => r.bodyId === b.bodyId);
    const genusHints: GenusHint[] = [];
    for (const g of b.genuses) {
      const name = genusNameForCodexToken(g);
      if (name) genusHints.push({ Genus: g, Genus_Localised: name });
    }
    out.push({
      key: bodyKey(sys.systemAddress, b.bodyId),
      bodyName: b.bodyName,
      bodyId: b.bodyId,
      systemAddress: sys.systemAddress,
      starSystem: sys.starSystem,
      biologicalSignals: b.biologicalSignals,
      genusHints: genusHints.length ? genusHints : null,
      dssComplete: genusHints.length > 0,
      scan: rec ? planetScanFromExplorationRecord(rec) : null,
      signalHints: b.signalTypes.length ? signalHintsFor(b.signalTypes) : null,
      organicGenusLocks: b.loggedSpecies.map((l) => ({
        genusLocalised: l.genus,
        genusSymbol: "",
        speciesLocalised: l.species,
        speciesSymbol: "",
        variantLocalised: "",
        source: "spansh" as const,
      })),
      confirmedVariants: [],
      updatedAt: sys.fetchedAt,
      remote: { source: sys.source ?? "spansh", fetchedAt: sys.fetchedAt },
    });
  }
  return out;
}
