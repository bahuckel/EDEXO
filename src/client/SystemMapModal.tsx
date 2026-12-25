import { isBool, usePersistedState } from "./usePersistedState";
import { withTransition } from "./motion";
import { SNAPSHOT_SYSTEM_CLASS } from "./panelSnapshot";
import { SnapshotButton } from "./SnapshotButton";
import type { NotableBodyInfo } from "@shared/types";
import { DScanBodiesBadge } from "./DScanBodiesBadge";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { memoOnSnapSlice, type SnapSlice } from "./snapSlice";
import { DetailBody } from "./PlanetQuickFactsPopup";
import { recordMarksByBodyId } from "./noticesClient";
import { ModalHead } from "./ui/ModalHead";
import { useModal, useScreenRole } from "./ui/useModal";
import {
  computeSystemMapLayout,
  neighbourInDirection,
  orbitChain,
  type MapItem,
  type MapLayout,
} from "./systemMapLayout";
import {
  MAP_BG,
  GGG_GREEN,
  MAP_BLUE,
  SystemMapDefs,
  SystemMapDrawing,
  SystemMapGrid,
  bodyColours,
} from "./SystemMapDrawing";
import { STAR_COLOURS } from "./starLook";
import { BELT_COLOURS, BeltDetail } from "./systemMapBelts";
import { RadarPrompt } from "./RadarPrompt";
import { CopySystemButton } from "./CopySystemButton";
import { EDEXO_SYSMAP_SIDE_LS, readLsBool, writeLsBool } from "./lsPrefs";
import { useSteppedSvg } from "./useSteppedSvg";
import { IDENTITY, useMapViewport, type MapViewport } from "./useMapViewport";
import { fmtCrExact } from "@shared/format";

function notableBodyIsTerraformable(n: NotableBodyInfo): boolean {
  return n.tag.toLowerCase().includes("terraformable");
}

/** A tiny drawing for the legend, in the map's own colours. */
function Swatch({ children }: { children: React.ReactNode }) {
  return (
    <svg className="system-map-legend-svg" viewBox="-9 -9 18 18" width="18" height="18" aria-hidden="true">
      {children}
    </svg>
  );
}

function BodySwatch({ label }: { label: string }) {
  const c = bodyColours(label);
  return (
    <Swatch>
      <circle r={6.5} fill={c.fill} stroke={c.stroke} strokeWidth={1.4} />
    </Swatch>
  );
}

/**
 * What the map draws, said in words — in the map's own colours, so a change to one cannot leave
 * the other describing the old look.
 */
function SystemMapLegend({ plusMinCr, plusPlusMinCr }: { plusMinCr: number; plusPlusMinCr: number }) {
  const stars: [string, keyof typeof STAR_COLOURS][] = [
    ["O B A", "B"],
    ["F G", "G"],
    ["K", "K"],
    ["M", "M"],
    ["L", "L"],
    ["T Y", "T"],
    ["White dwarf", "D"],
    ["Neutron", "N"],
    ["Black hole", "H"],
  ];
  // Foldable, remembered (owner, 2026-10-04, plan 3.7): once learnt, the map gets the room back.
  const [open, setOpen] = usePersistedState("systemMap.legendOpen", true, isBool);
  return (
    <details
      className="system-map-legend"
      open={open}
      onToggle={(ev) => setOpen((ev.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="system-map-legend-summary small-caps dim">Legend</summary>
      <div className="system-map-legend-row">
        <span className="dim small-caps">Stars</span>
        {stars.map(([label, k]) => (
          <span className="system-map-legend-item" key={label}>
            <Swatch>
              <circle r={7} fill={STAR_COLOURS[k].core} stroke={STAR_COLOURS[k].edge} strokeWidth={2} />
            </Swatch>
            {label}
          </span>
        ))}
      </div>
      <div className="system-map-legend-row">
        <span className="dim small-caps">Bodies</span>
        {(
          [
            ["Earth-like", "ELW"],
            ["Water", "WW"],
            ["Ammonia", "AW"],
            ["Icy (I, RI)", "I"],
            ["Rocky / metal (R, HMC, MR)", "HMC"],
            ["Gas giant", "GG"],
            ["Not yet scanned", "?"],
          ] as const
        ).map(([label, k]) => (
          <span className="system-map-legend-item" key={label}>
            <BodySwatch label={k} />
            {label}
          </span>
        ))}
      </div>
      <div className="system-map-legend-row">
        <span className="dim small-caps">Asteroid belts</span>
        {(
          [
            ["Rocky", "rocky"],
            ["Metal rich", "metalrich"],
            ["Metallic", "metallic"],
            ["Icy", "icy"],
          ] as const
        ).map(([label, k]) => (
          <span className="system-map-legend-item" key={label}>
            <Swatch>
              {[
                [-4.5, 2.5, 2.4],
                [1.5, -3.5, 3],
                [4.5, 3.5, 2],
              ].map(([x, y, r], i) => (
                <g key={i} transform={`translate(${x} ${y}) scale(${r})`}>
                  <path d="M -1 -0.3 L -0.3 -0.9 L 0.7 -0.7 L 1 0.1 L 0.5 0.9 L -0.6 0.7 Z" fill={BELT_COLOURS[k].dark} />
                  <path d="M -0.9 -0.3 L -0.3 -0.8 L 0.4 -0.6 L 0.4 0.1 L -0.1 0.5 L -0.6 0.4 Z" fill={BELT_COLOURS[k].lit} />
                </g>
              ))}
            </Swatch>
            {label}
          </span>
        ))}
      </div>
      <div className="system-map-legend-row system-map-legend-row--marks">
        <span className="system-map-legend-item">
          <Swatch>
            <circle r={4.5} fill="#123a44" />
            <circle r={6.8} fill="none" stroke={MAP_BLUE} strokeWidth={1.5} />
          </Swatch>
          atmosphere
        </span>
        <span className="system-map-legend-item">
          <Swatch>
            <circle r={4.5} fill="#123a44" />
            <path
              d="M 3.4 5.9 A 6.8 6.8 0 1 1 3.4 -5.9"
              fill="none"
              stroke={MAP_BLUE}
              strokeWidth={1.8}
              strokeLinecap="round"
            />
          </Swatch>
          landable
        </span>
        <span className="system-map-legend-item">
          <span className="system-map-legend-badge">3</span> biological signals
        </span>
        <span className="system-map-legend-item">
          <Swatch>
            <circle r={4.5} fill="#2a3b4d" />
            <circle r={7} fill="none" stroke={GGG_GREEN} strokeWidth={1.6} />
          </Swatch>
          <Swatch>
            <circle r={4.5} fill="#2a3b4d" />
            <circle r={7} fill="none" stroke={GGG_GREEN} strokeWidth={1.6} strokeDasharray="3 2" />
          </Swatch>
          green gas giant: confirmed or catalogued / a guess
        </span>
        <span className="system-map-legend-item">
          <span className="system-map-legend-badge system-map-legend-badge--x5">3 ×5</span> first footfall
          pays ×5
        </span>
        <span className="system-map-legend-item">
          <span className="system-map-legend-you" aria-hidden="true">
            ▼
          </span>
          you are here
        </span>
        <span className="system-map-legend-item">
          <b>×</b> barycentre (a pair's shared centre)
        </span>
        <span className="system-map-legend-item">
          <b>*</b> terraformable
        </span>
        <span className="system-map-legend-item">
          <b>+</b> / <b>++</b> exobiology ≥ {plusMinCr.toLocaleString("en-US")} / {fmtCrExact(plusPlusMinCr)}
          · <b>+</b> on a star: scoopable
        </span>
      </div>
      <div className="system-map-legend-row dim">
        Scroll to zoom at the cursor · drag to pan · click a body or belt for its data · arrow keys move between
        bodies · + / − zoom · 0 or double-click fits the map
      </div>
    </details>
  );
}

/** Put a body back in view when the keyboard moved to one off the screen. */
function keepInView(vp: MapViewport, layout: MapLayout, it: MapItem): void {
  const s = vp.view.scale;
  const x = s * it.cx + vp.view.tx;
  const y = s * it.cy + vp.view.ty;
  const mx = layout.width * 0.08;
  const my = layout.height * 0.08;
  const inX = x > layout.minX + mx && x < layout.minX + layout.width - mx;
  const inY = y > layout.minY + my && y < layout.minY + layout.height - my;
  if (inX && inY) return;
  vp.setView({
    scale: s,
    tx: inX ? vp.view.tx : layout.minX + layout.width / 2 - s * it.cx,
    ty: inY ? vp.view.ty : layout.minY + layout.height / 2 - s * it.cy,
  });
}

const SYSTEM_MAP_FIELDS = [
  "systemMap",
  "viewingSystemName",
  "viewingSystemAddress",
  "currentSystemAddress",
  "uiSelectedBodyKey",
  "dScanBodies",
  "notableBodies",
  "exoMapTierPlusMinCr",
  "exoMapTierPlusPlusMinCr",
  "notices",
] as const;

/**
 * Re-rendered when the map or what it marks changes, not on every push (plan 2.2, Opus 23 + Fable
 * 9.3): with the map open, a fuel tick redrew every body on it (snapSlice.ts).
 */
export const SystemMapModal = memoOnSnapSlice(SYSTEM_MAP_FIELDS, function SystemMapModal({
  snap,
  onClose,
  onGoToBioBody,
}: {
  snap: SnapSlice<(typeof SYSTEM_MAP_FIELDS)[number]>;
  onClose: () => void;
  onGoToBioBody: (bodyKey: string) => void;
}) {
  const map = snap.systemMap;
  const systemTitleName =
    map?.starSystem?.trim() ||
    snap.viewingSystemName?.trim() ||
    (snap.viewingSystemAddress != null ? `System ${snap.viewingSystemAddress}` : "");
  const mapHeading =
    systemTitleName.length > 0 ? (
      <>
        System map
        <span className={SNAPSHOT_SYSTEM_CLASS}>
          {" "}- {systemTitleName}
          {map?.starSystem?.trim() || snap.viewingSystemName?.trim() ? (
            <CopySystemButton system={systemTitleName} />
          ) : null}
        </span>
      </>
    ) : (
      "System map"
    );
  const layout = useMemo(
    () => (map ? computeSystemMapLayout(map.tree, map.starSystem ?? "", map.detailsByBodyId) : null),
    [map],
  );
  const layoutKey = layout != null ? `${map?.systemAddress}:${layout.width}x${layout.height}` : "";
  const vp = useMapViewport(undefined, { maxScale: 40, bindKey: layoutKey });

  useSteppedSvg(vp.svgRef, layout != null && layout.width > 0);

  const detailOf = useCallback((id: number) => map?.detailsByBodyId[String(id)], [map]);

  /** How many drawn bodies carry biology / can be landed on — the counts beside the filters. */
  const counts = useMemo(() => {
    let bio = 0;
    let land = 0;
    for (const it of layout?.items ?? []) {
      const d = detailOf(it.id);
      if (d?.hasExobiology) bio++;
      if (d?.landable) land++;
    }
    return { bio, land };
  }, [layout, detailOf]);

  /**
   * Fade what a filter leaves out rather than removing it: the tree keeps its shape, so a bio moon
   * under a barren planet is still found where it belongs. Stars and barycentres never fade — they
   * are the scaffolding.
   */
  const [bioOnly, setBioOnly] = usePersistedState("systemMap.bioOnly", false, isBool);
  const [landOnly, setLandOnly] = usePersistedState("systemMap.landOnly", false, isBool);
  /** The body panel folds to a strip with an arrow, so the map can take the whole width. */
  const [sideOpen, setSideOpen] = useState(() => readLsBool(EDEXO_SYSMAP_SIDE_LS, true));
  const toggleSide = useCallback(() => {
    setSideOpen((o) => {
      writeLsBool(EDEXO_SYSMAP_SIDE_LS, !o);
      return !o;
    });
  }, []);
  const dimmed = useCallback(
    (it: MapItem) => {
      if (it.kind === "star" || it.kind === "hub" || it.kind === "bary") return false;
      const d = detailOf(it.id);
      return (bioOnly && !d?.hasExobiology) || (landOnly && !d?.landable);
    },
    [bioOnly, landOnly, detailOf],
  );

  /** The selected body opens where the ship is, else on the body the main panel shows. */
  const initialId = useMemo(() => {
    const here = layout?.items.find((it) => it.node.youAreHere);
    if (here) return here.id;
    const key = snap.uiSelectedBodyKey;
    if (!key) return null;
    const id = Number(key.slice(key.lastIndexOf(":") + 1));
    return Number.isFinite(id) && layout?.items.some((it) => it.id === id) ? id : null;
    // Only when the system changes — a new snapshot of the same system keeps the commander's pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map?.systemAddress]);
  const [selectedId, setSelectedId] = useState<number | null>(initialId);
  const [hoverId, setHoverId] = useState<number | null>(null);
  /*
    The same two functions for the map's life, so the bodies' memo holds: inline, every render handed
    each of the ~30 drawn bodies new ones and redrew them all. A click ending a pan is read from a ref.
  */
  const panningRef = useRef(false);
  panningRef.current = vp.panning;
  const selectBody = useCallback((it: MapItem) => {
    if (!panningRef.current) setSelectedId(it.id);
  }, []);
  const selectBelt = useCallback((id: number) => {
    if (!panningRef.current) setSelectedId(id);
  }, []);
  const hoverBody = useCallback((it: MapItem | null) => setHoverId(it?.id ?? null), []);
  // Before the map shows: after it, a click on a body just drawn was taken back.
  useLayoutEffect(() => {
    setSelectedId(initialId);
    vp.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map?.systemAddress]);

  const chain = useMemo(
    () => (layout ? orbitChain(layout, hoverId ?? selectedId) : new Set<number>()),
    [layout, hoverId, selectedId],
  );
  const selectedItem = layout?.items.find((it) => it.id === selectedId) ?? null;
  const selectedBelt = selectedItem ? null : (layout?.belts.find((b) => b.id === selectedId) ?? null);
  const selectedDetail = selectedId != null ? detailOf(selectedId) : undefined;
  // Records broken in this system: a gold ring on the map, the record in gold in the side panel.
  const notices = snap.notices;
  const records = useMemo(() => recordMarksByBodyId({ notices }), [notices]);

  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();

  const onKeyDown = useCallback(
    (ev: React.KeyboardEvent) => {
      if (!layout) return;
      const t = ev.target as HTMLElement;
      if (t.closest("input, textarea, select")) return;
      const centre = { x: layout.minX + layout.width / 2, y: layout.minY + layout.height / 2 };
      if (ev.key === "+" || ev.key === "=") vp.zoomBy(1.3, centre);
      else if (ev.key === "-" || ev.key === "_") vp.zoomBy(1 / 1.3, centre);
      else if (ev.key === "0") vp.reset();
      else if (ev.key.startsWith("Arrow")) {
        const dir = ev.key.slice(5).toLowerCase() as "left" | "right" | "up" | "down";
        const from =
          selectedItem ??
          [...layout.items]
            .filter((it) => it.kind !== "bary")
            .sort((a, b) => a.cy - b.cy || a.cx - b.cx)[0] ??
          null;
        if (!from) return;
        const next = selectedItem ? neighbourInDirection(layout.items, from, dir) : from;
        if (next) {
          setSelectedId(next.id);
          keepInView(vp, layout, next);
        }
      } else return;
      ev.preventDefault();
    },
    [layout, vp, selectedItem],
  );

  const prepareSnapshot = useCallback(async () => {
    const prev = vp.view;
    const hovered = hoverId;
    vp.setView(IDENTITY);
    setHoverId(null);
    // Let React paint the fitted map before the camera clones it (no rAF: it stalls in a hidden window).
    await new Promise((res) => setTimeout(res, 60));
    return () => {
      vp.setView(prev);
      setHoverId(hovered);
    };
  }, [vp, hoverId]);

  if (!map || !layout || layout.width <= 0) {
    return (
      <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
        <div
          ref={dialogRef}
          tabIndex={-1}
          className="modal-panel system-map-panel"
          {...screenRole}
          onClick={(ev) => ev.stopPropagation()}
        >
          <ModalHead
            title={mapHeading}
            onClose={onClose}
            helpTitle="What the system map shows"
            help={<SystemMapHelp />}
          />
          <div className="modal-body">
            {!map ? (
              snap.dScanBodies && snap.dScanBodies.honked !== false && snap.dScanBodies.total > 0 ? (
                <RadarPrompt title={`${snap.dScanBodies.total} ${snap.dScanBodies.total === 1 ? "body" : "bodies"} found`}>
                  The honk counted them. Open the FSS and scan them, and the map draws itself as they come in.
                </RadarPrompt>
              ) : (
                <RadarPrompt title="Nothing known in the current system">
                  Start with a “honk” (D-Scan) to see how many bodies there are in the system, and its stars.
                </RadarPrompt>
              )
            ) : (
              <p className="dim">No layout data.</p>
            )}
            {snap.dScanBodies ? (
              <div className="system-map-dscan-wrap">
                <DScanBodiesBadge d={snap.dScanBodies} />
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const vb = `${layout.minX} ${layout.minY} ${layout.width} ${layout.height}`;

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-panel system-map-panel system-map-panel--wide"
        {...screenRole}
        onClick={(ev) => ev.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <ModalHead
          title={mapHeading}
          onClose={onClose}
          helpTitle="What the system map shows"
          help={<SystemMapHelp />}
          tools={<SnapshotButton what="system-map" className="system-map-snapshot" prepare={prepareSnapshot} />}
        />
        <div className="system-map-totals card-neon">
          <div>
            <div className="dim small-caps">System FSS Value:</div>
            <div className="system-map-total-val">{fmtCrExact(map.approxSystemFssValue)}</div>
          </div>
          <div>
            <div className="dim small-caps">System DSS Value:</div>
            <div className="system-map-total-val">{fmtCrExact(map.approxSystemDssValue)}</div>
          </div>
          <div>
            <div className="dim small-caps">Current value</div>
            <div className="system-map-total-val">
              {fmtCrExact(map.journalExplorationSaleCreditsFocused)}
            </div>
          </div>
          {map.exoTotal ? (
            <div
              title={`Every body's biology payout range added up: ${map.exoTotal.bodies} ${
                map.exoTotal.bodies === 1 ? "body" : "bodies"
              }, ${map.exoTotal.signals} signals. The floor sells the cheapest candidate of each signal, the ceiling the priciest.`}
            >
              <div className="dim small-caps">System exobiology:</div>
              <div className="system-map-total-val">
                {map.exoTotal.minCr === map.exoTotal.maxCr
                  ? fmtCrExact(map.exoTotal.minCr)
                  : `${fmtCrExact(map.exoTotal.minCr)} – ${fmtCrExact(map.exoTotal.maxCr)}`}
              </div>
            </div>
          ) : null}
        </div>
        {snap.dScanBodies ? (
          <div className="system-map-dscan-wrap">
            <DScanBodiesBadge d={snap.dScanBodies} />
          </div>
        ) : null}

        {snap.notableBodies.length > 0 ? (
          <div className="system-map-notable card-neon" onClick={(ev) => ev.stopPropagation()}>
            <div className="system-map-notable-head">
              <span className="dim small-caps">Notable bodies</span>
            </div>
            <div className="system-map-notable-pills" role="list">
              {snap.notableBodies.map((n, i) => (
                <button
                  type="button"
                  role="listitem"
                  key={`${n.systemAddress}-${n.bodyId}-${i}`}
                  className={`system-map-notable-pill${n.dssMapped ? " system-map-notable-pill--dss" : " system-map-notable-pill--fss"}${
                    n.bodyId === selectedId ? " is-selected" : ""
                  }`}
                  title={
                    (n.sold ? "Data sold — " : "") +
                    (n.dssMapped
                      ? "DSS complete in merged journal (SAAScanComplete)"
                      : "Scan in journal — DSS not complete for this body")
                  }
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setSelectedId(n.bodyId);
                    const it = layout.items.find((x) => x.id === n.bodyId);
                    if (it) keepInView(vp, layout, it);
                  }}
                >
                  <span className="system-map-notable-body">
                    {notableBodyIsTerraformable(n) ? (
                      <span className="system-map-notable-tf-star">*</span>
                    ) : null}
                    {n.bodyLabelShort}
                  </span>
                  <span className="system-map-notable-tag"> - {n.tag}</span>
                  {n.sold ? <span className="system-map-notable-sold">sold</span> : null}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="system-map-zoom" role="group" aria-label="Map zoom and filters">
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() =>
              vp.zoomBy(1 / 1.3, { x: layout.minX + layout.width / 2, y: layout.minY + layout.height / 2 })
            }
            aria-label="Zoom out"
          >
            −
          </button>
          <span className="system-map-zoom-val">{Math.round(vp.view.scale * 100)}%</span>
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() =>
              vp.zoomBy(1.3, { x: layout.minX + layout.width / 2, y: layout.minY + layout.height / 2 })
            }
            aria-label="Zoom in"
          >
            +
          </button>
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => vp.reset()} title="Fit the whole map in the window">
            Fit
          </button>
          <label className="system-map-bioonly">
            <input type="checkbox" checked={bioOnly} onChange={(e) => setBioOnly(e.target.checked)} />
            <span>
              Biology only <span className="dim">({counts.bio})</span>
            </span>
          </label>
          <label className="system-map-bioonly">
            <input type="checkbox" checked={landOnly} onChange={(e) => setLandOnly(e.target.checked)} />
            <span>
              Landable only <span className="dim">({counts.land})</span>
            </span>
          </label>
        </div>

        <div className="system-map-body">
          <div className="system-map-svg-wrap" style={{ background: MAP_BG }}>
            <svg
              ref={vp.svgRef}
              className="system-map-svg"
              viewBox={vb}
              preserveAspectRatio="xMidYMid meet"
              onPointerDown={vp.handlers.onPointerDown}
              onPointerMove={vp.handlers.onPointerMove}
              onPointerUp={vp.handlers.onPointerUp}
              onDoubleClick={vp.handlers.onDoubleClick}
              onClick={() => {
                if (!vp.panning) setSelectedId(null);
              }}
              style={{ cursor: vp.panning ? "grabbing" : "grab" }}
              role="img"
              aria-label={`System map of ${systemTitleName}`}
            >
              <SystemMapDefs />
              <g transform={vp.transform}>
                <SystemMapGrid layout={layout} />
                <SystemMapDrawing
                  layout={layout}
                  map={map}
                  dimmed={dimmed}
                  selectedId={selectedId}
                  recordIds={records}
                  chain={chain}
                  onSelect={selectBody}
                  onSelectBelt={selectBelt}
                  onHover={hoverBody}
                />
              </g>
            </svg>
          </div>
          <aside
            className={`system-map-side card-neon${sideOpen ? "" : " system-map-side--closed"}`}
            aria-label="Selected body"
          >
            <button
              type="button"
              className="system-map-side-toggle"
              onClick={toggleSide}
              aria-expanded={sideOpen}
              aria-label={sideOpen ? "Hide the body panel" : "Show the body panel"}
              title={sideOpen ? "Hide the body panel" : "Show the body panel"}
            >
              <span className="system-map-side-arrow" aria-hidden="true">
                ❯
              </span>
            </button>
            <div className="system-map-side-content" aria-hidden={!sideOpen}>
              {selectedDetail ? (
                <DetailBody
                  detail={selectedDetail}
                  onGoToBioBody={onGoToBioBody}
                  records={selectedId != null ? records.get(selectedId) : undefined}
                />
              ) : selectedBelt ? (
                <BeltDetail belt={selectedBelt.belt} starName={selectedBelt.starName} />
              ) : selectedItem ? (
                <div className="body-detail-stack">
                  <h4 className="body-detail-title">{selectedItem.node.bodyName || "Barycentre"}</h4>
                  <p className="dim small">
                    {selectedItem.inferred
                      ? "A barycentre worked out from the body names — the journal has not placed these bodies yet."
                      : "No journal detail for this body yet: FSS or DSS it and its data appears here."}
                  </p>
                </div>
              ) : (
                <p className="dim small system-map-side-hint">
                  Click a body — or move with the arrow keys — to see its data here.
                </p>
              )}
            </div>
          </aside>
        </div>

        <SystemMapLegend plusMinCr={snap.exoMapTierPlusMinCr} plusPlusMinCr={snap.exoMapTierPlusPlusMinCr} />
      </div>
    </div>
  );
});

/** Behind the "?" beside the × (owner, 2026-10-23). */
function SystemMapHelp() {
  return (
    <>
      <p>
        The system drawn from your journal, laid out by what orbits what, with each body's data from the FSS and
        detailed scans the journal holds. With nothing known about the system yet there is nothing to draw: start
        with a honk (D-Scan).
      </p>
      <p>
        Each star has the surface of its class: spots on cool and young ones, large slow cells on giants, jets on
        neutron stars and white dwarfs. Its asteroid belts stand between the planets where they really lie, in the
        colour of their type: click one for its size and mass.
      </p>
      <p>
        <strong>System FSS Value</strong> and <strong>System DSS Value</strong> are rough estimates of what the
        whole system's scans are worth; <strong>Current value</strong> is the unsold exploration data for this
        system in your journal. Notable bodies are listed above the map: click one to select it.
      </p>
      <p>
        Drag to move the map and use the wheel or <strong>−</strong> / <strong>+</strong> to zoom;{" "}
        <strong>Fit</strong>, a double-click or <strong>0</strong> shows the whole system again. Click a body, or
        move between bodies with the arrow keys, to see its data in the side panel. <strong>Biology only</strong>{" "}
        and <strong>Landable only</strong> dim the other bodies. The Legend explains the colours and marks.
      </p>
    </>
  );
}
