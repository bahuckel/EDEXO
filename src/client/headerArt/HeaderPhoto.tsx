/**
 * The header's picture to keep: a right-click on it, where nothing of the header lies over it, offers the landscape alone
 * with the EDEXO stamp under it, to copy or as a file.
 */
import { useEffect, useState, type RefObject } from "react";
import { motionLevel } from "../motionCore";
import { brandedPicture } from "../panelSnapshot";
import { useTakeSnapshot } from "../SnapshotButton";
import { useMenuButton } from "../ui/Menu";
import { Popover } from "../ui/Popover";
import { onlyPicture } from "./layout";
import { useHeaderArtColours, useHeaderArtMode } from "./mode";
import { turnNow, type ArtPlace } from "./place";

export function HeaderPhoto({ header, ...place }: ArtPlace & { header: RefObject<HTMLElement | null> }) {
  const mode = useHeaderArtMode();
  const colours = useHeaderArtColours();
  const takeSnapshot = useTakeSnapshot();
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const { menuProps } = useMenuButton<HTMLButtonElement, HTMLDivElement>(!!at, () => setAt(null));
  // Calm is stars over a line of ground: no landscape to picture.
  const there = mode !== "off" && mode !== "calm";
  useEffect(() => {
    const host = header.current;
    if (!host || !there) return;
    const onMenu = (ev: MouseEvent) => {
      if (!onlyPicture(ev.target as Element, host)) return;
      ev.preventDefault();
      setAt({ left: ev.clientX, top: ev.clientY });
    };
    host.addEventListener("contextmenu", onMenu);
    return () => {
      host.removeEventListener("contextmenu", onMenu);
      setAt(null);
    };
  }, [header, there]);
  if (!at) return null;

  const take = (save: boolean) => {
    setAt(null);
    setBusy(true);
    void takeSnapshot("landscape", save, async (stamp) => {
      // Drawn only when asked for: the rest of the app starts without it.
      const { landscapePhoto, PHOTO } = await import("./photo");
      const turn = mode === "turning" && motionLevel() === "full" ? turnNow() : 0;
      return brandedPicture(await landscapePhoto(place, colours, turn, header.current ?? document.body), PHOTO.scale, stamp);
    }).then(() => setBusy(false));
  };
  return (
    <Popover open onOpenChange={(open) => open || setAt(null)} at={at} label="Header picture" className="tab-strip__menu" sideOffset={2} portal>
      <div {...menuProps} aria-label="Header picture">
        <button type="button" role="menuitem" disabled={busy} onClick={() => take(false)}>
          Copy this landscape as a picture
        </button>
        <button type="button" role="menuitem" disabled={busy} onClick={() => take(true)}>
          Save this landscape as a PNG
        </button>
      </div>
    </Popover>
  );
}
