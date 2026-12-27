/** The camera in the corner of the header's picture: the landscape alone, with the EDEXO stamp under it. */
import { motionLevel } from "../motionCore";
import { SnapshotButton } from "../SnapshotButton";
import { useHeaderArtColours, useHeaderArtMode } from "./mode";
import { turnNow, type ArtPlace } from "./place";

export function HeaderPhoto(place: ArtPlace) {
  const mode = useHeaderArtMode();
  const colours = useHeaderArtColours();
  // Calm is stars over a line of ground: no landscape to picture.
  if (mode === "off" || mode === "calm") return null;
  return (
    <SnapshotButton
      what="landscape"
      className="header-photo"
      label="Picture of this landscape"
      title="Copy this landscape as a picture, without the cards (Shift+click saves a PNG). Options chooses what is stamped on it."
      draw={async (button) => {
        // Drawn only when asked for: the rest of the app starts without it.
        const { landscapePhoto, PHOTO } = await import("./photo");
        const turn = mode === "turning" && motionLevel() === "full" ? turnNow() : 0;
        return { canvas: await landscapePhoto(place, colours, turn, button.closest(".top") ?? document.body), scale: PHOTO.scale };
      }}
    />
  );
}
