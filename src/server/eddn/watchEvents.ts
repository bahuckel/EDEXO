/**
 * EDDN watch, step 2 (docs/plan-01122026-eddn-watch.md; owner, 2026-12-01: "integrate the EDDN listener as a
 * toggle-able option in settings for 1.4.3 - custom rules on what to follow and notify you for"): what one EDDN
 * message says that a rule could be about, in one shape.
 *
 * Five events, all else dropped on the schema check before anything is read:
 *
 * | schema / event | gives |
 * |---|---|
 * | `journal/1` `Scan` | a star's or body's facts, in the fields shared/customBodyRules.ts reads (journal units), and whether it was discovered, mapped, walked on |
 * | `fssbodysignals/1` `FSSBodySignals` | biological and geological signal counts |
 * | `journal/1` `SAASignalsFound` | the same counts and the genera (a DSS) |
 * | `scanorganic/1` `ScanOrganic` | a species (and variant) logged on a body |
 * | `codexentry/1` `CodexEntry` | a codex entry: its token, category, region, system and body |
 *
 * EDDN strips every `_Localised` field, so names arrive as the game's tokens (`$Codex_Ent_…_Name;`); a readable
 * fallback is made here, the real names are the rule step's (shared/codexGenusNames.ts and the like).
 *
 * Pure and synchronous: everything is tested on bytes, never on the live relay. Nothing here sends anything.
 */
import { toId64String } from "../../feeder/bigIntJson.js";
import type { RuleRecord } from "../../shared/customBodyRules.js";
import { NSP_RING_SIGNAL, NSP_SIGNAL } from "../../shared/greenGasGiant.js";
import type { EddnEnvelope } from "./eddnMessage.js";

export const BIO_SIGNAL = "$SAA_SignalType_Biological;";
export const GEO_SIGNAL = "$SAA_SignalType_Geological;";

/** Light years, galactic coordinates as the game gives them. */
export type StarPos = { x: number; y: number; z: number };

interface Where {
  /** The system's address, as a string of digits (id64-safe). */
  systemId64: string;
  system: string | null;
  pos: StarPos | null;
  /** The game's timestamp of the event (else the relay's). */
  at: string;
  /** The uploading tool, for the finds list. */
  software: string | null;
}

/** A star's or body's scan: the rule fields (journal units) and a little more for stars. */
export interface WatchScan extends RuleRecord {
  subclass?: number;
  luminosity?: string;
  stellarMass?: number;
  ageMy?: number;
  /** The atmosphere's helium, % (a gas giant's `AtmosphereComposition`): the "Helium-rich boxels" rule reads it. */
  heliumPct?: number;
  /** The body number of the nearest star it orbits (`Parents`), for the collector's host star (collector.ts). */
  parentStar?: number;
}

export type WatchEvent =
  | (Where & {
      kind: "scan";
      bodyId: number;
      body: string | null;
      scan: WatchScan;
      discovered: boolean | null;
      mapped: boolean | null;
      footfall: boolean | null;
    })
  | (Where & { kind: "signals"; bodyId: number; body: string | null; bio: number | null; geo: number | null; genuses: string[] })
  | (Where & { kind: "organic"; bodyId: number; body: string | null; species: string; variant: string | null; genus: string | null })
  | (Where & {
      kind: "codex";
      bodyId: number | null;
      body: string | null;
      token: string;
      /** The token made readable: `$Codex_Ent_Green_Giant_Name;` → "green giant". */
      name: string;
      entryId: number | null;
      category: string | null;
      subCategory: string | null;
      region: string | null;
    });

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

function posOf(m: Record<string, unknown>): StarPos | null {
  const p = m.StarPos;
  if (!Array.isArray(p) || p.length < 3) return null;
  const [x, y, z] = p;
  return typeof x === "number" && typeof y === "number" && typeof z === "number" && [x, y, z].every(Number.isFinite)
    ? { x, y, z }
    : null;
}

/** A codex token, readable: strip `$Codex_Ent_` / `$Codex_` and `_Name;`, underscores to spaces, lower case. */
export function codexTokenText(token: string): string {
  return token
    .replace(/^\$Codex_(Ent_|Category_|SubCategory_|RegionName_)?/i, "")
    .replace(/_Name;?$|;$/i, "")
    .replace(/_/g, " ")
    .trim()
    .toLowerCase();
}

function signalsOf(m: Record<string, unknown>): { bio: number | null; geo: number | null } {
  let bio: number | null = null;
  let geo: number | null = null;
  if (Array.isArray(m.Signals)) {
    for (const s of m.Signals) {
      if (!s || typeof s !== "object") continue;
      const { Type, Count } = s as { Type?: unknown; Count?: unknown };
      if (typeof Count !== "number") continue;
      if (Type === BIO_SIGNAL) bio = Count;
      else if (Type === GEO_SIGNAL) geo = Count;
    }
  }
  return { bio, geo };
}

function genusesOf(m: Record<string, unknown>): string[] {
  if (!Array.isArray(m.Genuses)) return [];
  const out: string[] = [];
  for (const g of m.Genuses) {
    const t = g && typeof g === "object" ? str((g as { Genus?: unknown }).Genus) : null;
    if (t) out.push(t);
  }
  return out;
}

function scanOf(m: Record<string, unknown>): WatchScan {
  const s: WatchScan = {};
  const set = <K extends keyof WatchScan>(k: K, v: WatchScan[K] | undefined | null) => {
    if (v !== undefined && v !== null) s[k] = v;
  };
  set("planetClass", str(m.PlanetClass));
  set("starType", str(m.StarType));
  set("landable", bool(m.Landable));
  // The journal writes "" for none; kept as "", so "none" rules can match it.
  set("terraformState", typeof m.TerraformState === "string" ? m.TerraformState : undefined);
  set("atmosphere", typeof m.Atmosphere === "string" ? m.Atmosphere : undefined);
  set("volcanism", typeof m.Volcanism === "string" ? m.Volcanism : undefined);
  set("surfaceGravity", num(m.SurfaceGravity));
  set("surfaceTemperature", num(m.SurfaceTemperature));
  set("surfacePressure", num(m.SurfacePressure));
  set("radius", num(m.Radius));
  set("massEM", num(m.MassEM));
  set("distanceFromArrivalLs", num(m.DistanceFromArrivalLS));
  set("orbitalPeriod", num(m.OrbitalPeriod));
  set("eccentricity", num(m.Eccentricity));
  set("orbitalInclination", num(m.OrbitalInclination));
  set("tidalLock", bool(m.TidalLock));
  if (Array.isArray(m.Rings)) {
    s.rings = m.Rings.flatMap((r) => {
      const name = r && typeof r === "object" ? str((r as { Name?: unknown }).Name) : null;
      return name ? [{ name } as NonNullable<RuleRecord["rings"]>[number]] : [];
    });
  }
  set("subclass", num(m.Subclass));
  set("luminosity", str(m.Luminosity));
  set("stellarMass", num(m.StellarMass));
  set("ageMy", num(m.Age_MY));
  if (Array.isArray(m.Parents)) {
    for (const p of m.Parents) {
      const star = p && typeof p === "object" ? (p as { Star?: unknown }).Star : undefined;
      if (typeof star === "number") {
        s.parentStar = star;
        break;
      }
    }
  }
  if (Array.isArray(m.AtmosphereComposition)) {
    for (const g of m.AtmosphereComposition) {
      const o = g && typeof g === "object" ? (g as { Name?: unknown; Percent?: unknown }) : null;
      if (o && typeof o.Name === "string" && o.Name.toLowerCase() === "helium") set("heliumPct", num(o.Percent));
    }
  }
  return s;
}

/** The body number: `BodyID`, or `Body` where the journal names it so (ScanOrganic). */
function bodyIdOf(m: Record<string, unknown>): number | null {
  const v = m.BodyID ?? m.Body;
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

/**
 * The schemas the watch parses (eddnWatch.ts skips every other frame before parsing it). FSSDiscoveryScan (the honk)
 * only feeds the collector's scoreboard (collectScoreboard.ts): decodeWatchEvent returns null for it. FSSSignalDiscovered
 * is read only for its NSP signals (decodeNspSignal).
 */
export const WATCH_SCHEMAS = ["/journal/", "/fssbodysignals/", "/scanorganic/", "/codexentry/", "/fssdiscoveryscan/", "/fsssignaldiscovered/"] as const;

/**
 * An NSP's arrival signal (`fsssignaldiscovered/1`, `$Fixed_Event_Life_Cloud;` / `…_Ring;`): a notable stellar phenomenon
 * is in the system, its type unknown until someone drops at it and the codex names it (owner 2026-12-21).
 */
export interface NspSignalEvent extends Where {
  kind: "nsp";
  /** The signal sits in a planet's ring (where the K10s of ringed GGGs are). */
  ring: boolean;
}

/** The NSP signal of an FSSSignalDiscovered message, or null (no NSP among its signals, another schema). */
export function decodeNspSignal(env: EddnEnvelope): NspSignalEvent | null {
  if (!String(env.$schemaRef ?? "").includes("/fsssignaldiscovered/")) return null;
  const m = env.message;
  if (!m || typeof m !== "object" || !Array.isArray(m.signals)) return null;
  let nsp = false;
  let ring = false;
  for (const s of m.signals) {
    const name = s && typeof s === "object" ? str((s as { SignalName?: unknown }).SignalName) : null;
    if (!name || !NSP_SIGNAL.test(name)) continue;
    nsp = true;
    if (NSP_RING_SIGNAL.test(name)) ring = true;
  }
  const systemId64 = toId64String(m.SystemAddress);
  const at = str(m.timestamp) ?? str(env.header?.gatewayTimestamp);
  if (!nsp || !systemId64 || !at) return null;
  return { kind: "nsp", systemId64, system: str(m.StarSystem), pos: posOf(m), at, software: str(env.header?.softwareName), ring };
}

/** What one EDDN envelope says that a watch rule could be about; null for everything else. */
export function decodeWatchEvent(env: EddnEnvelope): WatchEvent | null {
  const ref = String(env.$schemaRef ?? "");
  const m = env.message;
  if (!m || typeof m !== "object") return null;
  const event = String(m.event ?? "");
  const kind =
    ref.includes("/journal/") && event === "Scan"
      ? "scan"
      : ref.includes("/journal/") && event === "SAASignalsFound"
        ? "signals"
        : ref.includes("/fssbodysignals/") && event === "FSSBodySignals"
          ? "signals"
          : ref.includes("/scanorganic/") && event === "ScanOrganic"
            ? "organic"
            : ref.includes("/codexentry/") && event === "CodexEntry"
              ? "codex"
              : null;
  if (!kind) return null;
  const systemId64 = toId64String(m.SystemAddress);
  const at = str(m.timestamp) ?? str(env.header?.gatewayTimestamp);
  if (!systemId64 || !at) return null;
  const where: Where = {
    systemId64,
    system: str(m.StarSystem) ?? str(m.System) ?? str(m.SystemName),
    pos: posOf(m),
    at,
    software: str(env.header?.softwareName),
  };
  const bodyId = bodyIdOf(m);
  const body = str(m.BodyName);
  switch (kind) {
    case "scan":
      if (bodyId == null) return null;
      return {
        ...where,
        kind,
        bodyId,
        body,
        scan: scanOf(m),
        discovered: bool(m.WasDiscovered),
        mapped: bool(m.WasMapped),
        footfall: bool(m.WasFootfalled),
      };
    case "signals": {
      if (bodyId == null) return null;
      const { bio, geo } = signalsOf(m);
      const genuses = genusesOf(m);
      if (bio == null && geo == null && !genuses.length) return null;
      return { ...where, kind, bodyId, body, bio, geo, genuses };
    }
    case "organic": {
      const species = str(m.Species);
      if (bodyId == null || !species) return null;
      return { ...where, kind, bodyId, body, species, variant: str(m.Variant), genus: str(m.Genus) };
    }
    case "codex": {
      const token = str(m.Name);
      if (!token) return null;
      return {
        ...where,
        kind,
        bodyId,
        body,
        token,
        name: codexTokenText(token),
        entryId: typeof m.EntryID === "number" && Number.isSafeInteger(m.EntryID) ? m.EntryID : null,
        category: str(m.Category),
        subCategory: str(m.SubCategory),
        region: str(m.Region),
      };
    }
  }
}
