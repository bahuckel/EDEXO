/**
 * What his own scans say of one system as a whole, live and sold together: its main star, its arrival star, the helium
 * its gas giants read. Lists of thousands of systems ask for these, so they are worked out in one look at the system's
 * rows and kept while all of them are sold (packedSoldScans.ts `fact`).
 */
import type { ExplorationScanRecord } from "../shared/types.js";
import type { ArrivalStarScan } from "../shared/stellarClass.js";
import { mainStarRecord } from "../shared/mainStar.js";
import { systemHeliumOf } from "./boxelHelium.js";
import { explorationRecordIsStellar } from "./explorationStellar.js";
import type { GameStateStore } from "./gameState.js";

interface SystemScanFacts {
  mainStarType: string | null;
  arrival: ArrivalStarScan | null;
  helium: number | null;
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

const factsOf = (rows: readonly ExplorationScanRecord[]): SystemScanFacts => ({
  mainStarType: mainStarRecord(rows)?.starType ?? null,
  arrival: arrivalOf(rows),
  helium: systemHeliumOf(rows),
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
