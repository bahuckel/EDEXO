/**
 * Branded panel snapshots (owner, 2026-09-26): a camera on Exo-signals, Candidate species and the
 * system map turns that panel into a PNG with the EDEXO stamp under it — for Discord, for
 * a codex log, for a friend.
 *
 * The stamp is not optional. What goes beside it is: commander name, system name and a timestamp,
 * each off until switched on in Options (`AppSnapshot.photoStamp`). The image is the panel as the
 * commander sees it, drawn from the DOM by `html-to-image` — not a screen grab, so it works the same
 * in the app window and in a browser, and a panel scrolled half off screen comes out whole.
 *
 * Click copies it to the clipboard; Shift+click saves a file. The clipboard needs a secure context,
 * which the local app and `127.0.0.1` are and a phone on the LAN is not — there it saves instead.
 */
import type { PhotoStampPrefs } from "@shared/types";
import { loadImage, pageColour, stampStrip, stampTime } from "./pictureStamp";

export { stampTime };

export interface SnapshotStamp {
  prefs: PhotoStampPrefs;
  commanderName: string | null;
  systemName: string | null;
}

/**
 * What the next snapshot stamps. App writes it on every snapshot it receives, so the buttons need
 * no props threaded through every panel that might carry one.
 */
let current: SnapshotStamp = {
  prefs: { commander: false, system: false, timestamp: false },
  commanderName: null,
  systemName: null,
};

export function setSnapshotStamp(s: SnapshotStamp): void {
  current = s;
}

export function snapshotStamp(): SnapshotStamp {
  return current;
}

/** Elements with this class are left out of the image (the camera itself, open popovers). */
export const SNAPSHOT_SKIP_CLASS = "snapshot-skip";
/**
 * The system's name where a panel prints it (the system map's title). Left out of the picture when
 * the "system name" stamp option is off (tester report, 2026-09-30: the option only removed the
 * stamp line, and the map's own title still said which system it was).
 */
export const SNAPSHOT_SYSTEM_CLASS = "snapshot-system";

/** The optional lines, in order, for what is switched on and known. */
export function stampLines(s: SnapshotStamp, now: Date): string[] {
  const lines: string[] = [];
  if (s.prefs.commander && s.commanderName?.trim()) lines.push(`CMDR ${s.commanderName.trim()}`);
  if (s.prefs.system && s.systemName?.trim()) lines.push(s.systemName.trim());
  if (s.prefs.timestamp) lines.push(stampTime(now));
  return lines;
}

/** A file name that sorts and says what it is: `EDEXO-Tegnae-ZK-Z-c28-3-candidates-20260926-2158.png`. */
export function snapshotFileName(what: string, systemName: string | null, now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const t = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}`;
  const clean = (x: string) =>
    x
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);
  return ["EDEXO", systemName ? clean(systemName) : null, clean(what), t].filter(Boolean).join("-") + ".png";
}

/** Draw `el` and the stamp under it. */
export async function renderBrandedSnapshot(el: HTMLElement, stamp: SnapshotStamp = current): Promise<Blob> {
  const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  /*
   * The panel as SVG, then onto a canvas here. `toCanvas` would do both, but it waits on
   * `requestAnimationFrame` after the image loads, and rAF never fires in a window that is not
   * painting (behind others, minimised, a background tab): the snapshot would hang with no error.
   * The load event does not need a paint.
   */
  // Fetched on the first snapshot, not with the app (~35 kB; plan 2.6, Fable 9.2).
  const { toSvg } = await import("html-to-image");
  const svg = await toSvg(el, {
    backgroundColor: pageColour(),
    skipFonts: true,
    // The copy is drawn as it finally looks: a dialog caught mid fade-in would otherwise come out blank.
    style: { opacity: "1", transform: "none", animation: "none" },
    // Leave the camera and anything marked out of the picture.
    filter: (node) =>
      !(
        node instanceof HTMLElement &&
        (node.classList.contains(SNAPSHOT_SKIP_CLASS) ||
          (!stamp.prefs.system && node.classList.contains(SNAPSHOT_SYSTEM_CLASS)))
      ),
  });
  const svgImg = await loadImage(svg);
  if (!svgImg || !svgImg.naturalWidth) throw new Error("Could not draw the panel.");
  const panel = document.createElement("canvas");
  panel.width = Math.round(svgImg.naturalWidth * scale);
  panel.height = Math.round(svgImg.naturalHeight * scale);
  panel.getContext("2d")!.drawImage(svgImg, 0, 0, panel.width, panel.height);
  return brandedPicture(panel, scale, stamp);
}

/** The stamp under a picture of `scale` pixels to one of the page. */
export async function brandedPicture(panel: HTMLCanvasElement, scale: number, stamp: SnapshotStamp = current): Promise<Blob> {
  const strip = await stampStrip(scale, "by CMDR FALrenica · bahuckel.com/projects/edexo-compare", stampLines(stamp, new Date()));
  const out = document.createElement("canvas");
  out.width = panel.width;
  out.height = panel.height + strip.height;
  const g = out.getContext("2d")!;
  g.fillStyle = pageColour();
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(panel, 0, 0);
  strip.draw(g, panel.height);

  return await new Promise<Blob>((resolve, reject) =>
    out.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode the image."))), "image/png"),
  );
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Copy when the page may, save otherwise. Says which it did. */
export async function copyOrSave(
  blob: Blob,
  fileName: string,
  preferSave: boolean,
): Promise<"copied" | "saved"> {
  if (!preferSave && window.isSecureContext && navigator.clipboard && typeof ClipboardItem !== "undefined") {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      return "copied";
    } catch {
      /* fall through to a file */
    }
  }
  downloadBlob(blob, fileName);
  return "saved";
}
