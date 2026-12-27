/**
 * The camera on a panel (owner, 2026-09-26): click copies a branded image of the panel, Shift+click
 * saves it as a PNG. See `panelSnapshot.ts` for what the image carries.
 *
 * It finds its own panel — the nearest `section.fold` (Exo-signals, Candidate species) or the
 * dialog it sits in (the system map) — so a host only has to place it.
 */
import { useState } from "react";
import { IconCamera, IconCheck } from "./ui/icons";
import { useToast } from "./ui/feedback";
import {
  SNAPSHOT_SKIP_CLASS,
  copyOrSave,
  renderBrandedSnapshot,
  snapshotFileName,
  snapshotStamp,
  type SnapshotStamp,
} from "./panelSnapshot";

/** Copies the branded picture `make` gives, or saves it as a PNG, and says how that went; true when it worked. */
export function useTakeSnapshot() {
  const toast = useToast();
  return async (what: string, save: boolean, make: (stamp: SnapshotStamp) => Promise<Blob>): Promise<boolean> => {
    try {
      const stamp = snapshotStamp();
      const blob = await make(stamp);
      // The file name keeps the system only when the stamp does.
      const fileSystem = stamp.prefs.system ? stamp.systemName : null;
      const how = await copyOrSave(blob, snapshotFileName(what, fileSystem, new Date()), save);
      toast.success(how === "copied" ? "Snapshot copied — paste it anywhere." : "Snapshot saved as a PNG.");
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? `Snapshot failed: ${e.message}` : "Snapshot failed.");
      return false;
    }
  };
}

export function SnapshotButton({
  what,
  className,
  prepare,
}: {
  /** What the panel is, for the file name ("exo-signals", "candidates", "system-map"). */
  what: string;
  className?: string;
  /**
   * Called before the capture; returns how to put things back. The system map uses it to show the
   * whole map (fit to the window) whatever the commander had zoomed into.
   */
  prepare?: () => Promise<() => void>;
}) {
  const takeSnapshot = useTakeSnapshot();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  return (
    <button
      type="button"
      className={`snapshot-btn ${SNAPSHOT_SKIP_CLASS}${done ? " is-done" : ""}${className ? ` ${className}` : ""}`}
      disabled={busy}
      onMouseDown={(ev) => ev.preventDefault()}
      onClick={(ev) => {
        ev.stopPropagation();
        const el = (ev.currentTarget as HTMLElement).closest("section.fold, [role='dialog']") as HTMLElement | null;
        if (!el) return;
        setBusy(true);
        void takeSnapshot(what, ev.shiftKey, async (stamp) => {
          const restore = await prepare?.();
          try {
            return await renderBrandedSnapshot(el, stamp);
          } finally {
            restore?.();
          }
        }).then((ok) => {
          setBusy(false);
          setDone(ok);
          if (ok) setTimeout(() => setDone(false), 1400);
        });
      }}
      aria-label="Snapshot this panel"
      title="Snapshot: copy this panel as a branded image (Shift+click saves a PNG). Options chooses what is stamped on it."
    >
      {done ? <IconCheck /> : <IconCamera />}
    </button>
  );
}
