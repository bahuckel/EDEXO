/**
 * What his own scans say of one system as a whole, live and sold together: its main star, its arrival star, the helium
 * its gas giants read, how many bodies he scanned. Lists of thousands of systems ask for these, so they are worked out in
 * one look at the system's rows and kept while all of them are sold (packedSoldScans.ts `fact`).
 */
import type { ExplorationScanRecord } from "../shared/types.js";
import type { ArrivalStarScan } from "../shared/stellarClass.js";
import { mainStarRecord } from "../shared/mainStar.js";
import { systemHeliumOf } from "./boxelHelium.js";
import { explorationRecordIsStellar } from "./explorationStellar.js";
import type { GameStateStore } from "./gameState.js";

/** The stars and planets he scanned in one system, counted. */
export interface ScannedBodies {
  /** Stars and planets. */
  scanned: number;
  planets: number;
  gasGiant: boolean;
  heliumRich: boolean;
}

interface SystemScanFacts {
  mainStarType: string | null;
  arrival: ArrivalStarScan | null;
  helium: number | null;
  bodies: ScannedBodies;
}

type Store = Pick<GameStateStore, "scanFact">;

function arrivalOf(rows: readonly ExplorationScanRecord[]): ArrivalStarScan | null {
  const stars = rows.filter((r) => !r.isSynthetic && explorationRecordIsStellar(r) && !!r.starType?.trim());
  const main = stars.find((r) => r.bodyId === 0) ?? stars.find((r) => !((r.distanceFromArrivalLs ?? 0) > 0));
  if (!main || !(main.stellarMass! > 0) || !(main.surfaceTemperature! > 0)) return null;
  return {
    starType: main.starType!.trim(),
    stellarMass: main.stellarMass!,
    temperature: main.surfaceTemperature!,
    ...(main.ageMy != null && main.ageMy >= 0 ? { age: main.ageMy } : {}),
  };
}

/**
 * The stars and planets among a system's rows, each body once: the first of its rows counts, so the live ones go first.
 * Belts, barycentres and stand-ins are no bodies.
 */
export function* starsAndPlanets(rows: readonly ExplorationScanRecord[]): Generator<{ row: ExplorationScanRecord; star?: string; planet?: string }> {
  const seen = new Set<number>();
  for (const row of rows) {
    if (seen.has(row.bodyId)) continue;
    seen.add(row.bodyId);
    if (row.isSynthetic || row.isBarycentreJournal) continue;
    const star = explorationRecordIsStellar(row) ? row.starType?.trim() : undefined;
    const planet = star ? undefined : row.planetClass?.trim();
    if (star) yield { row, star };
    else if (planet) yield { row, planet };
  }
}

function bodiesOf(rows: readonly ExplorationScanRecord[]): ScannedBodies {
  const out: ScannedBodies = { scanned: 0, planets: 0, gasGiant: false, heliumRich: false };
  for (const { planet } of starsAndPlanets(rows)) {
    out.scanned++;
    if (!planet) continue;
    out.planets++;
    if (/gas giant/i.test(planet)) out.gasGiant = true;
    if (/^helium rich gas giant$/i.test(planet)) out.heliumRich = true;
  }
  return out;
}

const factsOf = (rows: readonly ExplorationScanRecord[]): SystemScanFacts => ({
  mainStarType: mainStarRecord(rows)?.starType ?? null,
  arrival: arrivalOf(rows),
  helium: systemHeliumOf(rows),
  bodies: bodiesOf(rows),
});

const facts = (store: Store, systemAddress: number): SystemScanFacts => store.scanFact(systemAddress, "system", factsOf);

/** The arrival star's type (distance 0), else the lowest-numbered star scanned (shared/mainStar.ts). */
export const mainStarTypeIn = (store: Store, systemAddress: number): string | null => facts(store, systemAddress).mainStarType;

/** The helium his scans of the system's gas giants read (boxelHelium.ts `systemHeliumOf`). */
export const heliumIn = (store: Store, systemAddress: number): number | null => facts(store, systemAddress).helium;

/**
 * The arrival star of a flown system as he scanned it, for the star predictions' own check (server/boxelStars.ts);
 * null when the journals hold no scan of it with its class, mass and temperature.
 */
export const arrivalStarScan = (store: Store, systemAddress: number): ArrivalStarScan | null => facts(store, systemAddress).arrival;

/** How many stars and planets he scanned in the system, and which gas giants are among them. */
export const scannedBodiesIn = (store: Store, systemAddress: number): ScannedBodies => facts(store, systemAddress).bodies;
