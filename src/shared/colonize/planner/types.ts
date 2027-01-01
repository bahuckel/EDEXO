import type { Ly } from "../systemDistanceLy";
import type { CheckoutRoutingMode, DepotSnapshot } from "../types";
import { type ShopHistoryEntry } from "../shopHistory";
import { type BannedStation } from "../stationBans";
import { type DockedStationRef, type MinLandingPad, type StationKindFilter } from "../stationFilter";
import type { SystemCoordsByNorm } from "./legLy";

/** Shapes the planner passes between its stages. */

export type PlannerNeed = {
  commodityId: string;
  label: string;
  tons: number;
  forDepots: string[];
};

export type PlannerStation = {
  key: string;
  systemName: string;
  stationName: string;
  marketId: string;
  distanceLy: Ly;
  isPlanetaryOrGround: boolean;
  stationType?: string | null;
  pad?: string | null;
  /** Light seconds from the arrival star, when EDEXO's stations index knows. */
  arrivalLs?: number | null;
  bodyName?: string | null;
  offers: Map<string, { label: string; supply: number; buyPrice: number | null }>;
};

export type TripBuyLine = {
  commodityId: string;
  label: string;
  buyTons: number;
  buyPrice: number | null;
  forDepots: string[];
  /** Global tons still needed after this buy is loaded. */
  stillNeedTotal: number;
  /** Only on the buys for the station you are docked at: what the hold has of it already, `buyTons` comes on top. */
  aboardTons?: number;
};

export type TripDeliverMaterial = {
  commodityId: string;
  label: string;
  tons: number;
};

export type TripDeliverDepot = {
  /** The key (S-8). Two sites can share a label; they cannot share a market id. */
  depotMarketId: string;
  /** For display: unique among the active sites, see `uniqueDepotLabels`. */
  depotLabel: string;
  systemName: string;
  materials: TripDeliverMaterial[];
};

export type TripStop = {
  stopIndex: number;
  kind: "buy" | "deliver";
  systemName: string;
  stationName: string;
  distanceLy: Ly;
  marketId?: string;
  isPlanetaryOrGround?: boolean;
  bodyName?: string | null;
  stationType?: string | null;
  /** Largest pad (L, M, S) and light seconds from the arrival star, when known (1.3.0). */
  pad?: string | null;
  arrivalLs?: number | null;
  boughtBefore?: boolean;
  /** Ly from construction/colonization system to this seller. */
  constructionDistanceLy?: Ly;
  buys: TripBuyLine[];
  deliverTo: string[];
  /** Per construction site — materials to unload on this trip (0-ton sites omitted). */
  deliveries?: TripDeliverDepot[];
  /** Cargo tons in hold after this stop. */
  cargoLoaded: number;
};

export type HaulTrip = {
  tripNumber: number;
  loadTons: number;
  capacity: number;
  /** Approx. one-way Ly to all buy stops on this trip (nearest-neighbor order). */
  buyRouteLy: number;
  stops: TripStop[];
  /** Tons of this trip's deliveries that were in the hold when the plan was made (the first trip only). */
  aboardTons?: number;
  /** What this trip fetches from the commander's own carriers: bought already, so on no buy stop. */
  carrierLoads?: TripDeliverMaterial[];
};

export type MissingBuyIndexedItem = {
  id: string;
  label: string;
  quantityTons: number;
};

export type LogisticsPlan = {
  homeSystem: string;
  capacity: number | null;
  cargoOnHand: number;
  cargoFree: number;
  totalRemainingTons: number;
  trips: HaulTrip[];
  warnings: string[];
  /** Materials with no seller in the local buy index — show Local / Spansh actions. */
  missingBuyIndexed: MissingBuyIndexedItem[];
  /** Indexed sellers exist but none pass trip filters — show Local / Spansh actions. */
  missingTripEligible: MissingBuyIndexedItem[];
  /** Buys for the station you are docked at right now (capacity-capped). */
  dockBuys: TripBuyLine[];
  /** The closest eligible seller per commodity (its station key), the trips' primary target for it. */
  buyStationKeyByCommodityId?: Record<string, string>;
  /** Tons still to haul after the last planned trip, when the plan stopped at its trip limit (a small hold). */
  afterTripsTons?: number;
  /**
   * What the commander had when the plan was made, in the hold and on the carriers switched on, by commodity. The
   * trips' buys come on top of it, so only what is there beyond it counts as bought (tripPlanProgress.ts). Missing in
   * a plan saved by an earlier build: nothing was there then.
   */
  startCargo?: Record<string, number>;
};

/** Rank / distance from the buy-stations list (lower rank = nearer recommendation). */
export type BuyStationPreference = { rank: number; distanceLy: Ly };

export type MaterialBuyStationFilter = {
  largePadOnly?: boolean;
  minLandingPad?: MinLandingPad;
  stationKind?: StationKindFilter;
  excludeFleetCarriers?: boolean;
  maxDistanceLy?: number | null;
  bannedStations?: BannedStation[];
  dockedStation?: DockedStationRef | null;
  constructionSystems?: string[];
  /** Construction depots accept deliveries — never buy stations. */
  constructionDepots?: DepotSnapshot[];
  includeAllPlanetaryAndGround?: boolean;
  shopHistory?: ShopHistoryEntry[];
};

/** Each commodity's primary seller + systems already jumped to this trip (opportunistic stack). */
export type PackRouteContext = {
  primaryPreferred: Map<string, string>;
  /**
   * The Cheapest order only: each commodity's sellers from the lowest price up. Nothing is bought away from the
   * cheapest seller that still has some, and an empty shelf passes the commodity to the next one.
   */
  sellersByPrice?: Map<string, string[]>;
  committedSystems: Set<string>;
  /**
   * What each station has left on the shelf as the plan buys (`${station.key}|${commodityId}`): a market with 5 t of
   * a commodity sells it once, not on every trip (owner, 2026-10-22: 80 trips of 5 t of 16 things at one station).
   */
  supplyLeft?: Map<string, number>;
  /** Commodities whose preferred seller ran out: any seller of them may be used from then on. */
  exhausted?: Set<string>;
};

/** stationKey → commodity ids that listing data proves are sold there. */
export type ListingProof = Map<string, Set<string>>;

export type PackLine = {
  commodityId: string;
  label: string;
  buyTons: number;
  buyPrice: number | null;
  forDepots: string[];
};

export type DepotNeedState = {
  marketId: string;
  label: string;
  systemName: string;
  needs: Map<string, { label: string; tons: number }>;
};

/** Site `marketId` → commodity id → tons allocated to that site on this trip. */
export type TripAllocationMap = Map<string, Map<string, TripDeliverMaterial>>;

export type PackAllocCtx = {
  tripAllocation: TripAllocationMap;
  depotStates: DepotNeedState[];
};

export type PickBuyStationArgs = {
  catalog: Map<string, PlannerStation>;
  proof: ListingProof;
  needs: Map<string, PlannerNeed>;
  freeTons: number;
  history: ShopHistoryEntry[];
  bannedStations: BannedStation[];
  visited: Set<string>;
  activeDepots: DepotSnapshot[];
  constructionSystems: string[];
  includeAllPlanetaryAndGround: boolean;
  dockedStation?: DockedStationRef | null;
  lastStopLy: number | null;
  lastStopSystem: string | null;
  /** S-13: real leg lengths between sellers; without them a leg is the radial difference. */
  systemCoords?: SystemCoordsByNorm;
  largePadOnly?: boolean;
  minLandingPad?: MinLandingPad;
  stationKind?: StationKindFilter;
  excludeFleetCarriers?: boolean;
  maxDistanceLy?: number | null;
  buyPreference?: Map<string, BuyStationPreference>;
  order: CheckoutRoutingMode;
  routeCtx: PackRouteContext;
};
