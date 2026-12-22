import type { Ly } from "./systemDistanceLy";
import type { SystemCredits } from "./creditsByWeek";
import type { CarrierStock } from "./carrierStock";
import type { MaterialBuyListing } from "./materialBuyIndexTypes";
import type { ShopHistoryEntry } from "./shopHistory";

export type NavigationContext = {
  starSystem: string | null;
  systemAddress: number | null;
};

/** Renderer + main shared snapshot */
export type ResourceRow = {
  name: string;
  nameLocalised: string;
  required: number;
  provided: number;
  payment: number | null;
};

/** Your personal deliveries to a construction site (from `ColonisationContribution`). */
export type ContributionRecord = {
  commodityId: string;
  name: string;
  nameLocalised: string;
  totalTons: number;
  lastTimestamp: string | null;
};

export type DepotSnapshot = {
  marketId: string;
  starSystem: string | null;
  systemAddress: number | null;
  /** Raw station / construction name from Docked */
  stationName: string | null;
  constructionSiteLabel: string | null;
  progress: number | null;
  complete: boolean;
  failed: boolean;
  lastTimestamp: string | null;
  resources: ResourceRow[];
  /** Cumulative tons you contributed (journal replay + live tail). */
  contributions: ContributionRecord[];
};

export type LiveDockedInfo = {
  marketId: string;
  stationName: string;
  starSystem: string | null;
  timestamp: string | null;
} | null;

/** One line in the ship’s cargo hold from journal `Cargo` / `Cargo.json` (Vessel Ship only). */
export type ShipCargoLine = {
  name: string;
  nameLocalised: string;
  count: number;
};

export type BasketCheckoutItem = {
  id: string;
  name: string;
  nameLocalised: string;
  /** Tons still needed (depot gap minus cargo on hand when added from tracker). */
  quantityTons: number;
};

export type CheckoutRoutingMode = "fewest_stops" | "nearest" | "cheapest";

export type CheckoutOfferSource = "journal" | "edsm" | "spansh" | "inara";

export type CheckoutCommodityOffer = {
  id: string;
  label: string;
  spanshCommodity: string;
  quantityNeeded: number;
  buyPrice: number | null;
  supply: number | null;
  /** Where price/stock was resolved. */
  dataSource?: CheckoutOfferSource;
};

/** A station that sells at least one needed commodity. */
export type CheckoutStationCatalogEntry = {
  systemName: string;
  stationName: string;
  marketId: string;
  distanceLy: Ly;
  isPlanetaryOrGround: boolean;
  stationType: string | null;
  bodyName?: string | null;
  commodities: CheckoutCommodityOffer[];
};

export type BasketCheckoutResult = {
  referenceSystem: string;
  /** All qualifying buy stations from EDSM / Spansh — used by logistics planner. */
  catalogStations?: CheckoutStationCatalogEntry[];
  /** Every known seller per material (nearest first), including persisted index rows. */
  materialListings?: MaterialBuyListing[];
};

/** Live dock market from `Market.json` (game client or EDMC). */
export type DockMarketBrief = {
  marketId: string | null;
  stationName: string;
  starSystem: string;
  timestamp: string | null;
  rowCount: number;
};

/** One commodity line of a station's market (`Market.json`), as the dock market reader returns it. */
export type SupplyMarketRow = {
  name: string;
  nameLocalised: string;
  stock: number | null;
  demandBracket: string | null;
  demand: number | null;
  /** Credits/ton you pay the station (stock for sale). */
  buyPrice?: number | null;
  /** Credits/ton the station pays you (demand side). */
  sellPrice?: number | null;
};

export type BasketCheckoutBundle = {
  plans: BasketCheckoutResult[];
};

/** Wing mates from journal `WingJoin` / cleared on `WingLeave`. */
export type WingRosterEntry = {
  commanderName: string;
  lastSeenIso: string;
};

/** A system the commander claimed (journal `ColonisationSystemClaim`, kept by EDEXO: shared/ownAssets.ts). */
export type OwnColony = { name: string; systemAddress: number; claimedAt: string };

export type ColonizeSnapshot = {
  /** The commander's colonies: what is built there is his own; a site elsewhere is helping someone else. */
  ownColonies: OwnColony[];
  journalDir: string;
  /** Other CMDRs in your wing (journal). Used for EDSM cargo sync. */
  wingRoster: WingRosterEntry[];
  /** Your own carriers and what the journal says they hold. Never someone else's. */
  carriers: CarrierStock[];
  liveJournalPath: string | null;
  /** Your active builds: docked at this construction or contributed, and not yet finished. */
  activeDepots: DepotSnapshot[];
  /** Finished tracked builds (expandable in UI). */
  completedDepots: DepotSnapshot[];
  /** Hidden via “Archive” until restored. */
  archivedDepots: DepotSnapshot[];
  /** Latest journal Docked / Undocked-derived location (not construction-only). */
  liveDocked: LiveDockedInfo;
  /** Last known position from Location / FSDJump / CarrierJump (may differ while dock UI omits jumps). */
  navContext: NavigationContext;
  /** Station economy label from last Docked (guessed archetype helper). */
  lastDockedEconomy: string | null;
  /** Live ship cargo (from `Cargo.json` + journal `Cargo` when inventory is inline). */
  shipCargo: ShipCargoLine[];
  /** Journal timestamp of the last cargo snapshot, if known. */
  shipCargoTimestamp: string | null;
  /** Ship cargo hold capacity from `Cargo.json` when known. */
  shipCargoCapacity: number | null;
  /** Latest parsed `Market.json` (refreshes when EDMC/game writes the file). */
  dockMarket: DockMarketBrief | null;
  /** Shops and purchases from journal `Market` / `MarketBuy` in the replay window. */
  journalShopHistory: ShopHistoryEntry[];
  /** True while the startup / rotation journal replay is running (UI busy strip). */
  replayBusy: boolean;
  /** Credits per system by the game's week: paid to you, and spent on what you delivered (creditsByWeek.ts). */
  creditsBySystem?: SystemCredits[];
  lastError: string | null;
};
