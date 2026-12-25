/**
 * The scan route screen's settings and small helpers (split out of ScanRouteScreen.tsx): the
 * values kept in the browser (stop thresholds, scale, names, zoom), the poll timings, and the system picker's list.
 */
import type { ScanRouteShipDTO } from "@shared/dto/routeSystem.js";
import type { GalaxyFindDTO } from "@shared/dto/galaxy.js";
import { type ScanNames, type ScanScale } from "./scanRouteScene";
import "../styles/scan-route.css";
import { jsonOrNull } from "../http";
import { FROM_NAME_SHORT } from "@shared/fromNameWords";

export const MIN_KEY = "edexo.scanRoute.minDssCr";
/** A bio body's expected value for a stop (0: every one), and CODEX bodies under it (owner, 2026-10-31). */
export const BIO_MIN_KEY = "edexo.scanRoute.bioMinCr";
export const CODEX_KEY = "edexo.scanRoute.codex";

export function readNum(key: string, def: number): number {
  try {
    const raw = localStorage.getItem(key);
    const v = Number(raw);
    return raw != null && Number.isFinite(v) && v >= 0 ? v : def;
  } catch {
    return def;
  }
}
export function keep(key: string, v: string): void {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* this session only */
  }
}
/** The stops skipped, by system address, the last {@link SKIP_SYSTEMS} systems: a restart halfway keeps them. */
export const SKIPS_KEY = "edexo.scanRoute.skips";
const SKIP_SYSTEMS = 50;
/** [system address, body ids], the system changed last at the end. */
export type Skips = readonly (readonly [string, readonly number[]])[];

export function readSkips(): Skips {
  try {
    const v = JSON.parse(localStorage.getItem(SKIPS_KEY) ?? "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((e): e is [string, number[]] => Array.isArray(e) && typeof e[0] === "string" && Array.isArray(e[1]) && e[1].every((n) => Number.isInteger(n)));
  } catch {
    return [];
  }
}

export const skippedIn = (all: Skips, addr: string | null | undefined): readonly number[] => all.find(([a]) => a === addr)?.[1] ?? [];

/** The list with one system's skipped stops changed. */
export function withSkips(all: Skips, addr: string, ids: readonly number[]): Skips {
  const rest = all.filter(([a]) => a !== addr);
  return (ids.length ? [...rest, [addr, ids] as const] : rest).slice(-SKIP_SYSTEMS);
}

export const SCALE_KEY = "edexo.scanRoute.scale";
/** Which names show and whether the view follows the next stop (owner, 2026-11-05); kept on this PC. */
export const NAMES_KEY = "edexo.scanRoute.names";
export const ZOOM_NEXT_KEY = "edexo.scanRoute.zoomNext";

export function readNames(): ScanNames {
  try {
    const v = localStorage.getItem(NAMES_KEY);
    return v === "route" || v === "next" ? v : "all";
  } catch {
    return "all";
  }
}

export function readScale(): ScanScale {
  try {
    return localStorage.getItem(SCALE_KEY) === "compact" ? "compact" : "true";
  } catch {
    return "true";
  }
}

/** The grid's square in the corner: "100 ls", "10,000 ls". */
export const fmtSquare = (ls: number) => `${ls.toLocaleString("en-US")} ls`;
export const DEFAULT_MIN = 500_000;
/** How often the route and the current system's scans are looked at (ms). */
export const POLL_MS = 4000;

export function readMin(): number {
  try {
    const v = Number(localStorage.getItem(MIN_KEY));
    return Number.isFinite(v) && v >= 0 && localStorage.getItem(MIN_KEY) != null ? v : DEFAULT_MIN;
  } catch {
    return DEFAULT_MIN;
  }
}

/** How often the ship's place in the current system is asked for (ms): the netlog's fixes come about a second apart. */
export const SHIP_POLL_MS = 1500;
/**
 * In supercruise with a body of the system targeted, as often as the HUD's distance is read (four times a second; owner
 * 2026-11-05: at every 1.5 s "I basically pass almost the entire system before it updates").
 */
export const SHIP_POLL_FAST_MS = 250;
export const FLIGHT: Record<ScanRouteShipDTO["flight"], string> = {
  supercruise: "In supercruise",
  normal: "In normal space",
  landed: "Landed",
  docked: "Docked",
  unknown: "",
};
/** What the netlog switch is doing, under it. */
export const NETLOG_NOTE: Record<ScanRouteShipDTO["netlog"]["state"], string> = {
  off: "Off: the ship shows at the body you were last at. On: the game's network log adds where you are between them.",
  reading: "Reading the game's network log.",
  waiting: "On. The game reads this setting when it starts: restart the game if it is running.",
  "no-game": "No game folder found (Steam, Epic or Frontier's launcher).",
  failed: "The game's settings file could not be written; the folder may need administrator rights.",
};

export const fmtLs = (ls: number) =>
  ls >= 10_000 ? `${Math.round(ls).toLocaleString("en-US")} ls` : ls < 1 ? `${ls.toFixed(2)} ls` : `${ls.toFixed(ls < 10 ? 1 : 0)} ls`;

/** Minutes for the route: "<1 min", "12 min", "1 h 05". */
export const fmtMin = (s: number) => {
  const m = Math.round(s / 60);
  if (m < 1) return "<1 min";
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
};

/** A work time with how many of his own cases it rests on: "1 min 35 s (from 412)" / "(default)". */
export const fmtWork = (s: number, n: number) => {
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m ? `${m} min ` : ""}${sec ? `${sec} s` : m ? "" : "0 s"}`.trim() + (n ? ` (from ${n.toLocaleString("en-US")})` : " (default)");
};

export type Stop = { addr: number | null; name: string };
export type Hit = { addr: number; name: string; note: string };

/**
 * Systems by name for the search (owner, 2026-10-30: "scan route needs a search"): the commander's own and the
 * plotted ones (`/api/galaxy/find`, by address), then Spansh's (`/api/system/spansh-search`). Galaxy index hits come
 * without an address and are left to Spansh's list.
 */
export async function findSystems(q: string, signal: AbortSignal): Promise<Hit[]> {
  const out: Hit[] = [];
  const seen = new Set<number>();
  const add = (addr: number, name: string, note: string) => {
    if (!Number.isFinite(addr) || addr <= 0 || seen.has(addr)) return;
    seen.add(addr);
    out.push({ addr, name, note });
  };
  const [own, spansh] = await Promise.all([
    fetch(`/api/galaxy/find?q=${encodeURIComponent(q)}`, { signal })
      .then(jsonOrNull<GalaxyFindDTO>)
      .catch(() => null),
    fetch(`/api/system/spansh-search?q=${encodeURIComponent(q)}`, { signal })
      .then(jsonOrNull<{ systems?: { systemAddress: number; starSystem: string }[] }>)
      .catch(() => null),
  ]);
  for (const s of own?.systems ?? [])
    if (s.addr && !s.fromName) add(Number(s.addr), s.name, s.mine ? "yours" : s.plotted ? "plotted" : "");
  for (const s of spansh?.systems ?? []) add(s.systemAddress, s.starSystem, "Spansh");
  // Placed from its name (queue item 5): after Spansh's, which knows the system for real.
  for (const s of own?.systems ?? []) if (s.addr && s.fromName) add(Number(s.addr), s.name, FROM_NAME_SHORT);
  return out.slice(0, 12);
}
