/**
 * Elite Dangerous `Status.json` (same folder as journal): lat/lon on body + planet radius, for the radar and the sample distances.
 */
import type { JournalLine } from "../shared/types.js";

export type FootTravelFix = {
  latDeg: number;
  lonDeg: number;
  /** Metres — journal `PlanetRadius`. */
  planetRadiusM: number;
  /** `Status.json` BodyName when on/near a surface — used to tie a position to the body it was read on. */
  bodyName: string | null;
  /**
   * Degrees clockwise from north, or null when the game is not reporting it.
   *
   * Only needed by the minimap, which rotates to face the way the commander is looking — a map that
   * stays north-up asks them to do the rotation in their head while walking. Everything else here
   * works without it, so it is optional rather than part of the fix being valid.
   */
  headingDeg: number | null;
  /**
   * Metres above the ground (Status.json `Altitude`): in the ship or the SRV, absent on foot. Optional: the
   * journal-line fixes and the test hosts have none. With the heading it places a composition scan ahead of the ship
   * (shared/scanLocate.ts, owner 2026-11-04).
   */
  altitudeM?: number | null;
  /** The nose's angle (degrees, negative down): read off the HUD (liveFix.ts), else the flight-path estimate. */
  pitchDeg?: number | null;
  /** The HUD's roll (degrees, the pitch boxes' tilt), when it was read off the HUD. */
  rollDeg?: number | null;
  /** True when `pitchDeg` was read off the HUD. */
  pitchFromHud?: boolean;
  /**
   * Kelvin at the commander's feet, or null when the game is not reporting it.
   *
   * A body's `SurfaceTemperature` is one number for a whole planet, and the journal offers nothing
   * finer — a pole on a 180 K world is far colder than its equator, and every profile built so far
   * has treated the two as the same place. `Status.json` reports the local value while on foot, and
   * a `ScanOrganic` is by definition made on foot, so the scan is the one moment the real condition
   * can be read. It is never recoverable afterwards: `Status.json` is a live file, not a log.
   */
  temperatureK: number | null;
  /** Earth **g** at the commander's feet — already the profiles' unit, unlike the journal's m/s². */
  gravityG: number | null;
};

function pickFinite(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return null;
}

/** Haversine great-circle distance on a sphere of radius R (metres). Inputs in degrees. */
export function greatCircleDistanceMeters(
  lat1Deg: number,
  lon1Deg: number,
  lat2Deg: number,
  lon2Deg: number,
  radiusM: number,
): number {
  if (!(radiusM > 0 && Number.isFinite(radiusM))) return 0;
  const torad = Math.PI / 180;
  const φ1 = lat1Deg * torad;
  const φ2 = lat2Deg * torad;
  const Δφ = (lat2Deg - lat1Deg) * torad;
  const Δλ = (lon2Deg - lon1Deg) * torad;
  const sΔφ = Math.sin(Δφ / 2);
  const sΔλ = Math.sin(Δλ / 2);
  const a = sΔφ * sΔφ + Math.cos(φ1) * Math.cos(φ2) * sΔλ * sΔλ;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return radiusM * c;
}

/**
 * Some `ScanOrganic` lines include the same lat/lon/radius as `Status.json` when the fix was not readable at ingest.
 */
export function parseScanOrganicLineFootFix(line: JournalLine): FootTravelFix | null {
  const o = line as Record<string, unknown>;
  const lat = pickFinite(o, ["Latitude", "latitude"]);
  const lon = pickFinite(o, ["Longitude", "longitude"]);
  const radius = pickFinite(o, ["PlanetRadius", "planetRadius"]);
  if (lat == null || lon == null || radius == null) return null;
  if (!(radius > 0)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const bnRaw = o.BodyName;
  const bodyName = typeof bnRaw === "string" && bnRaw.trim() ? bnRaw.trim() : null;
  const heading = pickFinite(o, ["Heading", "heading"]);
  // A journal line carries no local temperature or gravity; only `Status.json` ever has them.
  return {
    latDeg: lat,
    lonDeg: lon,
    planetRadiusM: radius,
    bodyName,
    headingDeg: heading,
    temperatureK: null,
    gravityG: null,
  };
}

/** Prefer live `Status.json` parse; fall back to coordinates on the journal line. */
export function resolveFootFixForOrganicLine(
  statusFix: FootTravelFix | null,
  line: JournalLine,
): FootTravelFix | null {
  if (
    statusFix &&
    statusFix.planetRadiusM > 0 &&
    Number.isFinite(statusFix.latDeg) &&
    Number.isFinite(statusFix.lonDeg)
  ) {
    return statusFix;
  }
  return parseScanOrganicLineFootFix(line);
}

/**
 * Why a read produced no fix — which is two very different facts wearing one `null`.
 *
 * `off-surface` is news: the commander is in a ship, in supercruise, anywhere without a latitude.
 * `unreadable` is not news at all: the file was caught half-written, which happens constantly now
 * that it is read on every write plus a 100 ms poll. Treating the second as the first blanked the
 * radar and made the "far enough now" cue fire again on the next good read, over and over.
 */
export type FootFixRead =
  { kind: "fix"; fix: FootTravelFix } | { kind: "off-surface" } | { kind: "unreadable" };

export type StatusJson = Record<string, unknown>;

/**
 * `Status.json` parsed once, for every reader below (the live tick parsed it three times, review 2026-11-07 §2.5); null
 * for a torn read (Elite rewrites this file in place; catching it mid-write is expected, not an error) or anything but
 * an object.
 */
export function parseStatusJson(rawText: string): StatusJson | null {
  let j: unknown;
  try {
    j = JSON.parse(rawText);
  } catch {
    return null;
  }
  return j && typeof j === "object" ? (j as StatusJson) : null;
}

export function readStatusJsonFootFixText(rawText: string): FootFixRead {
  return statusFootFix(parseStatusJson(rawText));
}

/** {@link readStatusJsonFootFixText} on a parsed file (null: it could not be parsed). */
export function statusFootFix(o: StatusJson | null): FootFixRead {
  if (!o) return { kind: "unreadable" };
  const fix = footFixFromParsed(o);
  return fix ? { kind: "fix", fix } : { kind: "off-surface" };
}

/** The original shape, for callers that genuinely do not care why. */
export function parseStatusJsonFootFix(rawText: string): FootTravelFix | null {
  const r = readStatusJsonFootFixText(rawText);
  return r.kind === "fix" ? r.fix : null;
}

function footFixFromParsed(o: Record<string, unknown>): FootTravelFix | null {
  const lat = pickFinite(o, ["Latitude", "latitude"]);
  const lon = pickFinite(o, ["Longitude", "longitude"]);
  const radius = pickFinite(o, ["PlanetRadius", "planetRadius"]);
  if (lat == null || lon == null || radius == null) return null;
  if (!(radius > 0)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const bnRaw = o.BodyName;
  const bodyName = typeof bnRaw === "string" && bnRaw.trim() ? bnRaw.trim() : null;
  const heading = pickFinite(o, ["Heading", "heading"]);
  /*
    Flags bit 29 (AltitudeFromAverageRadius): the game then gives the altitude above the planet's average radius, not
    above the ground. The owner's scans read 2 m, then 2,066 m seven seconds later over terrain 2 km above average; taken
    as height above ground it put the screen marker 80 deg below the nose (2026-11-04). Then the altitude is not known.
  */
  const flags = pickFinite(o, ["Flags"]);
  const fromAverage = flags != null && Math.floor(flags / 0x20000000) % 2 === 1;
  return {
    latDeg: lat,
    lonDeg: lon,
    planetRadiusM: radius,
    bodyName,
    headingDeg: heading,
    altitudeM: fromAverage ? null : pickFinite(o, ["Altitude", "altitude"]),
    temperatureK: pickFinite(o, ["Temperature", "temperature"]),
    gravityG: pickFinite(o, ["Gravity", "gravity"]),
  };
}

/**
 * `Status.json` `Destination` — the body the commander has targeted, which the game keeps set
 * while they are still standing on the previous one. The HUD uses it to show the candidates for
 * where they are going next rather than where they are.
 */
export type StatusDestination = { systemAddress: number; bodyId: number; name: string };

export function parseStatusJsonDestination(rawText: string): StatusDestination | null {
  const o = parseStatusJson(rawText);
  return o ? statusDestination(o) : null;
}

export function statusDestination(status: StatusJson): StatusDestination | null {
  const dest = status.Destination;
  if (!dest || typeof dest !== "object") return null;
  const o = dest as Record<string, unknown>;
  const systemAddress = pickFinite(o, ["System", "system"]);
  const bodyId = pickFinite(o, ["Body", "body"]);
  const nameRaw = o.Name;
  const name = typeof nameRaw === "string" && nameRaw.trim() ? nameRaw.trim() : "";
  if (systemAddress == null || bodyId == null || !name) return null;
  return { systemAddress, bodyId, name };
}

export type StatusJsonFuelTons = { fuelMain: number; fuelReserve: number; cargo?: number };

/** `Status.json` `Fuel.FuelMain` / `Fuel.FuelReservoir` (tonnes). */
export function parseStatusJsonFuel(rawText: string): StatusJsonFuelTons | null {
  const o = parseStatusJson(rawText);
  return o ? statusFuel(o) : null;
}

export function statusFuel(o: StatusJson): StatusJsonFuelTons | null {
  const fuelRaw = o.Fuel ?? o.fuel;
  if (!fuelRaw || typeof fuelRaw !== "object") return null;
  const fuel = fuelRaw as Record<string, unknown>;
  const main = fuel.FuelMain ?? fuel.fuelMain;
  const res = fuel.FuelReservoir ?? fuel.fuelReservoir;
  if (typeof main !== "number" || typeof res !== "number") return null;
  if (!Number.isFinite(main) || !Number.isFinite(res)) return null;
  if (main < 0 || res < 0) return null;
  const cargo = o.Cargo ?? o.cargo;
  return {
    fuelMain: main,
    fuelReserve: res,
    ...(typeof cargo === "number" && Number.isFinite(cargo) && cargo >= 0 ? { cargo } : {}),
  };
}
