/**
 * The Neutron route drawer's From and To (NeutronDrawer.tsx): where the ship is, the stops in order with their
 * move and remove buttons, and the search that adds one.
 */
import type { Dispatch, SetStateAction } from "react";
import { PickList, type PickOption } from "../galaxy3d/PickList";
import type { Pt, Stop } from "./neutronTypes";
import type { FoundStop } from "./useSystemSearch";

export function NeutronStopsSection({
  flying,
  from,
  stops,
  setStops,
  move,
  onFocus,
  options,
  setQuery,
  found,
}: {
  /** A route is being flown: its banner is above, so this is not the first section. */
  flying: boolean;
  from: Stop | null;
  stops: Stop[];
  setStops: Dispatch<SetStateAction<Stop[]>>;
  move: (i: number, d: number) => void;
  onFocus: (p: Pt) => void;
  options: PickOption[];
  setQuery: (q: string) => void;
  found: FoundStop[];
}) {
  return (
    <div className={`g3d-menu__section${flying ? "" : " g3d-menu__section--first"}`}>
      <p className="g3d-menu__sub">From</p>
      <p className="g3d-panel__note">
        {from ? (
          <>
            Your ship · <strong>{from.name}</strong> (follows you as you jump)
          </>
        ) : (
          "Your position is not known yet (no jump in the journals): the first stop is the start."
        )}
      </p>
      <p className="g3d-menu__sub">{from ? "To, in order" : "Stops, in order"}</p>
      <ol className="g3d-neutron-stops">
        {stops.map((s, i) => (
          <li key={`${s.name}-${i}`}>
            <button type="button" className="g3d-linkbtn" onClick={() => onFocus(s)}>
              {s.name}
            </button>
            <span className="g3d-neutron-stops__btns">
              <button type="button" aria-label="Earlier" onClick={() => move(i, -1)} disabled={i === 0}>
                ↑
              </button>
              <button
                type="button"
                aria-label="Later"
                onClick={() => move(i, 1)}
                disabled={i === stops.length - 1}
              >
                ↓
              </button>
              <button
                type="button"
                aria-label="Remove"
                onClick={() => setStops((p) => p.filter((_s, k) => k !== i))}
              >
                ×
              </button>
            </span>
          </li>
        ))}
      </ol>
      <PickList
        label="Add"
        hint="Any system by name (yours, the galaxy map's, a station's, or any Spansh or EDSM knows): it goes at the end of the stops"
        value=""
        valueLabel="Add a system"
        options={options}
        onQuery={setQuery}
        onChange={(name) => {
          const s = found.find((x) => x.name === name);
          if (s) setStops((p) => [...p, { name: s.name, x: s.x, y: s.y, z: s.z, ...(s.address ? { address: s.address } : {}) }]);
        }}
        placeholder="Search a system"
      />
    </div>
  );
}
