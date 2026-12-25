/**
 * The Stars tab of My discoveries: its columns, its filters and its table (moved out of
 * DiscoveriesTables.tsx, audit 2026-10-22).
 *
 * A render function, not a component: see tabContext.ts.
 */
import type { DiscoveryStarRow } from "@shared/types";
import { isGiantStarType, starClassCell, starTypeShort } from "@shared/starTypeNames";
import { fuzzyRankAny } from "../fuzzyMatch";
import { CopySystemButton } from "../CopySystemButton";
import { ShowOnMapButton } from "../ShowOnMapButton";
import { Table, type Column } from "../ui/DataTable";
import { ChipRow, featureOptions, hasPickedFeature, lastAnswer, Search, topValues } from "./filters";
import { cr, date, num } from "./format";
import type { DiscoveriesTabContext } from "./tabContext";

const columnsFor = lastAnswer<Column<DiscoveryStarRow>[]>();
const optionsFor = lastAnswer<ReturnType<typeof topValues>>();
const featuresFor = lastAnswer<ReturnType<typeof featureOptions>>();
const filteredFor = lastAnswer<DiscoveryStarRow[]>();

export function renderStarsTab({
  data,
  tab,
  layout,
  onNavigateSystem,
  query,
  setQuery,
  q,
  sort,
  onSort,
  classFilter,
  toggleClass,
  flagFilter,
  toggleFlag,
  featureFilter,
  toggleFeature,
  closePopup,
}: DiscoveriesTabContext) {
  const columns = columnsFor([onNavigateSystem, closePopup], () => [
    {
      key: "name",
      label: "Star",
      value: (r) => r.bodyName,
      render: (r) => (
        <>
          {onNavigateSystem ? (
            <button type="button" className="disc-link" onClick={() => onNavigateSystem(r.systemAddress)}>
              {r.bodyName}
            </button>
          ) : (
            r.bodyName
          )}
          <CopySystemButton system={r.system} />
          <ShowOnMapButton system={r.system} addr={r.systemAddress} body={r.bodyName} source="From your discoveries" closePopup={closePopup} />
          {r.touching ? (
            <span
              className="dim tiny"
              title={`At their closest its surface is ${r.touching.gapLs} ls from ${r.touching.with}'s: almost touching (the closest 1 % of binary stars)`}
            >
              {" "}
              ↔ {r.touching.gapLs} ls
            </span>
          ) : null}
          {r.sharedPosition ? (
            <span
              className="dim tiny"
              title={`At the very same position as ${r.sharedPosition.join(", ")}: under 1,000 ls apart (46 such places are known in the galaxy)`}
            >
              {" "}
              ⊙ shared position
            </span>
          ) : null}
        </>
      ),
    },
    {
      key: "type",
      label: "Class",
      value: (r) => r.starType,
      // "M4 red giant", not the game's "M_RedGiant4" (owner 2026-12-05).
      render: (r) => starClassCell(r.starType, r.subclass),
    },
    { key: "lum", label: "Lum", value: (r) => r.luminosity, render: (r) => r.luminosity ?? "—" },
    {
      key: "mass",
      label: "Mass",
      numeric: true,
      value: (r) => r.solarMasses,
      render: (r) => (r.solarMasses == null ? "—" : `${num(r.solarMasses, 3)} M☉`),
    },
    {
      key: "radius",
      label: "Radius",
      numeric: true,
      value: (r) => r.radiusSolar,
      render: (r) => (r.radiusSolar == null ? "—" : `${num(r.radiusSolar, 3)} R☉`),
      title: "Solar radii, as the game shows a star",
    },
    {
      key: "temp",
      label: "Temp",
      numeric: true,
      value: (r) => r.surfaceTemperatureK,
      render: (r) => (r.surfaceTemperatureK == null ? "—" : `${num(r.surfaceTemperatureK)} K`),
    },
    {
      key: "estimated",
      label: "Estimated",
      numeric: true,
      value: (r) => r.estimatedCredits,
      render: (r) => cr(r.estimatedCredits),
    },
    { key: "region", label: "Region", value: (r) => r.region, render: (r) => r.region ?? "—" },
    {
      key: "system",
      label: "System",
      value: (r) => r.system,
      render: (r) => (
        <>
          {r.system}
          <CopySystemButton system={r.system} />
        </>
      ),
    },
    { key: "when", label: "Scanned", value: (r) => r.scannedAt, render: (r) => date(r.scannedAt) },
  ]);

  /*
    Every star type, for the same reason as planet class.

    The cap of 16 hid seven of this commander's 23, and they were the ones worth filtering for:
    neutron stars (2), Wolf-Rayet (1), Herbig Ae/Be (2) and three white-dwarf classes. A black hole
    survived at rank 12 by luck rather than design. Twenty-three chips is the same order as the
    seventeen on Bodies and reads as one row.
  */
  const types = optionsFor([data.stars], () =>
    topValues(data.stars, (r) => r.starType, Infinity).map((o) => (isGiantStarType(o.key) ? { ...o, label: starTypeShort(o.key) } : o)),
  );
  const filtered = filteredFor([data.stars, q, classFilter, flagFilter, featureFilter], () =>
    data.stars.filter((r) => {
      if (classFilter.size && !classFilter.has(r.starType)) return false;
      // Same question, same answer as the other two tabs. A secondary star in somebody else's system
      // is his to have scanned first and still not his system.
      if (flagFilter.has("first") && r.firstDiscoveredSystem !== true) return false;
      if (flagFilter.has("bodyfirst") && !r.firstDiscoverer) return false;
      if (flagFilter.has("touching") && !r.touching) return false;
      if (flagFilter.has("twin") && !r.sharedPosition) return false;
      if (!hasPickedFeature(featureFilter, r.featureKeys)) return false;
      if (!q) return true;
      return (
        fuzzyRankAny(
          [r.bodyName, r.system, r.starType, r.luminosity ?? "", r.region ?? "", r.touching ? "almost touching" : "", r.sharedPosition ? "shared position" : ""],
          q,
        ) != null
      );
    }),
  );

  return (
    <>
      <Search query={query} setQuery={setQuery} n={filtered.length} of={data.stars.length} what="stars" />
      <ChipRow label="Class" options={types} picked={classFilter} onToggle={toggleClass} />
      <ChipRow
        label="Only"
        options={[
          { key: "first", label: "First discovery" },
          { key: "bodyfirst", label: "First to scan this star" },
          {
            key: "touching",
            label: "Almost touching",
            n: data.stars.filter((r) => r.touching).length,
            title: "Two stars on one barycentre whose surfaces come within 1.5 ls of each other (the closest 1 % of binary stars)",
          },
          {
            key: "twin",
            label: "Shared position",
            n: data.stars.filter((r) => r.sharedPosition).length,
            title: "A system at the very same position as another (under 1,000 ls apart): 46 such places in the galaxy",
          },
        ]}
        picked={flagFilter}
        onToggle={toggleFlag}
      />
      <ChipRow
        label="Feature"
        options={featuresFor([data.stars], () => featureOptions(data.stars))}
        picked={featureFilter}
        onToggle={toggleFeature}
      />
      <Table
        rows={filtered}
        columns={columns}
        sort={sort}
        onSort={onSort}
        rowKey={(r) => r.key}
        csvName="discoveries stars"
        empty="No stars match."
        layout={layout}
        resetKey={`${q}|${tab}`}
      />
    </>
  );
}
