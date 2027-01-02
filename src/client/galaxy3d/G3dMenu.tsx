/**
 * The galaxy map's menus, in the game's own manner (owner, 2026-10-04, after the in-game comms panel):
 * a row of icon tabs at the top left, and under the open one a list of rows — the label on the left,
 * its value in a box on the right, the row lit when the pointer is on it. Every tab and row explains
 * itself on hover, and each menu has a [?] for the longer story.
 */
import type { ReactNode } from "react";
import { CoriolisPaths } from "../ui/icons";
import { BookOpen, Check, Compass, Crosshair, Eye, Filter, Import, Layers, Route, ScanSearch, Search, type LucideIcon } from "lucide-react";
import { InfoPopover, Tooltip } from "../ui/Tooltip";

export type G3dTabKey =
  | "view"
  | "layers"
  | "filter"
  | "search"
  | "navroute"
  | "codex"
  | "targets"
  | "expedition"
  | "neutron"
  | "spansh"
  | "stations"
  | "finder";

export const G3D_TABS: { key: G3dTabKey; label: string; hint: string }[] = [
  { key: "view", label: "View", hint: "View: camera, follow your ship, colours, brightness" },
  {
    key: "layers",
    label: "Layers",
    hint: "Layers: your systems, borders, names, points of interest, carriers, bookmarks…",
  },
  {
    key: "filter",
    label: "Filter",
    hint: "Filter: light the systems with a star, a planet type or a plant you pick",
  },
  {
    key: "search",
    label: "Search",
    hint: "Species search: where a species has been recorded, nearest first",
  },
  {
    key: "navroute",
    label: "NavRoute",
    hint: "NavRoute: the route plotted now (Next) and the systems you have been to (Previous)",
  },
  { key: "codex", label: "Codex", hint: "Codex: what you have logged, region by region" },
  {
    key: "targets",
    label: "Targets",
    hint: "Biology targets: the nearest system worth flying to, and a plan of several",
  },
  {
    key: "expedition",
    label: "Expedition",
    hint: "Expedition: where nobody has been yet — boxels ranked by the first-footfall credits they are likely to hold per jump",
  },
  {
    key: "neutron",
    label: "Neutron",
    hint: "Neutron route: through two or more systems by supercharged jumps, with refuel stops and the FSD's wear",
  },
  {
    key: "spansh",
    label: "Spansh route",
    hint: "Spansh route: have Spansh plan a route, or paste one planned there, compare it with EDEXO's own figures and fly it",
  },
  {
    key: "stations",
    label: "Carriers & Stations",
    hint: "Carriers & Stations: the nearest fleet carriers, stations with the services you pick, who sells the commodity, ship or module you look for, and Find Tritium — from the system you picked, else your ship",
  },
  {
    key: "finder",
    label: "Colonisation candidate search",
    hint: "Colonisation candidate search: systems round your colonies, a system you pick or every colonised one — by the bodies they have, without the systems already taken",
  },
];

export const G3D_HELP: Record<G3dTabKey, string[]> = {
  spansh: [
    "Plan a route on Spansh asks its Neutron plotter (hops between neutron stars) or its Galaxy plotter (every jump, with refuel stops) for you, with your ship's numbers filled in. It is sent when you press the button: the systems and the jump range, for the Galaxy plotter your ship's drive, mass, tank and cargo. The route appears here when Spansh is done.",
    "Or paste the address of a route you planned on Spansh's site (exobiology, road to riches and its variants, neutron plotter, galaxy plotter or fleet carrier) and Read from Spansh: the route is asked from Spansh once and drawn on the map.",
    "Exobiology and road to riches: each stop's value from Spansh beside EDEXO's. Spansh adds up the species recorded on each body at full price; EDEXO's is its expected value from the bodies Spansh holds, the way the NavRoute and neutron lists value a system. A ▼ marks a stop EDEXO expects under half of Spansh's value; Drop them unticks the stops EDEXO values under the floor you give.",
    "Neutron and galaxy plotter: Plan it with EDEXO too plans the same two ends with EDEXO's neutron planner, your ship and Spansh's range, and puts the jumps side by side.",
    "Fly this route flies the ticked stops the way the Neutron tab's route is flown: after each jump onto a stop the next goes to the clipboard (F6 copies it again) and the HUD's Next jump shows it. Stop ends it. A fleet carrier route is followed with your carrier instead: when it arrives at a stop (whether you are aboard or not), the next stop goes to the clipboard for the carrier's galaxy map.",
  ],
  finder: [
    "Systems within the distance you set of a reference: your colonised systems (from your journals), a system you select on the map or type, or every colonised system in the galaxy. The distance runs from 15 to 150 ly in steps of 5; each system is measured from the nearest reference.",
    "Every filter is a floor — at least this many of a body type, ringed, landable or terraformable bodies, bodies with biology or geology signals (any species: the signal is what counts) — and the stars: the main star's class, or a black hole, neutron star, white dwarf or giant anywhere in it. Hide colonised leaves out every system someone colonised or claimed, Frontier's own inhabited systems, and your own colonies.",
    "The data is a download of its own: the systems within 150 ly of inhabited space, from Spansh's dump. The counts are the bodies Spansh lists, so a system may hold more than it shows; Fully scanned only keeps the systems whose every body is listed. Colonisation is as of the data's date: a system claimed since may still show.",
  ],
  stations: [
    "Four tabs, the same as the Carriers & Stations screen. Every list is measured from the system you picked on the map, else from your ship; picking a row here flies the map there without re-sorting the list.",
    "Carriers: fleet carriers from EDAstro's list, nearest first (last sightings, not live). Stations: the nearest with every service you pick (or any of them), a pad big enough and not too far from the arrival star; settlements and colony construction sites only if you ask. Looking for: pick a commodity, a ship or a module (type \"7A power distributor\") and the nearest stations known to sell it are listed, with the price and how old that news is. Find Tritium: the nearest rings with Tritium hotspots and the nearest stations and carriers selling it, ten of each, from Spansh.",
    "Carriers and stations are downloaded once on request, then kept current on their own (every 12 h and 24 h; change it beside each list). Layers → Stations and Carriers show them on the map.",
  ],
  view: [
    "Top looks straight down on the galaxy, Tilt across it at an angle. Core flies to Sagittarius A*, Sol home, Me to your ship.",
    "Follow my ship keeps the camera on you: each jump moves it with you, at the distance you were looking from.",
    "Colour by Star draws each system as its main star: blue and white ones hot and bright, yellow like the Sun, orange and red ones cool, brown dwarfs dim. Giants are bigger, a neutron star has its two jets, a black hole a ring of light round nothing, and grey is a star nobody has recorded.",
    "Colour by Evidence shows how sure each record is — mapped with a DSS, codex logged, or signals only. Species count and Value show how rich a system is.",
    "Performance sets how much of the galaxy the map draws, and what is drawn can be clicked. Low draws the systems in a circle round your pointer, Medium a bigger circle, High the whole picture to about three times the distance of what you look at, Ultra the entire Milky Way. Nothing beside or behind the camera is drawn on any of them. Seen from far out every level shows the whole galaxy, the lower ones with fewer of its stars.",
    "Your own systems, routes, pins, search hits and what a filter finds are always drawn in full. Turn it down if the map is slow or your graphics card gets loud.",
    "With the mouse: left drag pans, right drag tilts and turns, the wheel zooms. Click a ring to open a group, a dot to open a system.",
  ],
  layers: [
    "What is drawn over the 5.4 million systems. Your systems: amber where signals still wait for you, green where you mapped or sampled, grey where you only passed through.",
    "Region borders and names, the groups that stand for many systems when zoomed out, and the game's picture of the Milky Way behind them, lifted into 3D clouds.",
    "Points of interest, notable phenomena, fleet carriers, your bookmarks (a pin on each) and green gas giants come from lists already on this PC; a layer that needs a download says so.",
  ],
  filter: [
    "Tick what you are after — a star class, a planet type, a genus or a species — and the systems that have it light up while the rest dim. Several ticks in one group mean any of them; across groups, all of them.",
    "Star and planet types come from Spansh's galaxy dump; the plants from EDAstro's and EDSM's codex records.",
  ],
  search: [
    "Where has a species been recorded? Pick one, or a minimum value, and the map shows the systems where commanders logged it, nearest first.",
    "These are recorded sightings, not the app's predictions.",
  ],
  navroute: [
    "Next is the route plotted now in the game's galaxy map, read from NavRoute.json with each system's star class and coordinates — a free survey of the star types on the way. Check EDSM asks which of them EDSM knows: one it does not is a system nobody has reported.",
    "Previous is the systems you have been to, from your journals, over the last day, week, month, three months, year or all of it.",
    "Pick a star type to find neutron stars, Wolf-Rayets or black holes; ☆ keeps one as a bookmark. Layers → NavRoute – unvisited places the route ahead on the map.",
  ],
  codex: [
    "Your codex, region by region: how many of a region's entries you have logged. Click a region on the map or in the list to see its systems.",
  ],
  neutron: [
    "A route through two or more systems, jumping from neutron star to neutron star: at one the FSD supercharges and the next jump reaches four times your range (six with the Mk II SCO drive, the Caspian Explorer's: read from the drive you fly).",
    "Your jump range, how many full-range jumps a tank does and the fuel aboard come from your journals; change them for another ship.",
    "Refuel stops are neutron stars with a scoopable star of their own (four in ten): scoop it, then supercharge. Where only normal jumps cross a gap longer than the tank lasts, the route says to scoop on the way.",
    "Every supercharge wears the FSD, by how much depends on the ship and its drive: learned for each ship from its Loadouts (about 1 % until it has three supercharges between two of them). The plan marks where it is expected under 80 %: repair before going on — Carriers → Stations → Repair finds the nearest.",
    "Fly this route: after each jump onto a stop, the next stop goes to the clipboard (target it in the game's galaxy map, don't plot a route to it: the game can refuse to plot a full-range jump on a part tank; F6 copies it again) and the HUD's Next jump says where to scoop and supercharge. It ends at the last stop, with Stop, or when a boxel run starts.",
    "The neutron stars are a separate download beside the galaxy index; a plan reads only the part of the galaxy it crosses. The ones found since that file was made come from EDEXO-API by themselves, for the part the way goes through; \"known from a route\" marks those nobody has sent in a scan of yet.",
  ],
  expedition: [
    "Where to go for first footfalls in space nobody has recorded. Every boxel around you is scored from the Spansh dump: how many systems a boxel of its size holds in this region, how often one has biology, how many biological bodies, and what the genera seen there are worth at five times for a first footfall. Systems already in the galaxy index count against it: someone has been. So do the ones somebody flew since 2025 and found without biology, and the ones you have visited.",
    "Ranked by credits per jump — the jumps to reach the boxel plus one per system in it, so a huge boxel has to earn its flying. Pick a species to light only the boxels where it can grow (its nebula, Guardian or core rule) and rank them by how many of its bodies they should hold.",
    "Type: a sphere round you, or a route to a system — search one, or pick a suggestion in eight directions round you — with the boxels within the corridor of the line, ranked by the detour of going by them.",
    "Looking for: exobiology, or bodies (Earth-likes, water and ammonia worlds, helium-rich gas giants, boxels dense with gas giants), a main star type, or systems worth a sum to a first discoverer who scans and maps it all and samples its biology. Those come from the systems Spansh holds whole in the same region and mass code; a boxel's unflown systems are expected to be like them.",
    "High helium: the gas giants of one boxel all hold about the same share of helium, so one reading tells its other systems too. The list says which boxels were measured in a gas giant (your scans, or EDAstro's) and which are only expected from the temperature of their main stars. From about 30 % some of the gas giants are helium-rich.",
    "Name: letters (AA-A, or AA- for any third letter), a sector (Gludge: the whole of it, wherever you are) or both (Gludge AA-), with whatever you look for. Not fully explored only leaves out the boxels a look-up shows finished; a boxel's card lists its known systems by what is still to be scanned in them.",
    "Known to exist only: the grid has a boxel everywhere, in empty space too, most of all near the edge of the galaxy. This leaves out the ones nobody has found a system in, by EDEXO-API and your own files, and with them real ones nobody has visited yet. Systems, from and to, counts what is proven: a boxel's systems are numbered from 0 without a gap, so a known number 47 means at least 48.",
    "These are averages over many boxels like it, not a promise about one. Click a boxel for the system names nobody has recorded yet, copy one into the game's galaxy map, and add boxels to a plan to see the order and the jumps.",
    "Known bodies (while EDEXO-API offers it): bodies other commanders have scanned that, as far as their scans said, nobody has walked on yet, within the radius you pick. EDEXO's own species predictor values each one, at five times for an open first footfall; a body no scan said anything about is marked unknown and ranked as half likely still open. Pick a genus to keep only the bodies where it is predicted. The HUD's Hunt line shows the list's best body from where you are until you stop it. Somebody may have walked on a body since its flag was reported.",
  ],
  targets: [
    "For exobiology runs. Set a floor and Next target finds the nearest system worth at least that much that you have not mapped or sampled, flies there and copies its name for the game's galaxy map.",
    "Plan adds more stops, each the nearest worthwhile system to the last, and visits them in the shortest order it finds — back to where you started, if you tick Back to start.",
    "Values are the recorded species at 1×: these systems come from other commanders' records, so the first footfall is most likely gone.",
  ],
};

/** A menu's title row with its [?]: the paragraphs of its help, then what a menu adds to them (a table). */
export function MenuHead({ title, help, children }: { title: string; help: string[]; children?: ReactNode }) {
  return (
    <div className="g3d-menu__head">
      <span>{title}</span>
      <InfoPopover title={title} label={`About ${title}`}>
        {help.map((p) => (
          <p key={p}>{p}</p>
        ))}
        {children}
      </InfoPopover>
    </div>
  );
}

/** One row: the label (with its hover explanation) on the left, the control on the right. */
export function MenuRow({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="g3d-row">
      <Tooltip text={hint} className="g3d-row__label">
        <span>{label}</span>
      </Tooltip>
      <span className="g3d-row__ctl">{children}</span>
    </div>
  );
}

/**
 * A ticked row, the Filter's way: the tick fills and shows a check when on (owner, 2026-10-28: the neutron route's
 * switches showed nothing when picked). `note` goes after the label, dimmed.
 */
export function MenuCheck({
  label,
  hint,
  on,
  set,
  disabled,
  note,
}: {
  label: string;
  hint: string;
  on: boolean;
  set: (v: boolean) => void;
  disabled?: boolean;
  note?: string;
}) {
  return (
    <label className={`g3d-row g3d-row--check g3d-row--tick${disabled ? " g3d-row--disabled" : ""}`} title={hint}>
      <input
        type="checkbox"
        className="g3d-row__box"
        checked={on}
        disabled={disabled}
        onChange={(ev) => set(ev.target.checked)}
      />
      <span className="g3d-row__label">
        {label}
        {note ? <span className="dim"> {note}</span> : null}
      </span>
      <span className={on ? "g3d-tick g3d-tick--on" : "g3d-tick"} aria-hidden="true">
        {on ? <Check size={14} strokeWidth={3} /> : null}
      </span>
    </label>
  );
}

/** An on / off row, a checkbox under the game-style value box. */
export function MenuToggle({
  label,
  hint,
  on,
  set,
}: {
  label: string;
  hint: string;
  on: boolean;
  set: (v: boolean) => void;
}) {
  return (
    <label className="g3d-row g3d-row--check">
      <input
        type="checkbox"
        className="g3d-row__box"
        checked={on}
        onChange={(ev) => set(ev.target.checked)}
      />
      <Tooltip text={hint} className="g3d-row__label">
        <span>{label}</span>
      </Tooltip>
      <span className="g3d-row__val">{on ? "On" : "Off"}</span>
    </label>
  );
}

/*
  The tab icons, 24 × 24 in the current colour: lucide's (1.2.17, owner 2026-10-15: "uses for lucide approved") at the
  stroke the drawn ones had, except the two drawn for him — the Coriolis starport and the neutron star — which stay.
*/
const LUCIDE_TABS: Partial<Record<G3dTabKey, LucideIcon>> = {
  view: Eye,
  layers: Layers,
  filter: Filter,
  search: Search,
  navroute: Route,
  codex: BookOpen,
  targets: Crosshair,
  expedition: Compass,
  finder: ScanSearch,
  spansh: Import,
};

export function G3dIcon({ name }: { name: G3dTabKey }) {
  const L = LUCIDE_TABS[name];
  if (L) return <L className="g3d-tab__icon" strokeWidth={1.7} aria-hidden="true" focusable="false" />;
  const p = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  } as const;
  return (
    <svg className="g3d-tab__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {name === "stations" ? (
        // The Coriolis starport drawn for him (ui/icons.tsx), shared with the app menu's Carriers & Stations.
        <CoriolisPaths p={p} slotWidth={1.3} />
      ) : (
        /*
          A neutron star, not a sun (owner, 2026-10-15): a small bright core, the two jets the game draws along its
          axis, and a thin ring tilted across them.
        */
        <>
          <ellipse {...p} cx="12" cy="12" rx="9" ry="2.6" transform="rotate(45 12 12)" strokeWidth={1.1} opacity={0.75} />
          <path {...p} d="M13.3 10.7 19.4 2.6 21.4 4.6z M10.7 13.3 4.6 21.4 2.6 19.4z" fill="currentColor" strokeWidth={1} />
          <circle {...p} cx="12" cy="12" r="2.2" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

/** The row of icon tabs (plan 7.3, moved out of GalaxyMap3D.tsx unchanged); the open one is pressed. */
export function MapTabs({
  drawer,
  filterTicks,
  onOpen,
}: {
  drawer: string;
  filterTicks: number;
  onOpen: (key: G3dTabKey) => void;
}) {
  return (
    <nav className="g3d-tabs" aria-label="Galaxy map menus">
      {G3D_TABS.map((t) => {
        const on = drawer === t.key;
        const label = t.key === "filter" && filterTicks ? `Filter (${filterTicks})` : t.label;
        return (
          <Tooltip key={t.key} text={t.hint}>
            <button
              type="button"
              className={on ? "g3d-tab g3d-tab--on" : "g3d-tab"}
              aria-pressed={on}
              aria-label={label}
              onClick={() => onOpen(t.key)}
            >
              <G3dIcon name={t.key} />
              {t.key === "filter" && filterTicks ? <span className="g3d-tab__badge">{filterTicks}</span> : null}
            </button>
          </Tooltip>
        );
      })}
    </nav>
  );
}
