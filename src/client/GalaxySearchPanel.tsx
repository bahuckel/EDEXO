/**
 * Search the galaxy: where has anybody recorded the thing you are looking for?
 *
 * The counterpart to the backlog panel. That one answers "what have *I* left unfinished"; this one
 * answers "what is out there at all", over 5.3 million systems nobody in this app has visited.
 *
 * The two must not be confused, so they are separate screens with separate words.
 *
 * ## Two questions, one set of pickers
 *
 * **Recorded** is a sighting: somebody logged this species in this system, and the codex has it.
 * **Could be there** is a shortlist: a body whose conditions suit the species, in a system nobody
 * has walked — the owner's ask, *"someone might have just FSS-ed the place and left… we can pretty
 * easily determine if there is going to be plant X"*.
 *
 * They share the genus and species pickers because they are the same question about the same
 * organism; what changes is who is being asked. Everything else differs, and the panel says which
 * it is in the subtitle, on the switch, and again above the list — because the difference between
 * "somebody found this" and "this would be offered here" is the whole value of the recorded list,
 * and one blurred sentence would cost it.
 *
 * The predicted half only appears where there is a body file to search, which is the machine that
 * built one from a galaxy dump. Everywhere else the panel is exactly what it was.
 *
 * ## It used to be a modal in the main window (A3)
 *
 * It opened from a magnifying glass in the top bar, while `?screen=map` carried its own genus and
 * species pickers — two doors to the same room, and the owner's verdict was that the search belongs
 * where the map is: *"that was the whole point of the map, to explore sectors with less visitors"*.
 * So the pickers here are the map's pickers now, and pressing **Search** filters the plot below as
 * well as listing the systems.
 *
 * The panel therefore reports **what was applied**, not what is typed. A half-chosen genus must not
 * redraw the galaxy under the commander's hands; the search button is the commit.
 *
 * ## Price and species are alternatives
 *
 * Choosing *Stratum tectonicas* fixes the price at 19,010,800, so a price filter beside it is either
 * redundant or contradictory. The control disables itself and says why, rather than staying live and
 * quietly being ignored — a filter that looks active and does nothing is worse than one that is
 * visibly off. Choosing the *genus* Stratum leaves eight species from 1 M to 19 M, so price stays.
 */
import { useGalaxySearch } from "./galaxySearch/useGalaxySearch";
import { GalaxySearchMenuControls } from "./galaxySearch/GalaxySearchMenuControls";
import { GalaxySearchPageControls } from "./galaxySearch/GalaxySearchPageControls";
import { GalaxySearchResults } from "./galaxySearch/GalaxySearchResults";
import { IconGalaxySearch } from "./ui/icons";
import { crFmt } from "./galaxySearchShared";
import type { GalaxySearchApplied } from "./galaxySearchShared";
import { EmptyState } from "./ui/EmptyState";
import { LoadingNote } from "./ui/Loading";
export { MAX_CR, STEP_CR, sliderLabel } from "./galaxySearchShared";
export type { GalaxySearchMark, GalaxySearchApplied } from "./galaxySearchShared";

export function GalaxySearchPanel({
  onApply,
  commanderRegionId,
  variant = "page",
}: {
  onApply: (applied: GalaxySearchApplied | null) => void;
  /**
   * "menu": the 3D galaxy map's Search drawer (owner, 2026-10-04: the insides as the game's menu rows) —
   * no header (the drawer has its title and [?]), each control a row. "page": the classic map's panel.
   */
  variant?: "page" | "menu";
  /**
   * The region the commander is in, so the picker opens on the one they are standing in.
   *
   * Resolved by the map screen, which already holds both the region map and the ship's position.
   * Null simply means the picker starts empty and waits to be told.
   */
  commanderRegionId?: number | null;
}) {
  // The state, the searches and the option lists live in useGalaxySearch; the parts below read them (1.4.4 §4).
  const search = useGalaxySearch({ onApply, commanderRegionId });
  const { cat, error, regions, possible, switchMode } = search;

  const menu = variant === "menu";

  return (
    <section
      className={menu ? "gsx-panel--menu" : "gsx-panel gsx-panel--inline"}
      aria-label="Search the galaxy"
    >
      {menu ? null : (
        <header className="fdb-head">
          <div>
            {/*
            The same magnifying glass that used to sit in the app's top bar. It moved here with the
            panel, rather than being retired: the commander is looking for the control they know,
            and the icon is how they recognise it.
          */}
            <h2 className="fdb-title gsx-title">
              <IconGalaxySearch className="gsx-title-icon" /> Search the galaxy
            </h2>
            <p className="dim fdb-sub">
              {possible ? (
                <>
                  Bodies whose conditions suit the species, in systems nobody has walked — the same gates the
                  app applies when you are standing there. A shortlist, not a sighting.
                </>
              ) : (
                <>
                  Where anybody has recorded biology, across{" "}
                  {cat ? crFmt.format(cat.systemCount) : "5.4 million"} systems. These are sightings somebody
                  logged, not predictions — nearest to you first, and the map below follows what you search
                  for.
                </>
              )}
            </p>
          </div>
        </header>
      )}

      {/*
        The mode switch appears only where there is a body file to search. On every other install
        the panel is exactly what it was, rather than offering a question that cannot be answered.
      */}
      {regions?.available && menu ? (
        <div className="g3d-row g3d-row--buttons" role="group" aria-label="What to search for">
          <button
            type="button"
            className={possible ? "g3d-btn" : "g3d-btn g3d-btn--on"}
            aria-pressed={!possible}
            onClick={() => switchMode("recorded")}
          >
            Recorded
          </button>
          <button
            type="button"
            className={possible ? "g3d-btn g3d-btn--on" : "g3d-btn"}
            aria-pressed={possible}
            onClick={() => switchMode("possible")}
          >
            Could be there
          </button>
        </div>
      ) : regions?.available ? (
        <div className="gsx-modes" role="group" aria-label="What to search for">
          <button
            type="button"
            className={possible ? "gsx-mode" : "gsx-mode gsx-mode--on"}
            onClick={() => switchMode("recorded")}
          >
            Recorded
          </button>
          <button
            type="button"
            className={possible ? "gsx-mode gsx-mode--on" : "gsx-mode"}
            onClick={() => switchMode("possible")}
          >
            Could be there
          </button>
        </div>
      ) : null}

      {error ? <EmptyState tone="error">{error}</EmptyState> : null}
      {!cat && !error ? <LoadingNote className="fdb-empty" label="Reading the index…" /> : null}

      {cat?.available ? (
        <>
          {menu ? (
            <GalaxySearchMenuControls search={search} />
          ) : (
            <GalaxySearchPageControls search={search} />
          )}

          <GalaxySearchResults search={search} />
        </>
      ) : null}

      {cat && !cat.available ? (
        <EmptyState>
          This build has no galaxy index. Build one with <code>npm run feeder</code>&apos;s index script to
          search beyond your own journals.
        </EmptyState>
      ) : null}
    </section>
  );
}
