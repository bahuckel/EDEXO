import { journalPlanetClass } from "../shared/spanshPlanetClass.js";
import { reportsVolcanism } from "../shared/volcanismText.js";
import { journalStarTypeFromSubType } from "../shared/spanshStarType.js";
import type { ExplorationScanRecord } from "../shared/types.js";
import { APP_USER_AGENT } from "./appVersion.js";
import { EDSM_OFF, edsmAllowed } from "./lookupPolicy.js";
import { barycentreSyntheticBodyId, planetRingCount } from "./orbitUtils.js";
import { ATM_TO_PA, AU_METERS, compositionFromPercent, EARTH_G_MS2, SOLAR_RADIUS_METERS } from "../shared/journalPhysics.js";

const EDSM_BODIES_URL = "https://www.edsm.net/api-system-v1/bodies";
const EDSM_SYSTEMS_URL = "https://www.edsm.net/api-v1/systems";

/**
 * Name the client properly (§20.2).
 *
 * It used to say `edexo-compare/journal-fallback` and `edexo-compare/edsm-search` — two names for
 * one app, neither of which tells EDSM who is calling or lets them reach anyone about it. Automatic
 * traffic makes that worse than untidy: a volunteer service seeing a rise in requests should be able
 * to find out whose they are.
 * From `APP_VERSION`, which a test keeps equal to `package.json`.
 */
export const EDSM_USER_AGENT = APP_USER_AGENT;

/**
 * The commander's own EDSM identity, when auto-fetch is configured.
 *
 * These endpoints are public and ignore it (§20.1); it is sent so automated traffic is attributable
 * to the account that asked for it rather than to an anonymous client. It goes only to
 * `https://www.edsm.net`, over TLS, and is never logged — which is also why it is a query parameter
 * only on the request and never part of any error message this module returns.
 */
export interface EdsmRequestIdentity {
  commanderName: string;
  apiKey: string;
}

function withIdentity(url: string, identity?: EdsmRequestIdentity | null): string {
  if (!identity?.apiKey || !identity.commanderName) return url;
  const q = new URLSearchParams({
    commanderName: identity.commanderName,
    apiKey: identity.apiKey,
  });
  return `${url}&${q.toString()}`;
}
const AU_TO_M = AU_METERS;
const DAY_TO_SEC = 86400;

type EdsmParent = Record<string, number>;

function pickNum(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function pickStr(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** EDSM `gravity` is ~Earth gees; journal `SurfaceGravity` is m/s². */
function edsmGravityToSurfaceMs2(g: number | undefined): number | undefined {
  if (g === undefined || !Number.isFinite(g)) return undefined;
  return g * EARTH_G_MS2;
}

/** EDSM planet radius often in km; journal uses metres. */
function edsmRadiusToMetres(r: number | undefined): number | undefined {
  if (r === undefined || !Number.isFinite(r) || r <= 0) return undefined;
  if (r > 2_000_000) return r;
  return r * 1000;
}

/** EDSM orbital distances often in AU; journal SemiMajorAxis in metres. */
function edsmSemiMajorAxisToM(au: number | undefined): number | undefined {
  if (au === undefined || !Number.isFinite(au) || au <= 0) return undefined;
  if (au > 5e11) return au;
  return au * AU_TO_M;
}

function edsmPeriodToJournalSeconds(days: number | undefined): number | undefined {
  if (days === undefined || !Number.isFinite(days)) return undefined;
  return days * DAY_TO_SEC;
}

function mapEdsmParents(raw: unknown): unknown {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: EdsmParent[] = [];
  for (const item of raw) {
    if (item && typeof item === "object") {
      out.push(item as EdsmParent);
    }
  }
  return out.length ? out : undefined;
}

function mapMaterialsToJournal(materials: unknown): ExplorationScanRecord["materials"] {
  if (!materials || typeof materials !== "object") return undefined;
  const rows: { Name: string; Percent: number }[] = [];
  for (const [k, v] of Object.entries(materials as Record<string, unknown>)) {
    const n = typeof v === "number" && Number.isFinite(v) ? v : undefined;
    if (n !== undefined) rows.push({ Name: k, Percent: n });
  }
  return rows.length ? rows : undefined;
}

/**
 * A time as EDSM and Spansh write it, in ms: Spansh "2026-09-04 22:55:03+00" (an hour-only offset `Date.parse`
 * refuses), EDSM "2026-09-04 22:55:03" (UTC, without saying so: read as local time it was hours off). NaN when not a
 * time.
 */
export function parseSourceTime(v: unknown): number {
  if (typeof v !== "string") return NaN;
  let t = v.trim().replace(" ", "T");
  if (t.includes("T") && /[+-]\d{2}$/.test(t)) t += ":00";
  else if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(t)) t += "Z";
  return Date.parse(t);
}

/**
 * The rest of an orbit EDSM and Spansh give (the scan view places bodies by it, scanRoute.ts): the plane, and where
 * the body was at a time (Spansh's `timestamps.meanAnomaly`; EDSM's `updateTime` else).
 */
function orbitFromBody(rec: ExplorationScanRecord, body: Record<string, unknown>): void {
  const e = pickNum(body.orbitalEccentricity);
  if (e !== undefined) rec.eccentricity = e;
  const i = pickNum(body.orbitalInclination);
  if (i !== undefined) rec.orbitalInclination = i;
  const w = pickNum(body.argOfPeriapsis);
  if (w !== undefined) rec.periapsis = w;
  const p = edsmPeriodToJournalSeconds(pickNum(body.orbitalPeriod));
  if (p !== undefined) rec.orbitalPeriod = p;
  const node = pickNum(body.ascendingNode);
  if (node !== undefined) rec.ascendingNode = node;
  const m = pickNum(body.meanAnomaly);
  if (m === undefined) return;
  rec.meanAnomaly = m;
  const stamps = body.timestamps && typeof body.timestamps === "object" ? (body.timestamps as Record<string, unknown>) : {};
  const at = parseSourceTime(stamps.meanAnomaly ?? body.updateTime);
  if (Number.isFinite(at)) rec.orbitEpochMs = at;
}

/**
 * A Spansh `Barycentre` body as the record a journal `ScanBaryCentre` makes (`gameState.ts`
 * `mergeBarycentreJournalLine`): the barycentre's own orbit around its parent, at its synthetic id.
 *
 * Dropped, a body round a planet pair round a star had no distance to that star but the gap between
 * two arrival distances — a lower bound — and the starlight read a dim companion as the brightest
 * light (Blau Eur MN-R d5-9 B 3: 221 ls from its M dwarf instead of the 617 ls Spansh gives, so the
 * plants were coloured for the M where the game, and the EDDN ScanOrganic set, coloured them for the
 * F arrival star; 2026-10-03).
 */
export function mapBarycentreBodyToExplorationRecord(
  body: Record<string, unknown>,
  systemAddress: number,
  starSystem: string,
): ExplorationScanRecord | null {
  const nullId = pickNum(body.bodyId);
  if (nullId === undefined || !Number.isInteger(nullId)) return null;
  const semiMajorAxis = edsmSemiMajorAxisToM(pickNum(body.semiMajorAxis));
  if (semiMajorAxis === undefined) return null;
  return {
    systemAddress,
    bodyId: barycentreSyntheticBodyId(nullId),
    bodyName: `Bary ⊥${nullId}`,
    starSystem,
    updatedAt: new Date().toISOString(),
    edsmHydrated: true,
    isBarycentreJournal: true,
    journalBarycentreNullId: nullId,
    semiMajorAxis,
    eccentricity: pickNum(body.orbitalEccentricity),
    orbitalInclination: pickNum(body.orbitalInclination),
    periapsis: pickNum(body.argOfPeriapsis),
    orbitalPeriod: edsmPeriodToJournalSeconds(pickNum(body.orbitalPeriod)),
    ascendingNode: pickNum(body.ascendingNode),
    meanAnomaly: pickNum(body.meanAnomaly),
    ...(() => {
      const at = parseSourceTime((body.timestamps as Record<string, unknown> | undefined)?.meanAnomaly ?? body.updateTime);
      return Number.isFinite(at) ? { orbitEpochMs: at } : {};
    })(),
  };
}

/** `{"Ice": 6, "Rock": 62.7}` (per cent, EDSM / Spansh) → `{Ice: 0.06, Rock: 0.627}` (the journal's fractions). */
export const solidCompositionAsFractions = compositionFromPercent;

export function mapEdsmBodyToExplorationRecord(
  body: Record<string, unknown>,
  systemAddress: number,
  starSystem: string,
): ExplorationScanRecord | null {
  const bodyId = pickNum(body.bodyId);
  if (bodyId === undefined || !Number.isInteger(bodyId)) return null;
  const nameRaw = pickStr(body.name);
  if (!nameRaw) return null;
  const type = pickStr(body.type)?.toLowerCase();
  const subType = pickStr(body.subType) ?? "";
  const isStar = type === "star";

  const distLs = pickNum(body.distanceToArrival);

  const rec: ExplorationScanRecord = {
    systemAddress,
    bodyId,
    bodyName: nameRaw,
    starSystem,
    updatedAt: new Date().toISOString(),
    edsmHydrated: true,
    distanceFromArrivalLs: distLs,
    parents: mapEdsmParents(body.parents),
  };
  // Other commanders' flags as EDEXO-API kept them (edexoApiRemoteSystem.ts deepFieldsOf; review 2026-12-11 2b.1).
  const flags = body.edexoFlags;
  if (flags && typeof flags === "object") {
    const f = flags as Record<string, unknown>;
    const o: NonNullable<ExplorationScanRecord["othersFlags"]> = {};
    if (typeof f.discovered === "boolean") o.discovered = f.discovered;
    if (typeof f.mapped === "boolean") o.mapped = f.mapped;
    if (typeof f.footfalled === "boolean") o.footfalled = f.footfalled;
    if (typeof f.at === "string") o.at = f.at;
    if (Object.keys(o).length) rec.othersFlags = o;
  }

  if (isStar) {
    rec.bodyType = "Star";
    /*
      Journal vocabulary, as a `Scan` would write it: `StarType` "K" and `Subclass` 2, where EDSM and
      Spansh write `spectralClass` "K2". Keeping "K2" as the type left every consumer that keys on the
      class — the colour tables, the genus colour-null gate — with no class at all on a hydrated
      system: `spectralKeysFromJournalStarType("K2")` names nothing. The suffix is always the subclass
      (`DAB5`, `TTS5`, `M_RedGiant8`, `N0`), so splitting it off is exact.
    */
    const spectral = pickStr(body.spectralClass);
    const split = spectral ? /^(.*?)(\d+)$/.exec(spectral) : null;
    // Without a spectral class only the words say what the star is — see `shared/spanshStarType.ts`
    // for what taking the first word did to white dwarfs and black holes.
    rec.starType = (split ? split[1] : spectral) || journalStarTypeFromSubType(subType);
    if (split) rec.subclass = Number(split[2]);
    rec.luminosity = pickStr(body.luminosity);
    const sm = pickNum(body.solarMasses);
    if (sm !== undefined) rec.stellarMass = sm;
    const st = pickNum(body.surfaceTemperature);
    if (st !== undefined) rec.surfaceTemperature = st;
    // Journal unit (metres), for the brightest-star colour rule (`colourStarTypeFor`).
    const sr = pickNum(body.solarRadius);
    if (sr !== undefined && sr > 0) rec.radius = sr * SOLAR_RADIUS_METERS;
    const mag = pickNum(body.absoluteMagnitude);
    if (mag !== undefined) rec.absoluteMagnitude = mag;
    /*
      The star's age (My): Spansh's and EDSM's dumps and EDEXO-API all send it as `age`; it was never read (review
      2026-12-11: 270 looked-up star records, none with an age), so the System card's and HUD's "age from other
      commanders" and the planetary nebula chance only ever had EDEXO-API's separate facts.
    */
    const age = pickNum(body.age);
    if (age !== undefined && age >= 0) rec.ageMy = age;
    const stSemi = edsmSemiMajorAxisToM(pickNum(body.semiMajorAxis));
    if (stSemi !== undefined) rec.semiMajorAxis = stSemi;
    orbitFromBody(rec, body);
    rec.rotationPeriod = edsmPeriodToJournalSeconds(pickNum(body.rotationalPeriod));
    const tilt = pickNum(body.axialTilt);
    if (tilt !== undefined) rec.axialTilt = tilt;
    return rec;
  }

  rec.bodyType = "Planet";
  // The journal's spelling: the species data matches planet classes exactly, and Spansh writes
  // `High metal content world` where the journal writes `High metal content body`.
  const planetClass = journalPlanetClass(subType);
  if (planetClass) rec.planetClass = planetClass;
  const em = pickNum(body.earthMasses);
  if (em !== undefined) rec.massEM = em;
  const rad = edsmRadiusToMetres(pickNum(body.radius));
  if (rad !== undefined) rec.radius = rad;
  const sg = edsmGravityFromBody(body);
  if (sg !== undefined) rec.surfaceGravity = sg;
  const t = pickNum(body.surfaceTemperature);
  if (t !== undefined) rec.surfaceTemperature = t;
  // EDSM and Spansh give atmospheres; the app keeps the journal's pascals (journalPressureToAtm).
  const press = pickNum(body.surfacePressure);
  if (press !== undefined) rec.surfacePressure = press * ATM_TO_PA;
  if (typeof body.isLandable === "boolean") rec.landable = body.isLandable;
  const tf = pickStr(body.terraformingState);
  if (tf) rec.terraformState = tf;
  const atm = pickStr(body.atmosphereType);
  if (atm) {
    rec.atmosphereType = atm;
    rec.atmosphere = atm;
  }
  const vol = pickStr(body.volcanismType);
  // "No volcanism" is a reading, and the journal writes it as an empty string. Dropping the field
  // made it indistinguishable from a body nobody had looked at: 1,753 of the corpus' Osseus spiralis
  // bodies read "unknown" rather than "none".
  if (vol) rec.volcanism = reportsVolcanism(vol) ? vol : "";
  if (body.tidalLock === true || body.rotationalPeriodTidallyLocked === true) rec.tidalLock = true;

  const ringCount = planetRingCount(body.rings);
  if (ringCount !== undefined) rec.ringCount = ringCount;

  rec.semiMajorAxis = edsmSemiMajorAxisToM(pickNum(body.semiMajorAxis));
  rec.eccentricity = pickNum(body.orbitalEccentricity);
  rec.orbitalInclination = pickNum(body.orbitalInclination);
  rec.periapsis = pickNum(body.argOfPeriapsis);
  rec.orbitalPeriod = edsmPeriodToJournalSeconds(pickNum(body.orbitalPeriod));
  orbitFromBody(rec, body);
  rec.rotationPeriod = edsmPeriodToJournalSeconds(pickNum(body.rotationalPeriod));
  const tilt = pickNum(body.axialTilt);
  if (tilt !== undefined) rec.axialTilt = tilt;

  const mat = mapMaterialsToJournal(body.materials);
  if (mat) rec.materials = mat;

  /*
    EDSM and Spansh send per cent (`{"Rock": 62.7}`); the journal's `Composition`, which every reader of
    `rec.composition` expects, is a 0-1 fraction (review 2026-11-10 A4). Stored as sent, a 6 % ice body read as
    600 %: measured exclusions fired on it ("ice content ≥ 38 %" hid Bacterium cerbrus) and the split tables put
    every hydrated body in their last bin.
  */
  const comp = solidCompositionAsFractions(body.solidComposition);
  if (comp) rec.composition = comp;

  /*
    EDSM and Spansh send `{"Carbon dioxide": 99.01}`; everything downstream reads the journal's list
    of `{Name, Percent}`. Stored as the map, it was dropped by `planetScanFromExplorationRecord` — an
    array check — and every hydrated body reached the matcher with no composition, so the gas-share
    bands (argon for Fonticulua campestris against upupam) had no opinion on any of them. Gas names
    stay as sent: `atmosphereCompositionKey` folds "Carbon dioxide" and "CarbonDioxide" together.
  */
  const atmoComp = Array.isArray(body.atmosphereComposition)
    ? (body.atmosphereComposition as ExplorationScanRecord["atmosphereComposition"])
    : mapMaterialsToJournal(body.atmosphereComposition);
  if (atmoComp && (atmoComp as unknown[]).length) rec.atmosphereComposition = atmoComp;

  return rec;
}

function edsmGravityFromBody(body: Record<string, unknown>): number | undefined {
  const g = pickNum(body.gravity);
  return edsmGravityToSurfaceMs2(g);
}

export type FetchEdsmBodiesResult =
  { ok: true; records: ExplorationScanRecord[] } | { ok: false; error: string };

export async function fetchEdsmBodiesAsExplorationRecords(
  systemName: string,
  systemAddress: number,
  identity?: EdsmRequestIdentity | null,
): Promise<FetchEdsmBodiesResult> {
  const q = systemName.trim();
  if (!q) return { ok: false, error: "System name is required." };
  const url = withIdentity(`${EDSM_BODIES_URL}?systemName=${encodeURIComponent(q)}&showId=1`, identity);
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": EDSM_USER_AGENT },
      signal: AbortSignal.timeout(22_000),
    });
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "EDSM request failed (network or timeout).",
    };
  }
  if (!res.ok) {
    return { ok: false, error: `EDSM HTTP ${res.status}` };
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { ok: false, error: "EDSM returned invalid JSON." };
  }
  if (!data || typeof data !== "object") {
    return { ok: false, error: "EDSM returned empty response." };
  }
  const root = data as Record<string, unknown>;
  const bodyList = root.bodies;
  if (!Array.isArray(bodyList) || bodyList.length === 0) {
    const msg = pickStr(root.msg) ?? "No bodies in EDSM for this system.";
    return { ok: false, error: msg };
  }
  const starSystem = pickStr(root.name)?.trim() || q;
  const out: ExplorationScanRecord[] = [];
  for (const b of bodyList) {
    if (!b || typeof b !== "object") continue;
    const rec = mapEdsmBodyToExplorationRecord(b as Record<string, unknown>, systemAddress, starSystem);
    if (rec) out.push(rec);
  }
  if (out.length === 0) {
    return { ok: false, error: "Could not parse EDSM body list." };
  }
  return { ok: true, records: out };
}

export type SearchEdsmSystemsResult =
  | { ok: true; systems: { systemAddress: number; starSystem: string; x?: number; y?: number; z?: number }[] }
  | { ok: false; error: string };

/**
 * Prefix search against EDSM’s public systems API (`id64` matches in-game `SystemAddress`), with the place when EDSM
 * has one (the neutron drawer's stops, plan 1.3.4 S-4).
 */
export async function searchEdsmSystemsByName(
  query: string,
  maxResults = 30,
): Promise<SearchEdsmSystemsResult> {
  const q = query.trim();
  if (q.length < 2) return { ok: false, error: "Enter at least 2 characters." };
  if (!edsmAllowed()) return { ok: false, error: EDSM_OFF };
  const url = `${EDSM_SYSTEMS_URL}?systemName=${encodeURIComponent(q)}&showId=1&showCoordinates=1`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": EDSM_USER_AGENT },
      signal: AbortSignal.timeout(22_000),
    });
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "EDSM system search failed (network or timeout).",
    };
  }
  if (!res.ok) {
    return { ok: false, error: `EDSM HTTP ${res.status}` };
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { ok: false, error: "EDSM returned invalid JSON." };
  }
  if (!Array.isArray(data)) {
    return { ok: false, error: "Unexpected EDSM system search shape." };
  }
  const out: { systemAddress: number; starSystem: string; x?: number; y?: number; z?: number }[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const id64 = pickNum(rec.id64);
    const name = pickStr(rec.name);
    if (id64 === undefined || !Number.isFinite(id64) || !name) continue;
    const c = rec.coords && typeof rec.coords === "object" ? (rec.coords as Record<string, unknown>) : null;
    const x = pickNum(c?.x);
    const y = pickNum(c?.y);
    const z = pickNum(c?.z);
    out.push({
      systemAddress: Math.trunc(id64),
      starSystem: name,
      ...(x !== undefined && y !== undefined && z !== undefined ? { x, y, z } : {}),
    });
    if (out.length >= maxResults) break;
  }
  return { ok: true, systems: out };
}
