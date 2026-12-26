/**
 * Which optional downloads there is something to download for: a newer version at the source, or never downloaded. The
 * server checks every source at launch (dataDownloads.ts checkDataAtLaunch), whenever Download / update data opens, and
 * once an hour while a window asks here (dataDueNow); this asks the server: once per window at start (the answer waits
 * for the launch check), every 30 minutes while the window shows, and after the dialog closes.
 */
import { useSyncExternalStore } from "react";

const POLL_MS = 30 * 60_000;

export interface DataUpdatesDue {
  /** False until the first answer. */
  known: boolean;
  /** Labels of those here with something newer at the source. */
  newer: string[];
  /** Labels of those not on this PC. */
  missing: string[];
}

const NOT_YET: DataUpdatesDue = { known: false, newer: [], missing: [] };
let state = NOT_YET;
let started = false;
const listeners = new Set<() => void>();

const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Ask the server now. */
export async function checkDataUpdatesDue(): Promise<void> {
  try {
    const r = await fetch("/api/data-downloads/due");
    if (!r.ok) return;
    const j = (await r.json()) as { newer?: unknown; missing?: unknown };
    const next: DataUpdatesDue = { known: true, newer: words(j.newer), missing: words(j.missing) };
    if (JSON.stringify(next) !== JSON.stringify(state)) {
      state = next;
      for (const l of listeners) l();
    }
  } catch {
    /* the next check */
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  if (!started) {
    started = true;
    void checkDataUpdatesDue();
    window.setInterval(() => {
      if (document.visibilityState === "visible") void checkDataUpdatesDue();
    }, POLL_MS);
  }
  return () => listeners.delete(l);
}

export function useDataUpdatesDue(): DataUpdatesDue {
  return useSyncExternalStore(subscribe, () => state, () => NOT_YET);
}
