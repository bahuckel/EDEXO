/**
 * How many optional downloads have newer data at their source. The server checks every source at launch
 * (dataDownloads.ts checkDataAtLaunch), whenever Download / update data opens, and once an hour while a window asks
 * here (dataDueNow); this asks the server: once per window at start (the answer waits for the launch check), every 30
 * minutes while the window shows, and after the dialog closes.
 */
import { useSyncExternalStore } from "react";

const POLL_MS = 30 * 60_000;

/** The class that makes the button pulse while an update waits (motion.css). */
export const DUE_CLASS = "is-update-due";

export interface DataUpdatesDue {
  /** False until the first answer. */
  known: boolean;
  due: number;
  labels: string[];
}

let state: DataUpdatesDue = { known: false, due: 0, labels: [] };
let started = false;
const listeners = new Set<() => void>();

/** Ask the server now. */
export async function checkDataUpdatesDue(): Promise<void> {
  try {
    const r = await fetch("/api/data-downloads/due");
    if (!r.ok) return;
    const j = (await r.json()) as { due?: unknown; labels?: unknown };
    const due = typeof j.due === "number" ? j.due : 0;
    const labels = Array.isArray(j.labels) ? j.labels.filter((x): x is string => typeof x === "string") : [];
    if (!state.known || due !== state.due || labels.join("\n") !== state.labels.join("\n")) {
      state = { known: true, due, labels };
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

const NOT_YET: DataUpdatesDue = { known: false, due: 0, labels: [] };

export function useDataUpdatesDue(): DataUpdatesDue {
  return useSyncExternalStore(subscribe, () => state, () => NOT_YET);
}
