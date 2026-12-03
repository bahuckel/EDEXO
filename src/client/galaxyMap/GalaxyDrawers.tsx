/*
  The galaxy map's drawers, one open at a time, each loaded when first opened (1.4.4 refactor: moved out of
  GalaxyMap3D.tsx as they were; their state stays in the component and comes in as props).
*/
import { Suspense, type RefObject } from "react";
import { withTransition } from "../motion";
import type { Selection } from "../galaxy3d/GalaxyEngine";
import type { GalaxySearchApplied } from "../GalaxySearchPanel";
import type { NavRouteSystemDTO } from "../GalaxyNavRoutePanel";
import type { GalaxyFilterState } from "../GalaxyFilterPanel";
import { ExpeditionDrawer } from "../ExpeditionDrawer";
import type { JumpRow } from "../galaxy3d/jumpRow";
import type { FinderHit, FinderResult } from "@shared/finder";
import type { CarriersStationsPick, CarriersStationsTab } from "../carriersStationsTab";
import {
  CodexMenu,
  DrawerLoading,
  FinderDrawer,
  JumponiumDrawer,
  NeutronDrawer,
  SpanshRouteDrawer,
} from "../galaxy3d/lazyDrawers";
import type { NeutronMark } from "../galaxy3d/neutronMarks";
import type { ExpeditionFieldDTO, ExpeditionPlanDTO } from "@shared/dto/expedition";
import type { GalaxyLayerKind } from "@shared/galaxyLayers.js";
import type { GalaxyRouteDTO } from "@shared/types";
import type {
  CodexMapKind,
  CodexMapRegionSummaryDTO,
  CodexMapRegionsDTO,
  CodexMapSystemDTO,
} from "@shared/dto/codexMap.js";
import type { Drawer } from "../galaxy3d/mapConstants";
import { FilterDrawer, NavRouteDrawer, SearchDrawer, StationsDrawer } from "../galaxy3d/InlineDrawers";
import type { EngineRef, Setter } from "./mapTypes";

export function GalaxyDrawers({
  drawer,
  setDrawer,
  engine,
  route,
  selection,
  go,
  expField,
  setExpField,
  expPlanKeys,
  setExpPlanKeys,
  expPlan,
  setExpPlan,
  csTab,
  setCsTab,
  csFrom,
  csOwnPick,
  extraSet,
  setJumpRows,
  setJumpPicked,
  finderAround,
  onFinderHits,
  setFinderPicked,
  setNeutronHops,
  readRoute,
  setNavShown,
  filter,
  setFilter,
  filterMatched,
  filterBusy,
  onApply,
  commanderRegionId,
  search,
  codexOn,
  codexKind,
  setCodexKind,
  codexRegion,
  setCodexRegion,
  codexRegions,
  codexSummary,
  codexSystems,
}: {
  drawer: Drawer;
  setDrawer: Setter<Drawer>;
  engine: EngineRef;
  route: GalaxyRouteDTO | null;
  selection: Selection | null;
  go: (g: { x: number; y: number; z: number }, distance: number, sel?: Selection) => void;
  expField: ExpeditionFieldDTO | null;
  setExpField: Setter<ExpeditionFieldDTO | null>;
  expPlanKeys: string[];
  setExpPlanKeys: Setter<string[]>;
  expPlan: ExpeditionPlanDTO | null;
  setExpPlan: Setter<ExpeditionPlanDTO | null>;
  csTab: CarriersStationsTab;
  setCsTab: Setter<CarriersStationsTab>;
  csFrom: { x: number; y: number; z: number } | null;
  csOwnPick: RefObject<string>;
  extraSet: Record<GalaxyLayerKind, (v: boolean) => void>;
  setJumpRows: Setter<JumpRow[]>;
  setJumpPicked: Setter<JumpRow | null>;
  finderAround: { name: string; x: number; y: number; z: number } | null;
  onFinderHits: (hits: FinderHit[], refs: FinderResult["references"]) => void;
  setFinderPicked: Setter<FinderHit | null>;
  setNeutronHops: Setter<NeutronMark[]>;
  readRoute: () => void;
  setNavShown: Setter<NavRouteSystemDTO[]>;
  filter: GalaxyFilterState;
  setFilter: Setter<GalaxyFilterState>;
  filterMatched: number | null;
  filterBusy: boolean;
  onApply: (applied: GalaxySearchApplied | null) => void;
  commanderRegionId: number | null;
  search: GalaxySearchApplied | null;
  codexOn: boolean;
  codexKind: CodexMapKind;
  setCodexKind: Setter<CodexMapKind>;
  codexRegion: string | null;
  setCodexRegion: Setter<string | null>;
  codexRegions: CodexMapRegionsDTO | null;
  codexSummary: CodexMapRegionSummaryDTO | undefined;
  codexSystems: Map<string, CodexMapSystemDTO>;
}) {
  // Drawers load when first opened (galaxy3d/lazyDrawers.tsx); one at a time is open.
  return (
    <Suspense fallback={<DrawerLoading />}>
    {drawer === "expedition" ? (
      <ExpeditionDrawer
        ship={route?.position ?? null}
        selected={selection ? { x: selection.x, y: selection.y, z: selection.z } : null}
        field={expField}
        setField={setExpField}
        planKeys={expPlanKeys}
        setPlanKeys={setExpPlanKeys}
        plan={expPlan}
        setPlan={setExpPlan}
        onFocus={(b) =>
          go(b.center, Math.max(300, b.cubeLy * 6), {
            kind: "marker",
            layer: "expedition",
            id: b.key,
            ...b.center,
          })
        }
      />
    ) : null}

    {drawer === "stations" ? (
      <StationsDrawer
        tab={csTab}
        setTab={setCsTab}
        from={csFrom}
        onPick={(p: CarriersStationsPick) => {
          const at = p.at;
          csOwnPick.current = `${at.x.toFixed(1)},${at.y.toFixed(1)},${at.z.toFixed(1)}`;
          if (p.kind === "carrier") extraSet.carriers(true);
          if (p.kind === "station") extraSet.stations(true);
          engine.current?.flyTo(at, 400);
          if (p.kind === "station" && p.stationSys != null)
            engine.current?.select({ kind: "marker", layer: "x-stations", id: String(p.stationSys), ...at });
        }}
      />
    ) : null}

    {drawer === "jumponium" ? (
      <JumponiumDrawer
        onRows={setJumpRows}
        shipKey={
          route?.position
            ? `${Math.round(route.position.x)},${Math.round(route.position.y)},${Math.round(route.position.z)}`
            : ""
        }
        onPick={(r) => {
          setJumpPicked(r);
          const at = { x: r.x, y: r.y, z: r.z };
          engine.current?.flyTo(at, 300);
          engine.current?.select({ kind: "marker", layer: "jumponium", id: r.id, ...at });
        }}
      />
    ) : null}

    {drawer === "finder" ? (
      <FinderDrawer
        picked={finderAround}
        onHits={onFinderHits}
        onPick={(h) => {
          setFinderPicked(h);
          const at = { x: h.x, y: h.y, z: h.z };
          engine.current?.flyTo(at, 250);
          engine.current?.select({ kind: "marker", layer: "finder", id: h.id64, ...at });
        }}
      />
    ) : null}

    {drawer === "neutron" ? (
      <NeutronDrawer
        onRoute={setNeutronHops}
        onFocus={(p) => engine.current?.flyTo({ x: p.x, y: p.y, z: p.z }, 400)}
      />
    ) : null}

    {drawer === "spansh" ? (
      <SpanshRouteDrawer
        onRoute={setNeutronHops}
        onFocus={(p) => engine.current?.flyTo({ x: p.x, y: p.y, z: p.z }, 400)}
        onOpenNeutron={() => withTransition(() => setDrawer("neutron"))}
      />
    ) : null}

    {drawer === "navroute" ? (
      <NavRouteDrawer
        next={route?.navRoute ?? []}
        readRoute={readRoute}
        onShown={setNavShown}
        onFly={(s) => engine.current?.flyTo({ x: s.pos[0], y: s.pos[1], z: s.pos[2] }, 250)}
      />
    ) : null}

    {drawer === "filter" ? (
      <FilterDrawer value={filter} onChange={setFilter} matched={filterMatched} busy={filterBusy} />
    ) : null}

    {drawer === "search" ? (
      <SearchDrawer onApply={onApply} commanderRegionId={commanderRegionId} search={search} />
    ) : null}

    {codexOn ? (
      <CodexMenu
        engine={engine}
        route={route}
        codexKind={codexKind}
        setCodexKind={setCodexKind}
        codexRegion={codexRegion}
        setCodexRegion={setCodexRegion}
        codexRegions={codexRegions}
        codexSummary={codexSummary}
        codexSystems={codexSystems}
      />
    ) : null}
    </Suspense>
  );
}
