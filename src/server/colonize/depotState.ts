import { commodityMergeBucket } from "../../shared/colonize/commodityKey";
import type { ContributionRecord, DepotSnapshot, ResourceRow } from "../../shared/colonize/types";

/**
 * One construction site as the store holds it, plus the bookkeeping the snapshot does not carry.
 *
 * Extracted from ColonizeStore so these can be exercised without an Electron app object; the
 * replay-idempotence rules in particular are worth testing directly.
 */
export type ResourceInternal = ResourceRow;

export type DepotInternal = {
  marketId: string;
  starSystem: string | null;
  systemAddress: number | null;
  stationName: string | null;
  constructionSiteLabel: string | null;
  progress: number | null;
  complete: boolean;
  failed: boolean;
  lastTimestamp: string | null;
  resources: ResourceInternal[];
  contributions: ContributionRecord[];
  /** You docked at this orbital construction and/or contributed here — hide “random” market-only depots. */
  engaged: boolean;
  /** User hid this project — listed under Archived until restored. */
  userArchived: boolean;
  /**
   * Each of your deliveries here, as the journal wrote it (discuss item 33, owner 2026-10-23: credits per system by
   * week). `contributions` keeps only running totals; this keeps when. Filled from the whole history once.
   */
  ledger?: ContributionLedgerEntry[];
};

export type ContributionLedgerEntry = { at: string; commodityId: string; tons: number };

export function emptyDepot(marketId: string): DepotInternal {
  return {
    marketId,
    starSystem: null,
    systemAddress: null,
    stationName: null,
    constructionSiteLabel: null,
    progress: null,
    complete: false,
    failed: false,
    lastTimestamp: null,
    resources: [],
    contributions: [],
    engaged: false,
    userArchived: false,
  };
}

export function internalToSnapshot(d: DepotInternal): DepotSnapshot {
  return {
    marketId: d.marketId,
    starSystem: d.starSystem,
    systemAddress: d.systemAddress,
    stationName: d.stationName,
    constructionSiteLabel: d.constructionSiteLabel,
    progress: d.progress,
    complete: d.complete,
    failed: d.failed,
    lastTimestamp: d.lastTimestamp,
    resources: d.resources.map((r) => ({ ...r })),
    contributions: d.contributions.map((c) => ({ ...c })),
  };
}

export function recordContribution(
  d: DepotInternal,
  name: string,
  nameLocalised: string,
  amount: number,
  timestamp: string | null,
): void {
  const bucket = commodityMergeBucket(name) || commodityMergeBucket(nameLocalised);
  if (!bucket || amount <= 0) return;
  // The ledger keeps every delivery once, whatever order the history and the week's replay bring them in.
  if (timestamp) {
    const ledger = (d.ledger ??= []);
    if (!ledger.some((e) => e.at === timestamp && e.commodityId === bucket && e.tons === amount)) {
      ledger.push({ at: timestamp, commodityId: bucket, tons: amount });
    }
  }
  let cur = d.contributions.find((c) => c.commodityId === bucket);
  /**
   * `totalTons` is a running sum, so a replayed event must not be added twice.
   * Anything at or before the newest timestamp already recorded for this commodity
   * has been counted in an earlier session (or earlier in this replay).
   */
  if (cur && timestamp && cur.lastTimestamp && timestamp <= cur.lastTimestamp) return;
  if (!cur) {
    cur = {
      commodityId: bucket,
      name: name || nameLocalised,
      nameLocalised: nameLocalised || name,
      totalTons: 0,
      lastTimestamp: timestamp,
    };
    d.contributions.push(cur);
  }
  cur.totalTons += amount;
  if (timestamp) cur.lastTimestamp = timestamp;
}

export function isDepotCompleted(d: DepotInternal): boolean {
  if (d.complete || d.failed) return true;
  if (d.progress != null && d.progress >= 1) return true;
  return false;
}

export function sortDepotSnapshots(rows: DepotSnapshot[]): DepotSnapshot[] {
  return [...rows].sort((a, b) => (b.lastTimestamp ?? "").localeCompare(a.lastTimestamp ?? ""));
}
