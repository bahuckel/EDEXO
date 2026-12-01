/**
 * The EDDN watch tab's search and its alert switch (docs/plan-01122026-eddn-watch.md §4b), shared by the tab
 * (EddnWatchScreen) and the alerts that run while the tab is open, clicked or not (EddnTabAlerts, always mounted in
 * the header). Kept in this window's localStorage: each window keeps its own.
 */
import { useSyncExternalStore } from "react";

export interface EddnTabState {
  /** Comma-separated texts ("Helium gas giant, Wolf-Rayet"); empty: everything. */
  query: string;
  /** Toasts on the main screen for new matches while the tab is open. */
  alerts: boolean;
}

const KEY = "edexo.eddnTab";
const listeners = new Set<() => void>();

function read(): EddnTabState {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<EddnTabState> | null;
    return { query: typeof j?.query === "string" ? j.query.slice(0, 300) : "", alerts: j?.alerts === true };
  } catch {
    return { query: "", alerts: false };
  }
}

let state: EddnTabState = typeof localStorage === "undefined" ? { query: "", alerts: false } : read();

export const eddnTabStore = {
  get: (): EddnTabState => state,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  set(patch: Partial<EddnTabState>): void {
    state = { ...state, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* kept for this run only */
    }
    for (const l of listeners) l();
  },
  /** Tests only. */
  resetForTests(next?: Partial<EddnTabState>): void {
    state = { query: "", alerts: false, ...next };
    for (const l of listeners) l();
  },
};

export function useEddnTab(): EddnTabState {
  return useSyncExternalStore(eddnTabStore.subscribe, eddnTabStore.get, eddnTabStore.get);
}
