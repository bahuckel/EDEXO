/**
 * One body's details for the Scan route's side panel (owner 2026-12-23: "same sidebar as the system map"): exactly what
 * the System map says of it, for whichever system the route shows, not only the one in view.
 */
import type { BodyExoState, RemoteSystemRecord, SystemMapBodyDetailDTO } from "../shared/types.js";
import type { GameStateStore } from "./gameState.js";
import { getProjectRoot } from "./paths.js";
import { remoteBodyStates, withRemoteSystem } from "./remoteSystems.js";
import { loadSpatialCatalogue } from "./spatialCatalogue.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "./speciesDb.js";
import { buildSystemMapSnapshot, explorationRecordsForSystem } from "./systemMap.js";
import { starRoles } from "./systemMapParts.js";

/**
 * `others`: Spansh's or EDEXO-API's record of the system, for the bodies his scans lack and their biology, as the route
 * itself has them (scanRouteView.ts journalScanRoute). Null where nothing is known of the body.
 */
export function scanRouteBodyDetail(
  store: GameStateStore,
  addr: number,
  bodyId: number,
  others: RemoteSystemRecord | null,
): SystemMapBodyDetailDTO | null {
  const own = new Set(explorationRecordsForSystem(store, addr).filter((r) => !r.edsmHydrated).map((r) => r.bodyId));
  const theirs = new Map<string, BodyExoState>();
  for (const b of others ? remoteBodyStates(others) : []) if (!own.has(b.bodyId)) theirs.set(b.key, b);
  const build = () =>
    buildSystemMapSnapshot(store, addr, getCachedSpeciesDatabase(), starRoles(), getCachedPrices(), loadSpatialCatalogue(getProjectRoot()), undefined, theirs);
  const map = others ? withRemoteSystem(store, others, build) : build();
  return map?.detailsByBodyId[String(bodyId)] ?? null;
}
