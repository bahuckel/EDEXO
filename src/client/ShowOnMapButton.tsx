/**
 * "Show it on the galaxy map" beside a system's name, next to the copy icon: the map opens, flies there and shows the
 * system's card. A row that does not carry its place is looked up by name when the icon is pressed.
 */
import { memo, useState } from "react";
import type { GalaxyFindDTO } from "@shared/types";
import type { Place } from "./commanderPosition";
import { requestGalaxyFly } from "./galaxyFlyRequest";
import { tabStore } from "./tabs/tabStore";
import { jsonOrNull } from "./http";
import { useToast } from "./ui/feedback";
import { IconPoi } from "./ui/icons";

export interface MapPlace {
  system: string;
  /** Where it is, when the row knows. */
  at?: Partial<Record<keyof Place, number | null>> | null;
  /** The SystemAddress, when the row knows it: the card finds the bodies by it. */
  addr?: string | number | null;
  /** What is marked there (a body, a station); the system itself without one. */
  body?: string | null;
  /** Where the row is from, for the card: "From your bookmarks". */
  source: string;
}

async function find(p: MapPlace): Promise<{ at: Place; addr: string | null; about?: string } | null> {
  const j = await fetch(`/api/galaxy/find?q=${encodeURIComponent(p.system)}`).then(jsonOrNull<GalaxyFindDTO>);
  const same = (j?.systems ?? []).filter((s) => s.name.toLowerCase() === p.system.toLowerCase());
  // A few names are used twice: the row's own address decides.
  const hit = same.find((s) => p.addr != null && s.addr === String(p.addr)) ?? same[0];
  if (!hit) return null;
  const about = hit.fromName?.how === "boxel" ? `placed from its name, up to ${Math.ceil(hit.fromName.withinLy)} ly off` : undefined;
  return { at: { x: hit.x, y: hit.y, z: hit.z }, addr: hit.addr, about };
}

/** Opens the galaxy map on it; false when nobody knows where it is. */
export async function showOnMap(p: MapPlace): Promise<boolean> {
  const known = p.at?.x != null && p.at.y != null && p.at.z != null ? { x: p.at.x, y: p.at.y, z: p.at.z } : null;
  const hit = known ? { at: known, addr: null, about: undefined } : await find(p).catch(() => null);
  if (!hit) return false;
  requestGalaxyFly({
    id: `show|${p.system}|${p.body ?? ""}`,
    system: p.system,
    addr: p.addr != null ? String(p.addr) : hit.addr,
    body: p.body?.trim() || p.system,
    ...hit.at,
    type: null,
    gravityG: null,
    distLs: null,
    pct: {},
    own: false,
    distLy: 0,
    source: hit.about ? `${p.source}, ${hit.about}` : p.source,
  });
  return true;
}

/** Memo: it sits in rows that re-render with every push. With Tab view off the pop-up it sits in closes (`closePopup`). */
export const ShowOnMapButton = memo(function ShowOnMapButton({ system, x, y, z, addr, body, source, closePopup }: Omit<MapPlace, "at" | "system"> & {
  system: string | null | undefined;
  x?: number | null;
  y?: number | null;
  z?: number | null;
  closePopup?: () => void;
}) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const name = system?.trim() ?? "";
  if (!name || name === "—") return null;
  return (
    <button
      type="button"
      className="sys-copy"
      disabled={asking}
      onMouseDown={(ev) => ev.preventDefault()}
      // Never doubles as picking the row underneath.
      onClick={(ev) => {
        ev.stopPropagation();
        setAsking(true);
        void showOnMap({ system: name, at: { x, y, z }, addr, body, source })
          .then((shown) => {
            if (!shown) toast.error(`The map does not know where ${name} is.`);
            else if (!tabStore.get().on) closePopup?.();
          })
          .finally(() => setAsking(false));
      }}
      aria-label={`Show ${name} on the galaxy map`}
      title="Show it on the galaxy map"
    >
      <IconPoi />
    </button>
  );
});
