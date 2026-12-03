import { creditsBySystem, type SystemCredits } from "../../shared/colonize/creditsByWeek";
import { commodityMergeBucket } from "../../shared/colonize/commodityKey";
import path from "node:path";
import type { ColonizeSnapshot, DepotSnapshot, OwnColony } from "../../shared/colonize/types";
import {
  applyShopDistanceLyToJournalRecords,
  journalShopsToShopHistory,
  type JournalShopRecord,
} from "../../shared/colonize/journalShopHistory";
import {
  emptyDepot,
  internalToSnapshot,
  isDepotCompleted,
  sortDepotSnapshots,
  type DepotInternal,
} from "./depotState";
import {
  applyJournalObject,
  createJournalState,
  ownedCarrierStocks,
  type JournalState,
} from "./journalEvents";
import type { JournalLineAt } from "../journalWatcher.js";
import type { JournalLine } from "../../shared/types.js";
import { writeJsonAtomic } from "./jsonFs";
// The saved state, the sidecar files and the journal reading are functions over the store in these modules (1.4.4 class
// refactor); the members they read are not `private` for that reason.
import * as stateFns from "./colonizeStoreState";
import type { StateFileV3 } from "./colonizeStoreState";
import * as sidecars from "./colonizeStoreSidecars";
import * as journalFns from "./colonizeStoreJournal";

/**
 * Optional prefix + player-chosen site name. When the commander renames the facility, the journal may keep
 * a prefix ("Ground Installation: …") or become a plain custom StationName; we still key by MarketID.
 */

const STATE_FILENAME = "edexo-colonize-state.json";

/** What the store takes from EDEXO instead of keeping its own settings (1.3.0: one folder, one EDSM key). */
export type ColonizeStoreDeps = {
  /** EDEXO's journal folder, read each time (the commander can change it in the launcher). */
  journalDir: () => string;
  /** EDEXO's EDSM API key (Options), for wing cargo; null when none is saved. */
  edsmApiKey: () => string | null;
  /** The commander name saved with that key: the key goes to EDSM only with this name (owner, 2026-10-24). */
  edsmCommanderName?: () => string | null;
  /** The systems the commander claimed, from EDEXO's journal store (shared/ownAssets.ts). */
  ownColonies?: () => OwnColony[];
};

export class ColonizeStore {
  /**
   * Everything a journal line can change. Held as a plain record so the reducers in
   * `journalEvents.ts` can be driven by a test with no Electron, no disk and no timers.
   */
  readonly journal: JournalState = createJournalState();
  readonly statePath: string;
  lastError: string | null = null;
  historyScannedDir: string | null = null;
  historyScannedVersion = 0;
  windowReadFromMs: number | null = null;
  private notify: (() => void) | null = null;
  /**
   * Following EDEXO's journal reading (journalTap.ts) instead of a tail of its own. `reached`: per file, the byte
   * up to which its lines were applied, by a window read, a catch-up or the live feed; a live line ending at or
   * before it was already applied and is skipped. `held`: live lines that came in while a read was running,
   * applied (or skipped) when it is done.
   */
  following: (() => void)[] = [];
  readonly reached = new Map<string, number>();
  held: { line: JournalLine; at: JournalLineAt }[] | null = null;
  /** A catch-up asked for by a live line from a file not read yet (applyLive); one at a time. */
  catchUpQueued = false;
  liveJournalPath: string | null = null;
  /** Last station economy string from Docked (for Supply archetype hint). */
  cargoWatchPath: string | null = null;
  marketWatchPath: string | null = null;
  cargoResyncTimer: ReturnType<typeof setTimeout> | null = null;
  marketResyncTimer: ReturnType<typeof setTimeout> | null = null;
  /** `mtime:size` of the last `Market.json` parsed; see `loadMarketFromDisk`. */
  marketFileSig: string | null = null;
  /** Journal `Market` / `MarketBuy` — rebuilt on each replay window. */
  /** Bumped on any depot/shop mutation — invalidates snapshot caches. */
  /** True while a journal replay window is being parsed. */
  private replayBusy = false;
  /** Window reads and catch-ups queue behind one another; see `restartTail`. */
  private restartChain: Promise<void> = Promise.resolve();
  private depotSnapCacheGen = -1;
  private depotSnapCache: DepotSnapshot[] = [];
  private shopHistoryCacheGen = -1;
  /** Credits by week, worked out again only when the journal state changed. */
  private creditsCacheGen = -1;
  private creditsCache: SystemCredits[] = [];
  private shopHistoryCache: ColonizeSnapshot["journalShopHistory"] = [];
  /** Other CMDRs in wing from journal `WingJoin`; cleared on `WingLeave`. */
  readonly cargoWatchListener = (): void => {
    this.scheduleCargoResyncFromDisk();
  };
  readonly marketWatchListener = (): void => {
    this.scheduleMarketResyncFromDisk();
  };

  constructor(
    dataDir: string,
    private readonly deps: ColonizeStoreDeps,
  ) {
    this.statePath = path.join(dataDir, STATE_FILENAME);
    /** Sidecar files are the store's business; a journal event only asks for a re-read. */
    this.journal.requestCargoResync = () => this.scheduleCargoResyncFromDisk();
    this.journal.requestMarketResync = () => this.scheduleMarketResyncFromDisk();
  }

  applyLine(line: JournalLine): boolean {
    return applyJournalObject(this.journal, line as Record<string, unknown>);
  }

  setNotify(fn: () => void): void {
    this.notify = fn;
  }

  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  /** State writes queue behind one another; see `persistState`. */
  private persistQueue: Promise<void> = Promise.resolve();

  private schedulePersist(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistState().catch((e) => {
        console.error("[edexo-colonize] persistState failed:", e);
      });
    }, 300);
  }

  private scheduleNotify(): void {
    if (!this.notify) return;
    if (this.notifyTimer) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      this.notify?.();
    }, 900);
  }

  /** A store-level edit (settings, archive, distances, replay): redraw and save. */
  bump(): void {
    this.journal.mutationGen++;
    this.schedulePersist();
    this.scheduleNotify();
  }

  /** `persistGen` a save was last scheduled for; see `bumpFromJournal`. */
  private persistScheduledGen = -1;

  /**
   * PERF-M3. A live journal line always redraws, but only rewrites the state file when it touched
   * a depot or a journal shop. Cargo, docking and wing events change nothing that is saved.
   */
  bumpFromJournal(): void {
    this.scheduleNotify();
    if (this.journal.persistGen === this.persistScheduledGen) return;
    this.persistScheduledGen = this.journal.persistGen;
    this.schedulePersist();
  }

  /** State that is shown but never saved (hold, docked market, last error): redraw only. */
  bumpVolatile(): void {
    this.scheduleNotify();
  }

  /** Cheap depot refs for construction-depot exclusion — no resource/history copies. */

  /** All depot snapshots — cached per mutation generation (deep copies are expensive). */
  private allDepotSnapshots(): DepotSnapshot[] {
    if (this.depotSnapCacheGen !== this.journal.mutationGen) {
      this.depotSnapCache = Object.values(this.journal.depots).map(internalToSnapshot);
      this.depotSnapCacheGen = this.journal.mutationGen;
    }
    return this.depotSnapCache;
  }

  migrateDepot(raw: unknown): DepotInternal {
    return stateFns.migrateDepot(raw);
  }

  backfillContributionProgressHistory(d: DepotInternal): void {
    stateFns.backfillContributionProgressHistory(d);
  }

  /** Older versions only set `engaged` from Docked or Contribution (colonizeStoreState.ts). */
  reEngageDepotsWithConstructionData(): void {
    stateFns.reEngageDepotsWithConstructionData(this);
  }

  loadCarriersFromState(raw: StateFileV3): void {
    stateFns.loadCarriersFromState(this, raw);
  }

  loadJournalShopsFromState(raw: Record<string, unknown>): void {
    stateFns.loadJournalShopsFromState(this, raw);
  }

  load(): Promise<void> {
    return stateFns.load(this);
  }

  getJournalDir(): string {
    return this.deps.journalDir();
  }

  /** Persisted journal Market / MarketBuy records — used by Search alongside the buy index. */
  getJournalShopRecords(): JournalShopRecord[] {
    return [...this.journal.journalShops.values()];
  }

  getEdsmApiKey(): string | null {
    return this.deps.edsmApiKey();
  }

  getEdsmCommanderName(): string | null {
    return this.deps.edsmCommanderName?.() ?? null;
  }

  applyJournalShopDistances(distanceBySystem: Record<string, number>, constructionRefs: string[] = []): void {
    const refs =
      constructionRefs.length > 0
        ? constructionRefs
        : Object.values(this.journal.depots)
            .map((d) => d.starSystem?.trim() || "")
            .filter(Boolean);
    /*
      Every distance batch at start (80 names each) used to rewrite the 365 KB state file and drop every site's cached
      copy, changed or not (audit 2026-10-22).
    */
    if (applyShopDistanceLyToJournalRecords(this.journal.journalShops, distanceBySystem, refs)) this.bump();
  }

  getSnapshot(): ColonizeSnapshot {
    const journalDir = this.getJournalDir();
    const livePath = this.following.length ? this.liveJournalPath : null;
    const all = this.allDepotSnapshots();
    const engaged = all.filter((d) => {
      const int = this.journal.depots[d.marketId];
      return int?.engaged === true;
    });
    const activeDepots = sortDepotSnapshots(
      engaged.filter((d) => {
        const int = this.journal.depots[d.marketId];
        return int && !int.userArchived && !isDepotCompleted(int);
      }),
    );
    const completedDepots = sortDepotSnapshots(
      engaged.filter((d) => {
        const int = this.journal.depots[d.marketId];
        return int && !int.userArchived && isDepotCompleted(int);
      }),
    );
    const archivedDepots = sortDepotSnapshots(
      engaged.filter((d) => {
        const int = this.journal.depots[d.marketId];
        return int?.userArchived === true;
      }),
    );

    const shipCargo = Array.from(this.journal.shipCargoByName.values()).sort((a, b) =>
      (a.nameLocalised || a.name).localeCompare(b.nameLocalised || b.name),
    );

    if (this.shopHistoryCacheGen !== this.journal.mutationGen) {
      this.shopHistoryCache = journalShopsToShopHistory(this.journal.journalShops.values(), engaged);
      this.shopHistoryCacheGen = this.journal.mutationGen;
    }

    return {
      ownColonies: this.deps.ownColonies?.() ?? [],
      journalDir,
      journalDirConfigured: true,
      edsmApiKeyPresent: Boolean(this.deps.edsmApiKey()),
      liveJournalPath: livePath,
      activeDepots,
      completedDepots,
      archivedDepots,
      liveDocked: this.journal.liveDocked,
      navContext: {
        starSystem: this.journal.lineCtx.starSystem,
        systemAddress: this.journal.lineCtx.systemAddress,
      },
      lastDockedEconomy: this.journal.lastDockedEconomy,
      shipCargo,
      shipCargoTimestamp: this.journal.shipCargoTimestamp,
      shipCargoCapacity: this.journal.shipCargoCapacity,
      dockMarket: this.journal.dockMarket,
      journalShopHistory: this.shopHistoryCache,
      creditsBySystem: this.credits(engaged.map((d) => d.marketId)),
      replayBusy: this.replayBusy,
      wingRoster: [...this.journal.wingRoster],
      carriers: ownedCarrierStocks(this.journal),
      lastError: this.lastError,
    };
  }

  /** Credits per system by week, from the sites' delivery ledgers and the commander's purchases (creditsByWeek.ts). */
  private credits(marketIds: string[]): SystemCredits[] {
    if (this.creditsCacheGen === this.journal.mutationGen) return this.creditsCache;
    const sites = marketIds
      .map((id) => this.journal.depots[id])
      .filter((d): d is DepotInternal => !!d && !!d.ledger?.length)
      .map((d) => ({
        starSystem: d.starSystem,
        payments: new Map(
          d.resources
            .map((r) => [commodityMergeBucket(r.name) || commodityMergeBucket(r.nameLocalised), r.payment ?? 0] as const)
            .filter(([id]) => !!id),
        ),
        ledger: d.ledger ?? [],
      }));
    const purchases = [...this.journal.journalShops.values()].flatMap((s) => s.purchases);
    this.creditsCache = creditsBySystem(sites, purchases);
    this.creditsCacheGen = this.journal.mutationGen;
    return this.creditsCache;
  }

  setDepotArchived(marketId: string, archived: boolean): void {
    const d = this.journal.depots[marketId];
    if (!d || !d.engaged) return;
    d.userArchived = archived;
    this.journal.depots[marketId] = d;
    this.bump();
  }

  private engage(key: string): void {
    const d = this.journal.depots[key] ?? emptyDepot(key);
    d.engaged = true;
    this.journal.depots[key] = d;
  }

  private scheduleCargoResyncFromDisk(): void {
    sidecars.scheduleCargoResyncFromDisk(this);
  }

  loadShipCargoFromDisk(): Promise<void> {
    return sidecars.loadShipCargoFromDisk(this);
  }

  private scheduleMarketResyncFromDisk(): void {
    sidecars.scheduleMarketResyncFromDisk(this);
  }

  loadMarketFromDisk(): Promise<void> {
    return sidecars.loadMarketFromDisk(this);
  }

  startCargoWatch(): void {
    sidecars.startCargoWatch(this);
  }

  stopCargoWatch(): void {
    sidecars.stopCargoWatch(this);
  }

  startMarketWatch(): void {
    sidecars.startMarketWatch(this);
  }

  stopMarketWatch(): void {
    sidecars.stopMarketWatch(this);
  }

  async replayJournalWindow(): Promise<void> {
    this.replayBusy = true;
    this.scheduleNotify();
    try {
      await this.replayJournalWindowInner();
    } finally {
      this.replayBusy = false;
      this.scheduleNotify();
    }
  }

  /** Once per journal folder, the construction sites in every journal before the 7-day window (colonizeStoreJournal.ts). */
  scanJournalHistory(dir: string, minMs: number, fromMs: number | null = null): Promise<boolean> {
    return journalFns.scanJournalHistory(this, dir, minMs, fromMs);
  }

  private replayJournalWindowInner(): Promise<void> {
    return journalFns.replayJournalWindowInner(this);
  }

  /**
   * Serialised: in EDEXO-Colonize a "re-read journals" or a folder change during the startup replay
   * ran two passes over the same journals at once, and every contribution landed twice.
   */
  async restartTail(): Promise<void> {
    const run = this.restartChain.then(
      () => this.restartTailInner(),
      () => this.restartTailInner(),
    );
    this.restartChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private restartTailInner(): Promise<void> {
    return journalFns.restartTailInner(this);
  }

  /** A live line from EDEXO's tail (journalTap.ts). */
  offerLive(line: JournalLine, at: JournalLineAt): void {
    journalFns.offerLive(this, line, at);
  }

  applyLive(line: JournalLine, at: JournalLineAt): void {
    journalFns.applyLive(this, line, at);
  }

  releaseHeld(): void {
    journalFns.releaseHeld(this);
  }

  /**
   * The journals were read again from disk (a new journal file at a game start, a folder change): those lines never
   * pass through the live feed, so read whatever each file in the window has past where this store got to.
   */
  catchUp(): Promise<void> {
    const run = this.restartChain.then(
      () => this.catchUpInner(),
      () => this.catchUpInner(),
    );
    this.restartChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private catchUpInner(): Promise<void> {
    return journalFns.catchUpInner(this);
  }

  stopFollowing(): void {
    journalFns.stopFollowing(this);
  }

  /**
   * Serialised like `MaterialBuyIndex`: a write slower than the 300 ms persist debounce used to
   * overlap the next one, and the two racers collided on the same state file.
   */
  async persistState(): Promise<void> {
    const run = this.persistQueue.then(async () => {
      const payload = stateFns.statePayload(this);
      await writeJsonAtomic(this.statePath, payload, false);
    });
    this.persistQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Drop cached market visits (Inara/Spansh/index stay in material-buy-index.json). */
  async clearJournalShopCache(): Promise<void> {
    this.journal.journalShops.clear();
    this.shopHistoryCache = [];
    this.shopHistoryCacheGen = -1;
    this.journal.mutationGen++;
    await this.persistState();
    this.bump();
  }

  async shutdown(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (this.cargoResyncTimer) {
      clearTimeout(this.cargoResyncTimer);
      this.cargoResyncTimer = null;
    }
    this.stopCargoWatch();
    this.stopMarketWatch();
    if (this.marketResyncTimer) {
      clearTimeout(this.marketResyncTimer);
      this.marketResyncTimer = null;
    }
    this.stopFollowing();
    await this.persistState();
  }
}
