/*
  What the HUD's React tree reads: the last snapshot, and three counters that say "draw again" without a new one —
  a radar frame (merged into a new snapshot object: mergeLive), the one-second tick (clocks, the
  "only when relevant" hold, notices leaving) and a settings change. Each part subscribes to what it needs, so a
  radar frame ten times a second re-renders the tracker and nothing else (exoLiveRadarFrame.test.ts).
*/
import { useSyncExternalStore } from "react";
import type { HudSnapshot } from "./types";

let snapshot: HudSnapshot | null = null;
/** Each field's JSON as last seen, to keep an unchanged field as the same object (setSnapshot). */
const fieldJson = new Map<string, string>();

/*
  A new snapshot keeps the previous one's object for every field whose JSON did not change (HUD review 2026-12-10, plan
  §88a item 5): a section is drawn again only when a field it reads is a new object (Panel.tsx sectionHostSame). Done in
  place on the new snapshot, which main.tsx also keeps as HUD.lastSnapshot. ~16 kB of JSON per frame, well under 1 ms.
*/
function keepUnchanged(prev: HudSnapshot | null, next: HudSnapshot): void {
  const n = next as Record<string, unknown>;
  const p = prev as Record<string, unknown> | null;
  const seen = new Set<string>();
  for (const k of Object.keys(n)) {
    seen.add(k);
    let j: string | undefined;
    try {
      j = JSON.stringify(n[k]) ?? "undefined";
    } catch {
      fieldJson.delete(k);
      continue;
    }
    if (p && k in p && fieldJson.get(k) === j) n[k] = p[k];
    else fieldJson.set(k, j);
  }
  for (const k of [...fieldJson.keys()]) if (!seen.has(k)) fieldJson.delete(k);
}
let liveRev = 0;
let tickRev = 0;
let prefsRev = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

export const hudStore = {
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  snapshot: () => snapshot,
  setSnapshot(d: HudSnapshot): void {
    if (d && typeof d === "object") keepUnchanged(snapshot, d);
    snapshot = d;
    emit();
  },
  bumpLive(): void {
    liveRev++;
    emit();
  },
  /**
   * A radar frame's fields into a NEW snapshot object (review 2026-12-10): changed fields are new objects, so the
   * sections that read them (Candidates' sample count, the tracker) draw again; written in place, the next state frame
   * carried the same object and Candidates stayed at "1/3". Returns the new snapshot (main.tsx keeps it).
   */
  mergeLive(fields: Partial<HudSnapshot>): HudSnapshot | null {
    if (!snapshot || typeof snapshot !== "object") return snapshot;
    const next = { ...snapshot, ...fields } as HudSnapshot;
    const n = next as Record<string, unknown>;
    const p = snapshot as Record<string, unknown>;
    for (const k of Object.keys(fields)) {
      const j = JSON.stringify(n[k]) ?? "undefined";
      if (fieldJson.get(k) === j) n[k] = p[k];
      else fieldJson.set(k, j);
    }
    snapshot = next;
    liveRev++;
    emit();
    return next;
  },
  bumpTick(): void {
    tickRev++;
    emit();
  },
  bumpPrefs(): void {
    prefsRev++;
    emit();
  },
};

export const useSnapshot = () => useSyncExternalStore(hudStore.subscribe, () => snapshot);
export const useLiveRev = () => useSyncExternalStore(hudStore.subscribe, () => liveRev);
export const useTickRev = () => useSyncExternalStore(hudStore.subscribe, () => tickRev);
export const usePrefsRev = () => useSyncExternalStore(hudStore.subscribe, () => prefsRev);
