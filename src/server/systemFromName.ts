/**
 * A procedural system name nothing knows, placed offline (owner 2026-12-01, docs/plan-01122026-queue.md item 5: "a
 * procedural name given to a planner gets its position from its address, marked ≈"). The name gives the address: the
 * sector's place on the 1,280 ly grid (data/boxel/sector-names.json, a generated sector's name), the boxel's letters
 * and number, the mass code and the system's number (server/boxelPositions.ts `boxelFrameFor`). The address gives the
 * position where the boxel's placement is known (shared/stellarPlacement.ts: exact for most systems of a boxel that
 * crowded), else the boxel's centre, within half its diagonal.
 */
import { parseBoxel } from "../shared/boxel.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import { boxelFrameFor, boxelPositionSet, predictMaxNumber } from "./boxelPositions.js";

export interface SystemFromName {
  /** The name as given, trimmed. */
  name: string;
  address: bigint;
  pos: Vec3;
  /** "predicted": the system's own place from its address; "seen": a route or look-up has it; "boxel": the centre. */
  how: "predicted" | "seen" | "boxel";
  /** Predicted: the share of such predictions that are exact, as measured; null otherwise. */
  exact: number | null;
  /** How far off it can be: 0 when seen or predicted, half the boxel's diagonal for its centre (light years). */
  withinLy: number;
}

/** The system a procedural name stands for; null for a catalogue name, a sector with no known place, or a name the
 * generator cannot make. */
export function systemFromName(raw: string): SystemFromName | null {
  const name = raw.trim();
  // A boxel's prefix ("… d3-") is no system (the parser reads it as system 0).
  if (name.endsWith("-")) return null;
  const b = parseBoxel(name);
  if (!b || b.index == null) return null;
  const frame = boxelFrameFor(b.prefix);
  if (!frame || frame.code !== b.massCode) return null;
  const n = b.index;
  const address = frame.base | (BigInt(n) << frame.shift);
  if (n <= predictMaxNumber(frame.code)) {
    const set = boxelPositionSet(b.prefix, n, null);
    const p = set.positions.get(n);
    if (p) {
      const predicted = set.predicted.has(n);
      return { name, address, pos: p, how: predicted ? "predicted" : "seen", exact: predicted ? set.exact : null, withinLy: 0 };
    }
  }
  const half = frame.cubeLy / 2;
  return {
    name,
    address,
    pos: [frame.origin[0] + half, frame.origin[1] + half, frame.origin[2] + half],
    how: "boxel",
    exact: null,
    withinLy: Math.round(half * Math.sqrt(3)),
  };
}
