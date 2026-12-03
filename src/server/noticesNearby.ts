/*
  The notices a jump can raise (notices.ts): the void cross, and the points of interest, phenomena and carriers within
  N of the ship's jumps; with the jump range that N is counted in. Moved out of the createNoticesService closure
  unchanged (1.4.4 split).
*/
import { inVoidCross } from "../shared/bodyFeatures.js";
import { fullJumpRange, jumpRangeJump } from "../shared/jumpRange.js";
import { carrierServiceLabel } from "../shared/carrierServices.js";
import { CARRIER_NOTICE_MIN_FROM_SOL_LY, DEFAULT_NOTIFY_PREFS } from "../shared/notices.js";
import { add, num, str, type NoticesCore } from "./noticesCore.js";
import type { Line, NoticesContext } from "./noticesTypes.js";

const NEARBY_PER_JUMP = 3;

/*
  How far "N jumps" reaches (owner, 2026-10-08): the full range as flown — not an average an
  economical route drags down, not a neutron-boosted jump, not the loadout's empty-tank range
  (shared/jumpRange.ts). The loadout's range stands in until three full-range jumps are flown.
*/
export function jumpLy(c: NoticesCore, ctx: Pick<NoticesContext, "loadoutJumpLy" | "fullJumpLy">): number | null {
  const flown = ctx.fullJumpLy?.() ?? fullJumpRange(c.jumps);
  if (flown != null) return flown;
  const l = ctx.loadoutJumpLy?.() ?? null;
  return l != null && l > 0 ? l : null;
}

export function onJump(c: NoticesCore, line: Line, ctx: NoticesContext): boolean {
  const { state, seen } = c;
  const dist = num(line.JumpDist);
  if (line.event === "FSDJump" && dist != null && dist > 0) jumpRangeJump(c.jumps, dist, line.BoostUsed);
  const p = Array.isArray(line.StarPos) ? (line.StarPos as unknown[]) : null;
  const origin = p && p.length >= 3 && p.every((v) => typeof v === "number") ? { x: p[0] as number, y: p[1] as number, z: p[2] as number } : null;
  let voidAdded = false;
  if (origin) {
    const inside = inVoidCross(origin);
    const was = c.voidInside;
    c.voidInside = inside;
    if (was != null && was !== inside && state.prefs.features.voidCross) {
      const sys = str(line.StarSystem) || ctx.currentSystem().name;
      voidAdded = add(c, {
        id: `void:${num(line.SystemAddress) ?? sys}:${str(line.timestamp)}`,
        at: str(line.timestamp) || new Date(c.now()).toISOString(),
        kind: "notable",
        title: inside ? "Entering the void cross" : "Leaving the void cross",
        text: `${sys} — ${Math.round(Math.hypot(origin.x, origin.y, origin.z)).toLocaleString("en-US")} ly from Sol`,
        system: sys,
        systemAddress: num(line.SystemAddress),
        body: null,
        bodyKey: null,
      });
    }
  }
  const perJump = jumpLy(c, ctx);
  if (!origin || perJump == null) return voidAdded;
  const nearby = state.prefs.nearby ?? DEFAULT_NOTIFY_PREFS.nearby;
  const radius = nearby.jumps * perJump;
  const here = str(line.StarSystem) || ctx.currentSystem().name;
  const at = str(line.timestamp) || new Date(c.now()).toISOString();
  const ly = (d: number) => `${Math.round(d).toLocaleString("en-US")} ly`;
  let added = false;

  const groups = Object.entries(nearby.poiGroups).filter(([, on]) => on).map(([g]) => g);
  if (groups.length && ctx.nearbyPois) {
    let n = 0;
    for (const poi of ctx.nearbyPois(origin, radius, groups)) {
      if (n >= NEARBY_PER_JUMP) break;
      if (seen.has(`poi:${poi.key}`)) continue;
      n++;
      added =
        add(c, {
          id: `poi:${poi.key}`,
          at,
          kind: "poi",
          title: `Nearby: ${poi.name}`,
          text: `${poi.typeLabel}${poi.system ? ` in ${poi.system}` : ""} — ${ly(poi.distanceLy)} from ${here}`,
          system: poi.system || here,
          systemAddress: null,
          body: null,
          bodyKey: null,
        }) || added;
    }
  }

  if (nearby.nsp && ctx.nearbyNsps) {
    let n = 0;
    for (const s of ctx.nearbyNsps(origin, radius)) {
      if (n >= NEARBY_PER_JUMP) break;
      const id = `nspnear:${s.systemAddress ?? s.system}`;
      if (seen.has(id) || s.systemAddress === num(line.SystemAddress)) continue;
      n++;
      const shown = s.names.slice(0, 3).join(", ") + (s.names.length > 3 ? ` and ${s.names.length - 3} more` : "");
      added =
        add(c, {
          id,
          at,
          kind: "nsp",
          title: `Nearby phenomenon: ${shown}`,
          text: `In ${s.system} — ${ly(s.distanceLy)} from ${here}`,
          system: s.system,
          systemAddress: s.systemAddress,
          body: null,
          bodyKey: null,
        }) || added;
    }
  }

  const fromSol = Math.hypot(origin.x, origin.y, origin.z);
  if (nearby.carriers !== "off" && fromSol > CARRIER_NOTICE_MIN_FROM_SOL_LY && ctx.nearbyCarriers) {
    const wanted = new Set(nearby.carrierServices);
    let n = 0;
    for (const carrier of ctx.nearbyCarriers(origin, radius)) {
      if (n >= NEARBY_PER_JUMP) break;
      if (nearby.carriers === "services" && !carrier.services.some((s) => wanted.has(s))) continue;
      const id = `carrier:${carrier.callsign}@${carrier.systemAddress ?? carrier.system}`;
      if (seen.has(id)) continue;
      n++;
      const offers = carrier.services.filter((s) => wanted.has(s));
      added =
        add(c, {
          id,
          at,
          kind: "carrier",
          title: `Carrier nearby: ${carrier.name || carrier.callsign}${carrier.name ? ` (${carrier.callsign})` : ""}`,
          text:
            `In ${carrier.system} — ${ly(carrier.distanceLy)} from ${here}` +
            (offers.length ? ` · ${offers.map(carrierServiceLabel).join(", ")}` : "") +
            (carrier.lastSeenDays != null ? ` · last seen ${carrier.lastSeenDays === 0 ? "today" : `${carrier.lastSeenDays} day${carrier.lastSeenDays === 1 ? "" : "s"} ago`}` : ""),
          system: carrier.system,
          systemAddress: carrier.systemAddress,
          body: null,
          bodyKey: null,
        }) || added;
    }
  }
  return added;
}
