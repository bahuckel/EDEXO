/*
  The colonize store's saved state (colonizeStore.ts): reading `edexo-colonize-state.json` with its older versions, and
  what is written back. Moved out of ColonizeStore unchanged (1.4.4 class refactor); the class keeps one-line methods
  that call these.
*/
import { normalizeConstructionProgress } from "../../shared/colonize/constructionProgress";
import type { Purchase } from "../../shared/colonize/creditsByWeek";
import { migrateJournalShopRecord, type JournalShopRecord } from "../../shared/colonize/journalShopHistory";
import { emptyDepot, type DepotInternal, type ResourceInternal } from "./depotState";
import { emptyCarrierStock, type CarrierStock } from "../../shared/colonize/carrierStock";
import { backupUnreadableJson, readJsonKeepingCorrupt } from "./jsonFs";
import type { ColonizeStore } from "./colonizeStore";

type StateFileV1 = {
  v: 1;
  depots: Record<string, DepotInternal>;
};

type StateFileV2 = {
  v: 2;
  depots: Record<string, DepotInternal>;
};

export type StateFileV3 = {
  v: 3;
  depots: Record<string, DepotInternal>;
  journalShops?: Record<string, JournalShopRecord>;
  /** Bought at shops since forgotten (`JournalState.pastPurchases`); a file without it has none. */
  pastPurchases?: Purchase[];
  /** The journal folder whose whole history was read once for construction sites (`scanJournalHistory`). */
  historyScannedDir?: string;
  /** Which version of that read it was: a newer build that reads more events reads the history once more. */
  historyScannedVersion?: number;
  /** Where the last 7-day read began (ms): the journals from there up to the next window are read at the next start. */
  windowReadFromMs?: number;
  /** His own carriers, confirmed and with what the journal saw them carry (they outlive the 7-day window). */
  carriers?: Record<string, CarrierStock>;
  confirmedCarrierIds?: string[];
  carrierTransferKeys?: string[];
};

/** Transfers remembered so none is counted twice; the oldest go first past this (years of hauling fit). */
const CARRIER_TRANSFER_KEYS_MAX = 50_000;

export function migrateDepot(raw: unknown): DepotInternal {
  const d = raw as DepotInternal & { progressHistory?: unknown; contributionProgressHistory?: unknown };
  const mid = typeof d.marketId === "string" ? d.marketId : String(d.marketId ?? "");
  const base = emptyDepot(mid || "0");
  // Up to 1.4.8 every site also kept up to 240 progress samples twice, which nothing read: left out as it loads.
  const { progressHistory: _p, contributionProgressHistory: _c, ...rest } = d;
  const progress =
    typeof d.progress === "number" && Number.isFinite(d.progress)
      ? normalizeConstructionProgress(d.progress)
      : null;
  const resources = Array.isArray(d.resources)
    ? d.resources.map((r) => {
        const row = r as ResourceInternal;
        return {
          name: typeof row.name === "string" ? row.name : "",
          nameLocalised: typeof row.nameLocalised === "string" ? row.nameLocalised : "",
          required:
            typeof row.required === "number" && Number.isFinite(row.required)
              ? Math.max(0, row.required)
              : 0,
          provided:
            typeof row.provided === "number" && Number.isFinite(row.provided)
              ? Math.max(0, row.provided)
              : 0,
          payment: typeof row.payment === "number" && Number.isFinite(row.payment) ? row.payment : 0,
        };
      })
    : [];
  return {
    ...base,
    ...rest,
    marketId: mid || base.marketId,
    progress,
    engaged: Boolean(d.engaged),
    userArchived: Boolean(d.userArchived),
    resources,
    contributions: Array.isArray(d.contributions) ? d.contributions : [],
    ledger: Array.isArray(d.ledger)
      ? d.ledger.filter(
          (e): e is { at: string; commodityId: string; tons: number } =>
            !!e && typeof e.at === "string" && typeof e.commodityId === "string" && typeof e.tons === "number",
        )
      : undefined,
  };
}

/**
 * Older versions only set `engaged` from Docked (orbital pattern) or Contribution — not from
 * `ColonisationConstructionDepot`, so construction telemetry could sit in state invisible to the UI.
 */
export function reEngageDepotsWithConstructionData(s: ColonizeStore): void {
  for (const d of Object.values(s.journal.depots)) {
    if (d.engaged) continue;
    const hinted =
      d.resources.length > 0 ||
      d.progress != null ||
      d.complete ||
      d.failed ||
      Boolean(d.constructionSiteLabel?.trim());
    if (hinted) d.engaged = true;
  }
}

export function loadCarriersFromState(s: ColonizeStore, raw: StateFileV3): void {
  const carriers = raw.carriers && typeof raw.carriers === "object" ? raw.carriers : {};
  for (const [id, c] of Object.entries(carriers)) {
    if (!c || typeof c !== "object" || typeof c.carrierId !== "string") continue;
    s.journal.carriers[id] = {
      ...emptyCarrierStock(id),
      ...c,
      tonsByCommodity: { ...(c.tonsByCommodity ?? {}) },
      labels: { ...(c.labels ?? {}) },
    };
  }
  for (const id of Array.isArray(raw.confirmedCarrierIds) ? raw.confirmedCarrierIds : []) {
    if (typeof id === "string" && s.journal.carriers[id]) s.journal.confirmedCarrierIds.add(id);
  }
  for (const k of Array.isArray(raw.carrierTransferKeys) ? raw.carrierTransferKeys : []) {
    if (typeof k === "string") s.journal.carrierTransferKeys.add(k);
  }
}

export function loadJournalShopsFromState(s: ColonizeStore, raw: Record<string, unknown>): void {
  s.journal.journalShops.clear();
  const shopsRaw = raw.journalShops;
  if (!shopsRaw || typeof shopsRaw !== "object") return;
  const loaded = new Map<string, JournalShopRecord>();
  for (const val of Object.values(shopsRaw as Record<string, unknown>)) {
    const rec = migrateJournalShopRecord(val);
    if (rec) loaded.set(rec.marketId, rec);
  }
  // Apply the same caps as persist so legacy oversized state files shrink on first run.
  for (const rec of Object.values(compactJournalShopsForPersist(loaded))) {
    s.journal.journalShops.set(rec.marketId, rec);
  }
}

function loadPastPurchases(raw: unknown): Purchase[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (p): p is Purchase => !!p && typeof p.commodityId === "string" && typeof p.buyPrice === "number" && typeof p.boughtAt === "string",
  );
}

/** Before the shops are forgotten: their purchases go to `pastPurchases`, each once however often that happens. */
export function keepPurchasesOfShops(s: ColonizeStore): void {
  const past = s.journal.pastPurchases;
  const keyOf = (p: Purchase) => `${p.boughtAt}|${p.commodityId}|${p.buyPrice}`;
  const known = new Set(past.map(keyOf));
  for (const shop of s.journal.journalShops.values()) {
    for (const { commodityId, buyPrice, boughtAt } of shop.purchases) {
      const p = { commodityId, buyPrice, boughtAt };
      if (buyPrice == null || known.has(keyOf(p))) continue;
      known.add(keyOf(p));
      past.push(p);
    }
  }
}

export async function load(s: ColonizeStore): Promise<void> {
  const { value: raw, corrupt } = await readJsonKeepingCorrupt<StateFileV3 | StateFileV2 | StateFileV1 | null>(
    s.statePath,
    null,
  );
  if (corrupt) {
    s.lastError =
      "Saved state could not be read. A copy was kept next to it; construction progress will rebuild from your journals.";
  }
  s.journal.pastPurchases = loadPastPurchases((raw as StateFileV3 | null)?.pastPurchases);
  if (!raw || typeof raw !== "object") {
    s.journal.depots = {};
    s.journal.journalShops.clear();
    return;
  }
  const v = (raw as { v?: unknown }).v;
  const depotsRaw = (raw as { depots?: unknown }).depots;
  if (v === 1 || v === 2 || v === 3) {
    if (depotsRaw && typeof depotsRaw === "object") {
      const next: Record<string, DepotInternal> = {};
      for (const [k, val] of Object.entries(depotsRaw as Record<string, unknown>)) {
        next[k] = s.migrateDepot(val);
        if (v === 1) next[k]!.engaged = false;
      }
      s.journal.depots = next;
      s.reEngageDepotsWithConstructionData();
    } else {
      s.journal.depots = {};
    }
    if (v === 3) s.loadJournalShopsFromState(raw as Record<string, unknown>);
    else s.journal.journalShops.clear();
    const scanned = (raw as { historyScannedDir?: unknown }).historyScannedDir;
    s.historyScannedDir = typeof scanned === "string" ? scanned : null;
    const version = (raw as { historyScannedVersion?: unknown }).historyScannedVersion;
    s.historyScannedVersion = typeof version === "number" ? version : s.historyScannedDir ? 1 : 0;
    const from = (raw as { windowReadFromMs?: unknown }).windowReadFromMs;
    s.windowReadFromMs = typeof from === "number" && Number.isFinite(from) ? from : null;
    s.loadCarriersFromState(raw as StateFileV3);
  } else {
    /**
     * A version this build does not understand — most likely a newer one after a downgrade.
     * The next persist would overwrite it, so keep a copy before starting empty.
     */
    void backupUnreadableJson(
      s.statePath,
      typeof v === "number" || typeof v === "string" ? v : "unknown",
    );
    s.lastError =
      "Saved state was written by a different version and could not be read. A copy was kept next to it; construction progress will rebuild from your journals.";
    s.journal.depots = {};
    s.journal.journalShops.clear();
  }
  s.journal.mutationGen++;
}

/** What `persistState` writes. */
export function statePayload(s: ColonizeStore): StateFileV3 {
  const journalShops = compactJournalShopsForPersist(s.journal.journalShops);
  const payload: StateFileV3 = {
    v: 3,
    depots: s.journal.depots,
    journalShops,
    ...(s.journal.pastPurchases.length ? { pastPurchases: s.journal.pastPurchases } : {}),
    ...(s.historyScannedDir ? { historyScannedDir: s.historyScannedDir, historyScannedVersion: s.historyScannedVersion } : {}),
    ...(s.windowReadFromMs != null ? { windowReadFromMs: s.windowReadFromMs } : {}),
    carriers: s.journal.carriers,
    confirmedCarrierIds: [...s.journal.confirmedCarrierIds],
    carrierTransferKeys: [...s.journal.carrierTransferKeys].slice(-CARRIER_TRANSFER_KEYS_MAX),
  };
  return payload;
}

/** Keep this many shops without purchases (most recent first); shops with purchases always stay. */
const PERSIST_SHOPS_MAX = 60;
/** Cap stale full market catalogs per shop; purchase rows are never pruned. */
const PERSIST_MARKET_ITEMS_MAX = 150;

function capShopRecord(rec: JournalShopRecord): JournalShopRecord {
  const items = rec.marketItems ?? [];
  if (items.length <= PERSIST_MARKET_ITEMS_MAX) return rec;
  return { ...rec, marketItems: items.slice(0, PERSIST_MARKET_ITEMS_MAX) };
}

function compactJournalShopsForPersist(
  shops: Map<string, JournalShopRecord>,
): Record<string, JournalShopRecord> {
  const recs = [...shops.values()];
  const withPurchases = recs.filter((r) => r.purchases.length > 0);
  const withoutPurchases = recs
    .filter((r) => r.purchases.length === 0)
    .sort((a, b) => Date.parse(b.visitedAt) - Date.parse(a.visitedAt))
    .slice(0, PERSIST_SHOPS_MAX);
  const out: Record<string, JournalShopRecord> = {};
  for (const rec of [...withPurchases, ...withoutPurchases]) {
    out[rec.marketId] = capShopRecord(rec);
  }
  return out;
}
