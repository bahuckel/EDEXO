/*
  The side panel for what is selected on the galaxy map: its card, what every system's panel has (its bodies' worth, its
  stations, the boxel shown), and the buttons at its foot.
*/
import { useState, type ReactNode } from "react";
import { parseBoxel } from "@shared/boxel";
import type { Selection } from "../galaxy3d/GalaxyEngine";
import { BoxelSection } from "../galaxy3d/BoxelCard";
import type { PickedSystem } from "../galaxy3d/pickedSystem";
import { StationsList } from "../galaxy3d/StationsAt";
import { useSystemAbout } from "../galaxy3d/systemFacts";
import { SystemValues } from "../galaxy3d/SystemValues";
import { openInSystemMap, viewSystem } from "../systemMapRequest";
import { screenFitsHere, showPickedSystem, TAB_BRIDGE } from "../tabs/tabStore";
import type { EngineRef } from "./mapTypes";
import type { BoxelPreviewState } from "./useBoxelPreview";

const BTN = "g3d-btn ui-btn ui-btn--secondary ui-btn--sm";

/** Open the picked system in the app. Waits for its address: a name alone opens nothing. */
function OpenButtons({ system }: { system: PickedSystem }) {
  const about = useSystemAbout(system);
  const [failed, setFailed] = useState(false);
  const addr = system.addr ?? (about && typeof about === "object" ? about.addr : null);
  const waiting = about === "loading";
  const why = addr ? undefined : waiting ? "Looking up the system's address" : "The app does not know this system's address";
  const run = (open: (s: { name: string; addr: string }) => Promise<void>) => () => {
    setFailed(false);
    open({ name: system.name, addr: addr! }).catch(() => setFailed(true));
  };
  return (
    <>
      {screenFitsHere("systemMap") || TAB_BRIDGE ? (
        <button
          type="button"
          className={BTN}
          disabled={!addr}
          title={why ?? "Its stars and bodies in the System map (looked up when they are not in your journals)"}
          onClick={run(openInSystemMap)}
        >
          Open in system map
        </button>
      ) : null}
      <button
        type="button"
        className={BTN}
        disabled={!addr}
        title={why ?? "Its bodies on the main screen (looked up when they are not in your journals)"}
        onClick={run((s) => viewSystem(s).then(() => showPickedSystem()))}
      >
        Show on the main screen
      </button>
      {failed ? <p className="g3d-error g3d-panel__failed">Could not open it.</p> : null}
    </>
  );
}

export function SelectionAside({
  selection,
  system,
  panel,
  engine,
  boxel,
}: {
  selection: Selection;
  /** The system picked; null for a group, a boxel to visit, or a point with no system. */
  system: PickedSystem | null;
  panel: ReactNode;
  engine: EngineRef;
  boxel: BoxelPreviewState;
}) {
  const about = useSystemAbout(system);
  const addr = system?.addr ?? (about && typeof about === "object" ? about.addr : null);
  const prefix = system ? (parseBoxel(system.name)?.prefix ?? null) : null;
  const shown = prefix != null && boxel.prefix === prefix;
  // Nobody has recorded a predicted system: its bodies are not asked for.
  const recorded = !(selection.kind === "marker" && selection.layer === "boxel" && boxel.data?.systems.some((s) => String(s.n) === selection.id && s.state === "predicted"));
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
      {system && addr && recorded ? <SystemValues addr={addr} name={system.name} /> : null}
      {/*
        The stations of any system picked (owner, 2026-10-13: his own colonies showed none — their own dot lies
        over the Stations dot, so its card was never asked). Nothing when the system has none or the stations
        are not downloaded.
      */}
      {selection.kind !== "sector" ? (
        <StationsList x={selection.x} y={selection.y} z={selection.z} />
      ) : null}
      <BoxelSection boxel={boxel} />
      <div className="g3d-panel__actions">
        {system ? <OpenButtons system={system} /> : null}
        {system && prefix ? (
          <button
            type="button"
            className={BTN}
            aria-pressed={shown}
            title={
              shown
                ? "Take the boxel's systems off the map"
                : "Mark every known and predicted system of this system's boxel on the map, until this panel closes"
            }
            onClick={() => (shown ? boxel.hide() : boxel.show(system.name))}
          >
            {shown ? "Hide boxel" : "Preview boxel"}
          </button>
        ) : null}
        <button
          type="button"
          className={BTN}
          onClick={() => engine.current?.flyTo(selection, selection.kind === "sector" ? 9_000 : 250)}
        >
          Centre here
        </button>
      </div>
    </aside>
  );
}
