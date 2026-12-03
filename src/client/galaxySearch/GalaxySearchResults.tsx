/**
 * What the Search the galaxy panel shows under its controls (GalaxySearchPanel.tsx): why a possible search cannot
 * run yet, the summary of each search, the two lists it opens, and the empty answers. Moved out of the component
 * unchanged (1.4.4 §4).
 */
import type { GalaxyValueSearchDTO } from "@shared/types";
import { CopySystemButton } from "../CopySystemButton";
import { crFmt, cr, ly, evidence } from "../galaxySearchShared";
import { GalaxyHitsModal, GalaxyPossibleModal } from "../GalaxySearchModals";
import { Tooltip } from "../ui/Tooltip";
import { EmptyState } from "../ui/EmptyState";
import type { GalaxySearchState } from "./useGalaxySearch";

export function GalaxySearchResults({ search }: { search: GalaxySearchState }) {
  const {
    possible,
    canScan,
    busy,
    regionId,
    wantFss,
    wantDss,
    scan,
    scanBodies,
    setScanListOpen,
    result,
    hits,
    setListOpen,
    scanListOpen,
    listOpen,
  } = search;

  return (
    <>
      {possible && !canScan && !busy ? (
        <EmptyState>
          {regionId === 0
            ? "Choose a region to search."
            : !wantFss && !wantDss
              ? "Tick at least one kind of body to include."
              : "Choose a genus or a species — searching every plant in a region answers nothing."}
        </EmptyState>
      ) : null}

      {possible && scan ? (
        <div className="fdb-summary">
          {/*
            Both figures are the whole answer, not the part on screen.

            They were `scanBodies` and `matchedSystems` — the bodies in the two hundred systems
            the list returns, against every system that matched — which read as "383 bodies in
            98,031 systems" and described no population at all. What the list holds is the
            button's job to say.
          */}
          <span>
            <strong>{crFmt.format(scan.bodiesMatched)}</strong> bodies
          </span>
          <span>
            in <strong>{crFmt.format(scan.matchedSystems)}</strong> systems
          </span>
          {/*
            How much ground the answer covers, because the claim is a weak one and its size is
            what makes it readable: a hundred matches out of three million bodies is a different
            statement from a hundred out of two hundred.
          */}
          <span className="dim">
            {crFmt.format(scan.bodiesScanned)} bodies searched in {(scan.elapsedMs / 1000).toFixed(1)} s
          </span>
          {/*
            A truncated answer names the fraction of the region it covers, and does not call
            itself nearest-first.

            The walk goes through a region in system order, so running out of time leaves a
            *prefix* rather than a sample — the nearest match in the part that was reached is
            not the nearest match in the region. Saying "partial" alone would let a commander
            read the top row as the closest one, which is the one thing this list is for.
          */}
          {scan.truncated ? (
            <Tooltip
              text={
                "A region is walked in system order, so an answer that ran out of time covers the first part of it rather than a spread across it — the nearest row here is the nearest in that part, not in the region. Name a single species to search the whole of it."
              }
            >
              <span className="gsx-partial">
                covered {Math.round((scan.systemsSearched / Math.max(1, scan.systemsInRegion)) * 100)}% of{" "}
                {scan.regionName ?? "the region"} — ran out of time
              </span>
            </Tooltip>
          ) : null}
          {scanBodies > 0 ? (
            <button type="button" className="gsx-list-open" onClick={() => setScanListOpen(true)}>
              {/* Says what opens, which is the nearest few systems rather than every match. */}
              List the nearest {crFmt.format(scan.hits.length)} system
              {scan.hits.length === 1 ? "" : "s"}
            </button>
          ) : null}
        </div>
      ) : null}

      {!possible && result ? (
        <div className="fdb-summary">
          <span>
            <strong>{crFmt.format(result.matchedSystems)}</strong> systems
          </span>
          <span>
            <strong>{result.speciesConsidered}</strong> species searched
          </span>
          {/*
            The two numbers describe different things now and saying so is the whole point:
            the list is the nearest few, the map is a galaxy-wide sample one system per sector.
          */}
          {result.spread?.length ? (
            <span className="dim">
              map: {result.spread.length} of {crFmt.format(result.spreadCells ?? result.spread.length)}{" "}
              sectors
            </span>
          ) : null}
          {/*
            The list opens on request rather than filling the page (A3, owner's follow-up):
            *"the main focus there is the map, the list is just a 'nice to have' and for people
            who will find it easier than dealing with the map"*. So the map keeps the page and
            the table is one click away for anybody who would rather read names than marks.
          */}
          {hits.length > 0 ? (
            <button type="button" className="gsx-list-open" onClick={() => setListOpen(true)}>
              List {hits.length} systems
            </button>
          ) : null}
        </div>
      ) : null}

      {scanListOpen && scan ? (
        <GalaxyPossibleModal result={scan} onClose={() => setScanListOpen(false)} />
      ) : null}

      {listOpen && result ? (
        <GalaxyHitsModal hits={hits} onClose={() => setListOpen(false)}>
          <GalaxyHitsTable hits={hits} />
        </GalaxyHitsModal>
      ) : null}
      {possible && scan && scanBodies === 0 ? (
        <EmptyState>
          Nothing in {scan.regionName ?? "that region"} suits it. Try another region, or include bodies
          somebody has already probed.
        </EmptyState>
      ) : null}
      {!possible && result && hits.length === 0 ? (
        <EmptyState>Nothing recorded matches that. Widen the genus, or lower the price.</EmptyState>
      ) : null}
      {!result && !scan ? (
        <EmptyState>Choose what you are looking for, then search. The map follows.</EmptyState>
      ) : null}
    </>
  );
}

/** The recorded search's nearest systems, in the list it opens. */
function GalaxyHitsTable({ hits }: { hits: NonNullable<GalaxyValueSearchDTO["hits"]> }) {
  return (
    <table className="fdb-table">
      <thead>
        <tr>
          <th>System</th>
          <th className="fdb-num">Away</th>
          <th>Evidence</th>
          <th className="fdb-num">Bodies</th>
          <th>What is there</th>
          <th className="fdb-num">System worth</th>
        </tr>
      </thead>
      <tbody>
        {hits.map((h) => {
          const ev = evidence(h.tiers);
          return (
            <tr key={h.systemAddress} className="fdb-row">
              <td className="fdb-sys">
                {h.starSystem}
                <CopySystemButton system={h.starSystem} />
              </td>
              <td className="fdb-num dim">{ly(h.distanceLy)}</td>
              <td>
                <span className={ev.className} title={ev.help}>
                  {ev.label}
                </span>
              </td>
              {/* 0 means Spansh does not know, which is not a system with no bodies. */}
              <td className="fdb-num dim">{h.bodyCount || "—"}</td>
              <td className="gsx-species">
                {h.species.map((s) => s.displayName).join(", ")}
                {h.totalKnownSpecies > h.species.length ? (
                  <span className="dim"> +{h.totalKnownSpecies - h.species.length} more</span>
                ) : null}
              </td>
              {/*
                Both figures, because the index genuinely cannot say whether anybody has
                walked these bodies — that only becomes knowable from the commander's own
                journal once they arrive. Where it *is* known, the app shows one number;
                here it is honestly open.
              */}
              <td className="fdb-num fdb-floor">
                {cr(h.systemCr)}
                <span className="dim gsx-ff"> · {cr(h.systemFirstFootfallCr)} at 5×</span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
