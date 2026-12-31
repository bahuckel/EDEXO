/**
 * The Scan route of a system, for its screen and for the bodies' "Scan route" order (bodyOrder.ts): from the journals
 * where they have the system, else from the look-up (one fetch at a time).
 */
import type { HttpServerOptions } from "./httpServerTypes.js";
import type { ScanRouteDTO } from "../shared/dto/routeSystem.js";
import { createNetlogPosition } from "./netlogPosition.js";
import { createRouteSystemValues } from "./routeSystemValues.js";
import { scanDoneHere, scanWorkModel } from "./scanPace.js";
import { journalScanRoute, spanshScanRoute } from "./scanRouteView.js";
import { scanRouteShip } from "./shipInSystem.js";
import { explorationRecordsForSystem } from "./systemMap.js";

export interface ScanRouteAsk {
  addr: number;
  name: string;
  minDssCr: number;
  bioMinCr: number;
  codexOn: boolean;
  /** Stops left out. */
  skip: ReadonlySet<number>;
}

export type ScanRoutes = ReturnType<typeof createScanRoutes>;

export function createScanRoutes(opts: Pick<HttpServerOptions, "getJournalStore" | "getJournalDir" | "giantColours">) {
  const values = createRouteSystemValues(() => opts.getJournalStore?.() ?? null);
  // The netlog switch: reads only while on.
  const netlog = createNetlogPosition();

  /** Null while the journals are not loaded. */
  async function plan({ addr, name, ...ask }: ScanRouteAsk): Promise<ScanRouteDTO | null> {
    const store = opts.getJournalStore?.() ?? null;
    if (!store) return null;
    // The minutes: his work times from his journals (scanPace.ts), and what he did here since arriving (his pace).
    const dir = opts.getJournalDir?.() ?? "";
    const work = scanWorkModel(dir);
    const done = addr === store.currentSystemAddress ? await scanDoneHere(dir, addr).catch(() => []) : undefined;
    const settings = { ...ask, work, done, giantColours: opts.giantColours };
    const now = Date.now();
    // The ship's body in the current system: the journal's, or the netlog's last near one when newer.
    const hereId = addr === store.currentSystemAddress ? scanRouteShip(store, netlog).atId : null;
    // His own system: the bodies others discovered fill in what his scans lack (Spansh's, cached for the session).
    const own = explorationRecordsForSystem(store, addr);
    if (own.length && own[0] !== store.remoteSystems.get(addr)?.records[0]) {
      const fetched = await values.system(addr, name).catch(() => null);
      const spansh = fetched && !("none" in fetched) && !("error" in fetched) ? fetched : null;
      const view = journalScanRoute(store, addr, name, settings, now, spansh, hereId);
      if (view) return view;
    }
    const sys = await values.system(addr, name);
    if ("none" in sys || "error" in sys) {
      const why = "none" in sys ? sys.none : sys.error;
      return {
        addr: String(addr), name, source: "spansh", state: "none" in sys ? "none" : "error", error: why, atMs: now, minDssCr: ask.minDssCr,
        bioMinCr: ask.bioMinCr, codexOn: ask.codexOn, totals: { scanCr: 0, mappedCr: 0, currentCr: null, codexNew: 0, codexFirst: 0 },
        startId: null, bodies: [], route: { order: [], totalLs: 0 }, bodyCount: { known: 0, total: null, missing: 0 }, routeDssCr: 0, routeBioCr: 0,
      };
    }
    return spanshScanRoute(store, sys, settings, now, hereId);
  }

  return { values, netlog, plan };
}
