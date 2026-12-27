/**
 * The camera on a panel (owner, 2026-09-26): click copies a branded image of the panel, Shift+click
 * saves it as a PNG. See `panelSnapshot.ts` for what the image carries.
 *
 * It finds its own panel — the nearest `section.fold` (Exo-signals, Candidate species) or the
 * dialog it sits in (the system map) — so a host only has to place it. What is no panel is drawn by its host (`draw`).
 */
import { useState } from "react";
import { IconCamera, IconCheck } from "./ui/icons";
import { useToast } from "./ui/feedback";
import {
  SNAPSHOT_SKIP_CLASS,
  brandedPicture,
  copyOrSave,
  renderBrandedSnapshot,
  snapshotFileName,
  snapshotStamp,
} from "./panelSnapshot";

export function SnapshotButton({
  what,
  className,
  prepare,
  draw,
  label = "Snapshot this panel",
  title = "Snapshot: copy this panel as a branded image (Shift+click saves a PNG). Options chooses what is stamped on it.",
}: {
  /** What the panel is, for the file name ("exo-signals", "candidates", "system-map"). */
  what: string;
  className?: string;
  /**
   * Called before the capture; returns how to put things back. The system map uses it to show the
   * whole map (fit to the window) whatever the commander had zoomed into.
   */
  prepare?: () => Promise<() => void>;
  /** Draws the picture in place of a panel, `scale` pixels of it to one of the page. */
  draw?: (button: HTMLElement) => Promise<{ canvas: HTMLCanvasElement; scale: number }>;
  label?: string;
  title?: string;
}) {
  const toast = useToast();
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
        const button = ev.currentTarget as HTMLElement;
        const el = button.closest("section.fold, [role='dialog']") as HTMLElement | null;
        if (!el && !draw) return;
        const save = ev.shiftKey;
        setBusy(true);
        void (async () => {
          let restore: (() => void) | null = null;
          try {
            if (prepare) restore = await prepare();
            const stamp = snapshotStamp();
            let blob: Blob;
            if (draw) {
              const drawn = await draw(button);
              blob = await brandedPicture(drawn.canvas, drawn.scale, stamp);
            } else blob = await renderBrandedSnapshot(el!, stamp);
            restore?.();
            restore = null;
            // The file name keeps the system only when the stamp does.
            const fileSystem = stamp.prefs.system ? stamp.systemName : null;
            const how = await copyOrSave(blob, snapshotFileName(what, fileSystem, new Date()), save);
            setDone(true);
            setTimeout(() => setDone(false), 1400);
            toast.success(
              how === "copied" ? "Snapshot copied — paste it anywhere." : "Snapshot saved as a PNG.",
            );
          } catch (e) {
            toast.error(e instanceof Error ? `Snapshot failed: ${e.message}` : "Snapshot failed.");
          } finally {
            restore?.();
            setBusy(false);
          }
        })();
      }}
      aria-label={label}
      title={title}
    >
      {done ? <IconCheck /> : <IconCamera />}
    </button>
  );
}
