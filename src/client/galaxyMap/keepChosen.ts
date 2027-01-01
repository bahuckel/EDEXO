/*
  A marker is known by its place in its layer's list. When the list is a new one, the chosen point is found again by
  where it stands, or let go when it is gone: its card would show another system's name.
*/
import type { GalaxyEngine } from "../galaxy3d/GalaxyEngine";

type Placed = { id: string; x: number; y: number; z: number };

/** One system's place, from two lists that round it differently. */
const near = (a: number, b: number) => Math.abs(a - b) < 0.1;

export function keepChosen(e: GalaxyEngine, layer: string, items: readonly Placed[]): void {
  const s = e.selected;
  if (s?.kind !== "marker" || s.layer !== layer) return;
  const there = items.filter((m) => near(m.x, s.x) && near(m.y, s.y) && near(m.z, s.z));
  if (there.some((m) => m.id === s.id)) return;
  e.select(there[0] ? { ...s, id: there[0].id } : null);
}
