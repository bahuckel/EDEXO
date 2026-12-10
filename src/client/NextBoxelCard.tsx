/**
 * "Next boxel" in the header row (plan 2.7, 2026-10-11): the best boxel within 500 ly of the ship by
 * first-footfall credits per jump, from the expedition planner. Asked again on every jump; `light=1`, so it
 * uses the galaxy index only when the map has it in memory already, and never loads it for a header line.
 * Click: the galaxy map opens on it, Expedition drawer open.
 */
import { useEffect, useState } from "react";
import type { ExpeditionBoxelDTO, ExpeditionFieldDTO } from "@shared/dto/expedition";
import { fmtLy } from "@shared/format";
import { tabStore } from "./tabs/tabStore";
import { Tooltip } from "./ui/Tooltip";
// Not from ExpeditionDrawer: that would put the drawer and the map's menus into every window's first load.
import { crShort, requestExpeditionFocus } from "./expeditionFocus";
import { useNextBoxelInHeader } from "./nextBoxelSetting";
import { jsonOrNull } from "./http";

export const NEXT_BOXEL_RADIUS_LY = 500;

export function NextBoxelCard({ systemAddress }: { systemAddress: number | null }) {
  // Switched on or off in the Boxels screen; off asks the server nothing.
  const [on] = useNextBoxelInHeader();
  const [b, setB] = useState<ExpeditionBoxelDTO | null>(null);
  useEffect(() => {
    if (systemAddress == null || !on) return;
    const ac = new AbortController();
    void fetch(`/api/expedition/field?radius=${NEXT_BOXEL_RADIUS_LY}&limit=1&light=1`, { signal: ac.signal })
      .then(jsonOrNull<ExpeditionFieldDTO>)
      .then((j: ExpeditionFieldDTO | null) => {
        if (!ac.signal.aborted) setB(j?.boxels[0] ?? null);
      })
      .catch(() => undefined);
    return () => ac.abort();
  }, [systemAddress, on]);
  if (!b || !on) return null;
  const name = b.name ?? `${b.code} boxel`;
  return (
    <Tooltip
      text={`${name}, ${fmtLy(b.distanceLy)} away, ${crShort(b.evPerJump)} CR a jump. The boxel within ${NEXT_BOXEL_RADIUS_LY} ly likely to pay most in first footfalls per jump: ${crShort(b.ev)} CR expected over about ${b.systems} systems, ${b.jumps} jumps to fly it. Click to see it on the galaxy map.`}
    >
      <button
        type="button"
        className="d-scan-card d-scan-card--header-row header-route-mini header-next-boxel tray-tile"
        data-testid="header-next-boxel"
        onClick={() => {
          requestExpeditionFocus(b);
          tabStore.open("galaxy");
        }}
      >
        <span className="tray-tile__label">Next boxel</span>
        <span className="tray-tile__value">
          {/* Its own span: a narrow window shortens the name, never the distance (header.css / tray-tiles.css). */}
          <span className="tray-tile__name">{name}</span>
          <span className="tray-tile__meta">
            {fmtLy(b.distanceLy)} · {crShort(b.evPerJump)}/jump
          </span>
        </span>
      </button>
    </Tooltip>
  );
}
