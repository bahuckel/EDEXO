/**
 * The side panel's record of what is selected, one marker layer at a time. Moved out of GalaxyMap3D.tsx
 * (audit 2026-10-22) as a plain function rather than a component, so the element tree is the one the map
 * drew before.
 */
import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { CodexMapRegionSummaryDTO } from "@shared/dto/codexMap.js";
import type { FinderHit } from "@shared/finder";
import { SystemBookmarkButton } from "../BookmarkButton";
import { CopySystemButton } from "../CopySystemButton";
import { targetLabelOf } from "../ExpeditionDrawer";
import { ExpeditionBoxelCard } from "../ExpeditionBoxelCard";
import type { Selection } from "./engineTypes";
import { BoxelSystemCard } from "./BoxelCard";
import { FinderHitCard } from "./FinderHitCard";
import { PredictedStar } from "./PredictedStar";
import { CodexRecord, IndexRecord, MySystemRecord, SectorRecord } from "./GalaxyPanels";
import { jumpLine, type JumpRow } from "./jumpRow";
import { neutronStopLine } from "./neutronMarks";
import { extraPoint, navPoint, type MapLookups } from "./pointLookup";
import { whyLit, type WhyLitContext } from "./whyLit";
import { starTypePhrase } from "@shared/starTypeNames";

export interface SelectionPanelContext extends MapLookups, WhyLitContext {
  go: (g: { x: number; y: number; z: number }, distance: number, sel?: Selection) => void;
  jumpPicked: JumpRow | null;
  finderHitFor: (id: string) => FinderHit | null;
  expPlanKeys: string[];
  setExpPlanKeys: Dispatch<SetStateAction<string[]>>;
  codexSummary: CodexMapRegionSummaryDTO | undefined;
  codexRegion: string | null;
  /** What the panel says of every picked system (SystemMore), under the card's name. */
  more: ReactNode;
}

export function selectionPanel(selection: Selection | null, ctx: SelectionPanelContext) {
  const {
    extraData,
    route,
    navShown,
    jumpById,
    expByKey,
    expField,
    spanshPicked,
    searchHits,
    codexSystems,
    neutronHops,
    go,
    jumpPicked,
    finderHitFor,
    expPlanKeys,
    setExpPlanKeys,
    codexSummary,
    codexRegion,
    boxel,
    more,
  } = ctx;
  if (!selection) return null;
  if (selection.kind === "index")
    return (
      <>
        <IndexRecord ordinal={selection.ordinal} heading more={more} />
        {whyLit(selection, ctx)}
      </>
    );
  if (selection.kind === "sector") {
    return (
      <SectorRecord
        key={selection.key}
        sectorKey={selection.key}
        onPick={(s) => go(s, 400, { kind: "index", ordinal: s.ordinal, x: s.x, y: s.y, z: s.z })}
      />
    );
  }
  if (selection.layer === "you") return <MySystemRecord addr={selection.id} more={more} />;
  if (selection.layer === "boxel") return boxel ? <BoxelSystemCard boxel={boxel} id={selection.id} more={more} /> : null;
  if (selection.layer === "plan") return <IndexRecord ordinal={Number(selection.id)} heading more={more} />;
  if (selection.layer === "neutron") {
    const h = neutronHops[Number(selection.id)];
    return h ? (
      <div>
        <h2 className="g3d-panel__name">
          {h.name} <CopySystemButton system={h.name} />
        </h2>
        <p className="g3d-panel__meta">{neutronStopLine(neutronHops, Number(selection.id))}</p>
        {more}
      </div>
    ) : null;
  }
  if (selection.layer === "jumponium") {
    const r = jumpById.get(selection.id) ?? (jumpPicked?.id === selection.id ? jumpPicked : null);
    return r ? (
      <div>
        {/* A system shown from another screen has no body of its own: its name once. */}
        <h2 className="g3d-panel__name">
          {r.body} {r.body === r.system ? <CopySystemButton system={r.system} /> : null}
        </h2>
        {r.body === r.system ? null : (
          <p className="g3d-panel__meta">
            {r.system} <CopySystemButton system={r.system} />
          </p>
        )}
        {jumpLine(r) ? <p>{jumpLine(r)}</p> : null}
        <p className="dim">
          {[
            r.type,
            r.gravityG != null ? `${r.gravityG.toFixed(2)} g` : null,
            r.distLs != null ? `${Math.round(r.distLs).toLocaleString("en-US")} ls from arrival` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <p className="dim">
          {r.own ? "You scanned it." : r.source ? `${r.source}.` : "From Spansh's dump: the top 1 % of landable bodies for an element."}
        </p>
        {more}
      </div>
    ) : null;
  }
  if (selection.layer === "finder") {
    const h = finderHitFor(selection.id);
    return h ? (
      <>
        <FinderHitCard h={h} />
        {more}
      </>
    ) : null;
  }
  if (selection.layer === "expedition") {
    const b = expByKey.get(selection.id);
    return b ? (
      <ExpeditionBoxelCard
        b={b}
        species={!!expField?.species}
        targetLabel={targetLabelOf(expField?.target)}
        target={expField?.target ?? null}
        visitShare={expField?.visitShare ?? 0}
        openOnly={expField?.open === true}
        ship={route?.position ?? null}
        inPlan={expPlanKeys.includes(b.key)}
        onTogglePlan={() =>
          setExpPlanKeys((k) =>
            k.includes(b.key) ? k.filter((x) => x !== b.key) : [...k, b.key].slice(0, 20),
          )
        }
      />
    ) : null;
  }
  const xs = extraPoint(extraData, selection.layer, selection.id);
  if (xs) {
    return (
      <div>
        <h2 className="g3d-panel__name">{xs.p[3]}</h2>
        <p className="g3d-panel__meta">{xs.meta.label}</p>
        {xs.unconfirmed ? (
          <p className="g3d-unconfirmed g3d-unconfirmed--block">
            Unconfirmed candidate — the model&apos;s guess from Spansh data. Nobody has reported it green in
            the game yet: go and look.
          </p>
        ) : null}
        {xs.detail ? <p className="g3d-panel__note">{xs.detail}</p> : null}
        {xs.system ? (
          <>
            <p>
              {xs.system} <CopySystemButton system={xs.system} />
            </p>
            <p className="g3d-panel__bm">
              <SystemBookmarkButton
                system={xs.system}
                systemAddress={null}
                pos={{ x: xs.p[0], y: xs.p[1], z: xs.p[2] }}
              />
            </p>
          </>
        ) : null}
        {more}
      </div>
    );
  }
  const ns = navPoint(route, navShown, selection.layer, selection.id);
  if (ns) {
    return (
      <div>
        <h2 className="g3d-panel__name">
          {ns.name} <CopySystemButton system={ns.name} />
        </h2>
        <p className="g3d-panel__meta">
          {ns.starClass ? `${starTypePhrase(ns.starClass)} · ` : ""}
          {ns.tag ?? (ns.visited ? "visited" : "on your plotted route, not visited yet")}
        </p>
        {!ns.starClass ? (
          <p className="g3d-panel__meta">
            <PredictedStar name={ns.name} />
          </p>
        ) : null}
        <p className="g3d-panel__bm">
          <SystemBookmarkButton
            system={ns.name}
            systemAddress={ns.address}
            pos={{ x: ns.x, y: ns.y, z: ns.z }}
          />
        </p>
        {more}
        <IndexRecord addr={String(ns.address)} quiet />
      </div>
    );
  }
  if (selection.layer === "spansh") {
    const h = spanshPicked.get(selection.id);
    if (!h) return null;
    const at = { x: h.x!, y: h.y!, z: h.z! };
    return (
      <div>
        <h2 className="g3d-panel__name">
          {h.starSystem} <CopySystemButton system={h.starSystem} />
        </h2>
        <p className="g3d-panel__meta">From {h.from ?? "Spansh"} · not in the galaxy index (no biology recorded there)</p>
        <p className="g3d-panel__meta">
          <PredictedStar name={h.starSystem} />
        </p>
        <p className="g3d-panel__bm">
          <SystemBookmarkButton system={h.starSystem} systemAddress={h.systemAddress} pos={at} />
        </p>
        {more}
      </div>
    );
  }
  if (selection.layer === "search") {
    const h = searchHits.get(selection.id);
    return <IndexRecord addr={selection.id} heading fallbackName={h?.starSystem} more={more} />;
  }
  const c = codexSystems.get(selection.id);
  return c ? <CodexRecord system={c} region={codexSummary?.name ?? codexRegion ?? ""} more={more} /> : null;
}
