/** EDEXO Trader's data as the server sends it (src/server/routes/traderRoutes.ts, EDEXO-API's trade.ts). */

export type Pad = "S" | "M" | "L";

export interface TraderShip {
  type: string | null;
  typeName: string;
  name: string | null;
  cargoT: number | null;
  pad: Pad;
  ladenRangeLy: number | null;
}

export interface TraderPace {
  roundTrips: number;
  secondsPerJump: number | null;
  stopSeconds: number;
  longestJumpLy: number | null;
  lastAt: string;
  last: { from: string; to: string; minutes: number };
}

export interface TradeRun {
  at: string;
  from: { station: string; system: string };
  to: { station: string; system: string };
  minutes: number;
  jumps: number;
  ly: number;
  profit: number;
  goods: Array<{ name: string; tons: number }>;
  perHour: number | null;
  round: boolean;
}

export interface TradeStation {
  marketId: string;
  name: string;
  system: string;
  type: string | null;
  carrier: boolean;
  /** [small, medium, large] pads */
  pads: [number, number, number] | null;
  distLs: number | null;
  updated: string;
  youLy: number;
}

export interface TradeLeg {
  commodity: string;
  buy: number;
  sell: number;
  qty: number;
  unitProfit: number;
  profit: number;
  unusual?: true;
}

export interface TradeRoute {
  from: TradeStation;
  to: TradeStation;
  ly: number;
  out: TradeLeg | null;
  back?: TradeLeg | null;
  profit: number;
  jumps: number | null;
  seconds: number | null;
  perHour: number | null;
}

export interface TradeAnswer {
  routes: TradeRoute[];
  round?: TradeRoute[];
  searched: { stations: number; commodities: number; nearestOnly?: number; ms: number };
  pace: TraderPace | null;
  ship: TraderShip;
  rangeLy: number | null;
  /** The system he was in when the search had no point of its own. */
  fromSystem: string | null;
  search: { cargo: number; pad: Pad; x: number; y: number; z: number };
}

export interface TraderState {
  ship: TraderShip;
  position: { system: string | null; x: number; y: number; z: number } | null;
  pace: TraderPace | null;
  runs: TradeRun[];
}

/** Where a search starts: where the commander is, or a system he picked. */
export interface TradeFrom {
  name: string;
  x: number;
  y: number;
  z: number;
}

/** What the commander set; "" = no limit (owner: "nothing set = infinite"); hold and pad "" = the ship's own. */
export interface TradeLimits {
  cargo: string;
  pad: "" | Pad;
  r: string;
  hop: string;
  maxLs: string;
  maxAgeDays: string;
  carriers: boolean;
  surface: boolean;
  prohibited: boolean;
  permit: boolean;
  anarchy: boolean;
  unusual: boolean;
}

export const NO_LIMITS: TradeLimits = {
  cargo: "",
  pad: "",
  r: "",
  hop: "",
  maxLs: "",
  maxAgeDays: "",
  carriers: false,
  surface: true,
  prohibited: true,
  permit: true,
  anarchy: true,
  unusual: true,
};

export type TradeSort = "profit" | "perHour" | "perTon" | "nearest" | "hop";
export type TraderTab = "round" | "single" | "runs";
