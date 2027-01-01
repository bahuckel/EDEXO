/**
 * What a scan route is asked for with, kept on this PC: the Scan route's thresholds and the stops left out of it. Used
 * by the screen; the app on this PC tells the server too, which orders the bodies by the same route ("Scan route" under
 * "BODY", server/bodyOrder.ts).
 */
import { SKIP_SYSTEMS, type BodyRouteSettings } from "@shared/bodySort";
import { DEFAULT_MIN_DSS_CR } from "@shared/scanRoute";

export const MIN_KEY = "edexo.scanRoute.minDssCr";
/** A bio body's expected value for a stop (0: every one), and CODEX bodies under it. */
export const BIO_MIN_KEY = "edexo.scanRoute.bioMinCr";
export const CODEX_KEY = "edexo.scanRoute.codex";
/** The stops skipped, by system address, the last {@link SKIP_SYSTEMS} systems: a restart halfway keeps them. */
export const SKIPS_KEY = "edexo.scanRoute.skips";

const ROUTE_KEYS = [MIN_KEY, BIO_MIN_KEY, CODEX_KEY, SKIPS_KEY];
const CHANGED_EVENT = "edexo-scan-route-settings";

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
    if (localStorage.getItem(key) === v) return;
    localStorage.setItem(key, v);
  } catch {
    return; // this session only
  }
  if (ROUTE_KEYS.includes(key)) window.dispatchEvent(new Event(CHANGED_EVENT));
}

/** Calls `cb` when a setting the route depends on changes, in this window or another of the app's. */
export function onRouteSettings(cb: () => void): () => void {
  const other = (e: StorageEvent) => {
    if (e.key == null || ROUTE_KEYS.includes(e.key)) cb();
  };
  window.addEventListener(CHANGED_EVENT, cb);
  window.addEventListener("storage", other);
  return () => {
    window.removeEventListener(CHANGED_EVENT, cb);
    window.removeEventListener("storage", other);
  };
}

/** Whether this browser keeps settings of its own: one the app was never used in has only the defaults. */
function keepsRouteSettings(): boolean {
  try {
    return ROUTE_KEYS.some((k) => localStorage.getItem(k) != null);
  } catch {
    return false;
  }
}

/**
 * Tells the server the settings, now and at every change. At the start only where it has none of its own (`ifUnset`):
 * the app opened in another browser must not put that browser's settings in place of the ones in use.
 */
export function tellRouteSettings(send: (body: { route: BodyRouteSettings; ifUnset?: true }) => void): () => void {
  if (keepsRouteSettings()) send({ route: keptRouteSettings(), ifUnset: true });
  return onRouteSettings(() => send({ route: keptRouteSettings() }));
}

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

export const readMin = (): number => readNum(MIN_KEY, DEFAULT_MIN_DSS_CR);

/** The request for a system's route; without `addr` the current system's. */
export function routeUrl(ask: { min: number; bioMin: number; codexOn: boolean; skip: string; addr?: number | null; name?: string | null }): string {
  const q = new URLSearchParams({ min: String(ask.min), bioMin: String(ask.bioMin), codex: ask.codexOn ? "1" : "0" });
  if (ask.addr != null) {
    q.set("addr", String(ask.addr));
    q.set("name", ask.name ?? "");
  }
  if (ask.skip) q.set("skip", ask.skip);
  return `/api/scan-route?${q}`;
}

/** The settings as they are kept, for the bodies' "Scan route" order. */
export const keptRouteSettings = (): BodyRouteSettings => ({
  minDssCr: readMin(),
  bioMinCr: readNum(BIO_MIN_KEY, 0),
  codexOn: readNum(CODEX_KEY, 0) === 1,
  skips: readSkips(),
});
