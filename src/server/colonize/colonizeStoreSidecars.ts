/*
  The colonize store's sidecar files (colonizeStore.ts): `Cargo.json` and `Market.json` in the journal folder, watched
  and read again after a short wait when they change or a journal event asks. Moved out of ColonizeStore unchanged
  (1.4.4 class refactor); the class keeps one-line methods that call these.
*/
import { promises as fs, watchFile, unwatchFile } from "node:fs";
import path from "node:path";
import type { DockMarketBrief } from "../../shared/colonize/types";
import { isConstructionDepotStation } from "../../shared/colonize/constructionDepot";
import { applyMarketJsonToJournalShop } from "../../shared/colonize/journalShopHistory";
import { engagedDepotRefs, replaceShipCargo } from "./journalEvents";
import { parseMarketId } from "../../shared/colonize/marketId";
import type { ColonizeStore } from "./colonizeStore";

export function scheduleCargoResyncFromDisk(s: ColonizeStore): void {
  if (s.cargoResyncTimer) clearTimeout(s.cargoResyncTimer);
  s.cargoResyncTimer = setTimeout(() => {
    s.cargoResyncTimer = null;
    void s.loadShipCargoFromDisk();
  }, 400);
}

export async function loadShipCargoFromDisk(s: ColonizeStore): Promise<void> {
  const p = path.join(s.getJournalDir(), "Cargo.json");
  try {
    const raw = await fs.readFile(p, "utf8");
    const j = JSON.parse(raw) as Record<string, unknown>;
    // In the SRV the file holds the SRV's own hold: the ship's stays as it was.
    if (j.event === "Cargo" && j.Vessel === "Ship" && Array.isArray(j.Inventory)) {
      const cap = typeof j.Capacity === "number" ? j.Capacity : null;
      if (
        replaceShipCargo(
          s.journal,
          j.Inventory,
          typeof j.timestamp === "string" ? j.timestamp : null,
          cap,
        )
      ) {
        s.bumpVolatile();
      }
    }
    return;
  } catch (e) {
    // Half written or busy: read again on its next change. Only a file that is not there empties the hold.
    if ((e as NodeJS.ErrnoException)?.code !== "ENOENT") return;
  }
  if (s.journal.shipCargoByName.size > 0) {
    s.journal.shipCargoByName = new Map();
    s.journal.shipCargoTimestamp = null;
    s.bumpVolatile();
  }
}

export function scheduleMarketResyncFromDisk(s: ColonizeStore): void {
  if (s.marketResyncTimer) clearTimeout(s.marketResyncTimer);
  s.marketResyncTimer = setTimeout(() => {
    s.marketResyncTimer = null;
    void s.loadMarketFromDisk();
  }, 400);
}

export async function loadMarketFromDisk(s: ColonizeStore): Promise<void> {
  const p = path.join(s.getJournalDir(), "Market.json");
  let raw: string;
  let sig: string;
  try {
    const st = await fs.stat(p);
    sig = `${st.mtimeMs}:${st.size}`;
    /**
     * PERF-M10. Opening a market fires the journal `Market` event AND changes `Market.json`,
     * which the file watcher sees up to 1.5 s later — outside the 400 ms debounce, so the same
     * file was parsed twice. A file that has not changed since the last good parse is skipped.
     */
    if (sig === s.marketFileSig) return;
    raw = await fs.readFile(p, "utf8");
  } catch {
    s.marketFileSig = null;
    if (s.journal.dockMarket) {
      s.journal.dockMarket = null;
      s.bumpVolatile();
    }
    return;
  }
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    /** Caught mid-write: leave the signature unset so the finished file is read. */
    return;
  }
  s.marketFileSig = sig;
  if (j.event !== "Market") return;
  const stationName = typeof j.StationName === "string" ? j.StationName : "—";
  const starSystem = typeof j.StarSystem === "string" ? j.StarSystem : "—";
  const ts = typeof j.timestamp === "string" ? j.timestamp : null;
  const marketId = parseMarketId(j.MarketID);
  const items = j.Items;
  const rowCount = Array.isArray(items) ? items.length : 0;
  const next: DockMarketBrief = { marketId, stationName, starSystem, timestamp: ts, rowCount };
  const prev = s.journal.dockMarket;
  const briefUnchanged =
    prev &&
    prev.marketId === next.marketId &&
    prev.timestamp === next.timestamp &&
    prev.rowCount === next.rowCount &&
    prev.stationName === next.stationName;
  if (!briefUnchanged) s.journal.dockMarket = next;

  const engagedDepots = engagedDepotRefs(s.journal);
  let itemsSaved = false;
  if (
    marketId &&
    stationName !== "—" &&
    starSystem !== "—" &&
    !isConstructionDepotStation(engagedDepots, {
      marketId,
      systemName: starSystem,
      stationName,
    })
  ) {
    itemsSaved = applyMarketJsonToJournalShop(s.journal.journalShops, j);
  }

  if (itemsSaved) s.bump();
  else if (!briefUnchanged) s.bumpVolatile();
}

export function startCargoWatch(s: ColonizeStore): void {
  s.stopCargoWatch();
  const p = path.join(s.getJournalDir(), "Cargo.json");
  s.cargoWatchPath = p;
  try {
    watchFile(p, { interval: 1500 }, s.cargoWatchListener);
  } catch {
    s.cargoWatchPath = null;
  }
}

export function stopCargoWatch(s: ColonizeStore): void {
  if (!s.cargoWatchPath) return;
  try {
    unwatchFile(s.cargoWatchPath, s.cargoWatchListener);
  } catch {
    /* */
  }
  s.cargoWatchPath = null;
}

export function startMarketWatch(s: ColonizeStore): void {
  s.stopMarketWatch();
  const p = path.join(s.getJournalDir(), "Market.json");
  s.marketWatchPath = p;
  try {
    watchFile(p, { interval: 1500 }, s.marketWatchListener);
  } catch {
    s.marketWatchPath = null;
  }
  void s.loadMarketFromDisk();
}

export function stopMarketWatch(s: ColonizeStore): void {
  if (!s.marketWatchPath) return;
  try {
    unwatchFile(s.marketWatchPath, s.marketWatchListener);
  } catch {
    /* */
  }
  s.marketWatchPath = null;
}
