/*
  The side panel for what is selected on the galaxy map: its card, the system's stations, and Centre here (1.4.4
  refactor: moved out of GalaxyMap3D.tsx as it was; the card itself is selectionPanel's).
*/
import type { ReactNode } from "react";
import type { Selection } from "../galaxy3d/GalaxyEngine";
import { StationsList } from "../galaxy3d/StationsAt";
import type { EngineRef } from "./mapTypes";

export function SelectionAside({
  selection,
  panel,
  engine,
}: {
  selection: Selection;
  panel: ReactNode;
  engine: EngineRef;
}) {
  return (
    <aside className="g3d-panel" aria-label="Selected" data-testid="g3d-panel">
      <button
        type="button"
        className="g3d-panel__close"
        aria-label="Close"
        onClick={() => engine.current?.select(null)}
      >
        ✕
      </button>
      {panel}
      {/*
        The stations of any system picked (owner, 2026-10-13: his own colonies showed none — their own dot lies
        over the Stations dot, so its card was never asked). Nothing when the system has none or the stations
        are not downloaded.
      */}
      {selection.kind !== "sector" ? (
        <StationsList x={selection.x} y={selection.y} z={selection.z} />
      ) : null}
      <div className="g3d-panel__actions">
        <button
          type="button"
          className="g3d-btn ui-btn ui-btn--secondary ui-btn--sm"
          onClick={() => engine.current?.flyTo(selection, selection.kind === "sector" ? 9_000 : 250)}
        >
          Centre here
        </button>
      </div>
    </aside>
  );
}
