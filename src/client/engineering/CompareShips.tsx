/**
 * Two ships of the same type side by side (owner 2026-12-20: "a compare option between two ships of the same type"):
 * the ship or saved build picked above against another owned ship or saved build of its type, with the same side by
 * side as a pasted build (BuildCompare: the numbers in sections, every slot, the differences marked).
 */
import { useMemo, useState } from "react";
import type { EngShip } from "@shared/engineeringState";
import { shipTypeName } from "@shared/shipNames";
import { BuildCompare } from "./BuildCompare";
import type { EngData } from "./engData";
import { buildAsShip, buildLabel, shipAsBuild, useSavedBuilds, type SavedBuild } from "./shipBuilds";

type Entry = { key: string; label: string; ship: EngShip; saved: SavedBuild | null };

const shipLabel = (s: EngShip) => `${s.name || shipTypeName(s.type)}${s.name ? ` · ${s.typeName ?? shipTypeName(s.type)}` : ""}`;

export function CompareShips({ data, ships, left, leftSaved }: { data: EngData; ships: EngShip[]; left: EngShip; leftSaved: SavedBuild | null }) {
  const saved = useSavedBuilds();
  const type = left.type.toLowerCase();
  const entries: Entry[] = useMemo(
    () => [
      ...ships.filter((s) => s.modules && s.type.toLowerCase() === type && (leftSaved || s.id !== left.id)).map((s) => ({ key: `ship:${s.id}`, label: shipLabel(s), ship: s, saved: null })),
      ...saved.filter((b) => b.build.ship === type && b.id !== leftSaved?.id).map((b) => ({ key: `build:${b.id}`, label: buildLabel(b), ship: buildAsShip(b), saved: b })),
    ],
    [ships, saved, type, left.id, leftSaved],
  );
  const [pick, setPick] = useState<string | null>(null);
  const other = entries.find((e) => e.key === pick) ?? entries[0] ?? null;
  if (!entries.length)
    return (
      <p className="dim tiny">
        No other {shipTypeName(type)} to set beside it: own another, paste a build from EDSY and save it, or save one from the editor.
      </p>
    );
  const right = other!;
  return (
    <div className="eng-compare">
      <div className="eng-plan__bar">
        <label className="eng-shippick">
          <span className="dim tiny">Compare with</span>
          <select value={right.key} onChange={(e) => setPick(e.target.value)}>
            {entries.map((e) => (
              <option key={e.key} value={e.key}>
                {e.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <BuildCompare
        data={data}
        ship={left}
        build={right.saved ? right.saved.build : shipAsBuild(right.ship)}
        labels={{
          left: leftSaved ? "Build" : "Ship",
          right: right.saved ? (leftSaved ? "Other" : "Build") : leftSaved ? "Ship" : "Other",
          leftNote: leftSaved ? `saved, from ${leftSaved.source}` : "its last Loadout",
          rightNote: right.saved ? `saved, from ${right.saved.source}` : "its last Loadout",
        }}
      />
    </div>
  );
}
