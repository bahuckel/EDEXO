/**
 * The View drawer: camera, follow, Elite controls, colour and brightness. Moved out of GalaxyMap3D.tsx
 * (audit 2026-10-22).
 */
import type { GalaxyRouteDTO } from "@shared/types";
import { Tooltip } from "../ui/Tooltip";
import { G3D_HELP, MenuHead, MenuRow, MenuToggle } from "./G3dMenu";
import { useInTab } from "../tabs/TabHost";
import type { Colour } from "./mapConstants";
import { MAP_LEVELS } from "./engineReach";

const colours: [Colour, string][] = [
  [3, "Star"],
  [0, "Evidence"],
  [1, "Species count"],
  [2, "Value"],
];

export function ViewMenu({
  view,
  route,
  toShip,
  ship,
  follow,
  setFollow,
  elite,
  setElite,
  colour,
  setColour,
  exposure,
  setExposure,
  level,
  setLevel,
}: {
  view: (k: "top" | "tilted" | "core" | "sol") => void;
  route: GalaxyRouteDTO | null;
  toShip: () => void;
  ship: GalaxyRouteDTO["position"] | undefined;
  follow: boolean;
  setFollow: (v: boolean) => void;
  elite: boolean;
  setElite: (v: boolean) => void;
  colour: Colour;
  setColour: (c: Colour) => void;
  exposure: number;
  setExposure: (v: number) => void;
  level: number;
  setLevel: (v: number) => void;
}) {
  const inTab = useInTab() != null;
  return (
    <aside className="g3d-drawer g3d-menu" aria-label="View" data-testid="g3d-view">
      <MenuHead title="View" help={G3D_HELP.view} />
      <div className="g3d-row g3d-row--buttons" role="group" aria-label="Camera">
        <Tooltip text="Look straight down on the galaxy">
          <button type="button" className="g3d-btn ui-btn ui-btn--secondary ui-btn--sm" onClick={() => view("top")}>
            Top
          </button>
        </Tooltip>
        <Tooltip text="Look across the disc at an angle">
          <button type="button" className="g3d-btn ui-btn ui-btn--secondary ui-btn--sm" onClick={() => view("tilted")}>
            Tilt
          </button>
        </Tooltip>
        <Tooltip text="Fly to the galactic core, Sagittarius A*">
          <button type="button" className="g3d-btn ui-btn ui-btn--secondary ui-btn--sm" onClick={() => view("core")}>
            Core
          </button>
        </Tooltip>
        <Tooltip text="Fly home to Sol">
          <button type="button" className="g3d-btn ui-btn ui-btn--secondary ui-btn--sm" onClick={() => view("sol")}>
            Sol
          </button>
        </Tooltip>
        <Tooltip
          text={
            route?.system
              ? `Fly to your ship, in ${route.system}`
              : "Your ship's position is not known yet"
          }
        >
          <button type="button" className="g3d-btn ui-btn ui-btn--secondary ui-btn--sm" onClick={toShip} disabled={!ship}>
            Me
          </button>
        </Tooltip>
      </div>
      <MenuToggle
        label="Follow my ship"
        hint="When you jump, the camera moves with you and keeps its distance"
        on={follow}
        set={setFollow}
      />
      <MenuToggle
        label="Elite controls"
        hint="The game's galaxy map: a cross-hair with its shadow on the galactic plane. W A S D move it, Q E turn, R F raise and lower it; left drag turns and tilts all the way round (under the map too), right drag turns and raises; the wheel zooms. Moving is faster zoomed out."
        on={elite}
        set={setElite}
      />
      <MenuRow
        label="Colour by"
        hint="Star: the class of each system's main star; what the layers mark is drawn as a star too, in the layer's colour. Evidence: how sure the record is (mapped, codex logged, signals only). Species count and Value: how rich the system is."
      >
        <select
          className="g3d-select g3d-row__val"
          aria-label="Colour by"
          value={colour}
          onChange={(ev) => setColour(Number(ev.target.value) as Colour)}
        >
          {colours.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </MenuRow>
      <MenuRow label="Brightness" hint="How bright the systems are drawn">
        <input
          type="range"
          className="g3d-row__range"
          min={0.2}
          max={4}
          step={0.1}
          value={exposure}
          aria-label="Brightness"
          onChange={(ev) => setExposure(Number(ev.target.value))}
        />
      </MenuRow>
      <MenuRow
        label="Performance"
        hint="How much of the galaxy is drawn and can be clicked. Low: a circle round your pointer. Medium: a bigger one. High: the whole picture, about three times as far as what you look at. Ultra: the entire Milky Way."
      >
        <input
          type="range"
          className="g3d-row__range"
          min={0}
          max={MAP_LEVELS.length - 1}
          step={1}
          value={level}
          aria-label="Performance"
          aria-valuetext={MAP_LEVELS[level]!.name}
          onChange={(ev) => setLevel(Number(ev.target.value))}
        />
        <span className="g3d-slider-val">{MAP_LEVELS[level]!.name}</span>
      </MenuRow>
      <MenuRow
        label="Classic map"
        hint="The 2D sector map, for a machine without 3D graphics or a quick look"
      >
        {/*
          From a tab (Tab view), a window of its own: in place, the link replaced the whole app window with the
          Classic map, tabs and tab keys gone until Compare was restarted (owner, 2026-10-26).
        */}
        <a className="g3d-row__val g3d-classic" href="?screen=map" {...(inTab ? { target: "_blank", rel: "noreferrer" } : {})}>
          Open
        </a>
      </MenuRow>
    </aside>
  );
}
