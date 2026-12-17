/**
 * A newer EDAstro archive on EDEXO's release than the EDAstro files here (owner 2026-12-17: "if a newer archive is
 * available than what the user has, it should show a download icon on top near the API service pill"). Due = one of
 * the points of interest, the stellar phenomena or the galactic records is here and the archive's copy is more than an
 * hour newer (server/edastroArchive.ts); a file never downloaded is not due, Options offers it.
 *
 * One request per window at start and every 30 minutes while it is shown (the server asks the release hourly at
 * most), and again when the downloads dialog closes.
 */
import { useSyncExternalStore } from "react";

const POLL_MS = 30 * 60_000;
let due = false;
let started = false;
const listeners = new Set<() => void>();

/** Ask the server now (also after a download, so the icon goes when the files are in). */
export async function checkEdastroArchiveDue(): Promise<void> {
  try {
    const r = await fetch("/api/edastro-archive");
    if (!r.ok) return;
    const st = (await r.json()) as { due?: boolean };
    const next = st.due === true;
    if (next !== due) {
      due = next;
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
    void checkEdastroArchiveDue();
    window.setInterval(() => {
      if (document.visibilityState === "visible") void checkEdastroArchiveDue();
    }, POLL_MS);
  }
  return () => listeners.delete(l);
}

/** True while the release holds a newer EDAstro archive than the files here. */
export function useEdastroArchiveDue(): boolean {
  return useSyncExternalStore(subscribe, () => due, () => false);
}
