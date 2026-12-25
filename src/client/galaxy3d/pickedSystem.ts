/**
 * The system behind whatever is selected on the galaxy map, so that every kind of pick (a dot, a point of interest, a
 * route's stop …) gets the same head and buttons in the side panel. Null for what is no system: a group, a boxel, a
 * point without one.
 */
import type { FinderHit } from "@shared/finder";
import type { Selection } from "./engineTypes";
import type { JumpRow } from "./jumpRow";
import { extraPoint, navPoint, type MapLookups } from "./pointLookup";
import { useIndexSystem } from "./systemFacts";

export interface PickedSystem {
  name: string;
  /** The SystemAddress (id64); null where the point does not carry one. */
  addr: string | null;
  x: number;
  y: number;
  z: number;
}

export interface PickLookups extends MapLookups {
  jumpPicked: JumpRow | null;
  finderHitFor: (id: string) => FinderHit | null;
}

/** What the page knows of a marker; `ordinal`: a dot of the galaxy index, whose name the server has. */
export function markerSystem(sel: Extract<Selection, { kind: "marker" }>, c: PickLookups): PickedSystem | null | { ordinal: number } {
  const at = { x: sel.x, y: sel.y, z: sel.z };
  const named = (name: string | null | undefined, addr: string | number | null | undefined): PickedSystem | null =>
    name?.trim() ? { name: name.trim(), addr: addr == null || addr === "" ? null : String(addr), ...at } : null;
  switch (sel.layer) {
    case "you":
      return named(c.mine.get(sel.id)?.name, sel.id);
    case "plan":
      return { ordinal: Number(sel.id) };
    case "neutron":
      return named(c.neutronHops[Number(sel.id)]?.name, null);
    case "jumponium": {
      const r = c.jumpById.get(sel.id) ?? (c.jumpPicked?.id === sel.id ? c.jumpPicked : null);
      return named(r?.system, r?.addr);
    }
    case "finder": {
      const h = c.finderHitFor(sel.id);
      return named(h?.name, h?.id64);
    }
    case "expedition":
      return null;
    case "spansh": {
      const h = c.spanshPicked.get(sel.id);
      return named(h?.starSystem, h?.systemAddress);
    }
    case "search":
      return named(c.searchHits.get(sel.id)?.starSystem, sel.id);
    case "boxel":
      return c.boxel ? named(`${c.boxel.prefix}${sel.id}`, null) : null;
    default:
  }
  const extra = extraPoint(c.extraData, sel.layer, sel.id);
  if (extra) return named(extra.system, null);
  const nav = navPoint(c.route, c.navShown, sel.layer, sel.id);
  if (nav) return named(nav.name, nav.address);
  return named(c.codexSystems.get(sel.id)?.name, null);
}

export function usePickedSystem(selection: Selection | null, lookups: PickLookups): PickedSystem | null {
  const found =
    !selection || selection.kind === "sector"
      ? null
      : selection.kind === "index"
        ? { ordinal: selection.ordinal }
        : markerSystem(selection, lookups);
  const ordinal = found && "ordinal" in found ? found.ordinal : null;
  const d = useIndexSystem(ordinal == null ? null : { ordinal });
  if (!found) return null;
  if (!("ordinal" in found)) return found;
  return d && typeof d === "object" ? { name: d.name, addr: d.id64, x: d.x, y: d.y, z: d.z } : null;
}
