/**
 * Plan from EDSY → side by side (owner 2026-12-18: "Engineering build vs build comparison, same page - EDSY/SLEF vs
 * current build"): the totals both carry, the combat and flight numbers worked out for both ("shields, damage per
 * second, everything"), then every slot, the ship picked above on the left and the pasted build on the right, the
 * differences marked; a slot's values (what the engineering changed) open under it.
 */
import { Fragment, useEffect, useMemo, useState } from "react";
import type { EngShip } from "@shared/engineeringState";
import { shipTypeName } from "@shared/shipNames";
import type { ShipStatsData } from "@shared/shipStats";
import {
  compareBuild,
  compareCombat,
  compareModifiers,
  compareStats,
  type CombatRow,
  type CompareRow,
  type SideModule,
  type SlotDiff,
  type StatRow,
} from "./compareBuilds";
import { fmtModValue as fmtNum, modifierWords as words, type EngData } from "./engData";
import type { PlanBuild } from "./planImport";

const DIFF_TEXT: Record<SlotDiff, string> = {
  same: "",
  engineering: "engineering differs",
  module: "another module",
  buildOnly: "only in the build",
  shipOnly: "empty in the build",
};


/** The ships' and modules' base values (data/engineering/shipstats.json), fetched once; null while away or missing. */
let statsOnce: Promise<ShipStatsData | null> | null = null;
function loadShipStats(): Promise<ShipStatsData | null> {
  statsOnce ??= fetch("/api/engineering/shipstats")
    .then((r) => (r.ok ? (r.json() as Promise<ShipStatsData>) : null))
    .catch(() => null)
    .then((d) => {
      if (!d) statsOnce = null; // asked again next time
      return d;
    });
  return statsOnce;
}

function useShipStatsData(): ShipStatsData | null {
  const [d, setD] = useState<ShipStatsData | null>(null);
  useEffect(() => {
    let live = true;
    void loadShipStats().then((x) => {
      if (live) setD(x);
    });
    return () => {
      live = false;
    };
  }, []);
  return d;
}

const fmtCombat = (v: number | null, r: Pick<CombatRow, "digits" | "unit" | "percent">): string => {
  if (v == null) return "—";
  if (v === Infinity) return "no limit";
  const n = r.percent ? v * 100 : v;
  const text = Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: r.digits, maximumFractionDigits: r.digits });
  return `${n < 0 && Number(text) !== 0 ? "−" : ""}${text}${r.percent ? " %" : r.unit ? ` ${r.unit}` : ""}`;
};

function CombatTable({ rows, shipName, buildName }: { rows: CombatRow[]; shipName: string; buildName: string }) {
  return (
    <div className="eng-cmp__scroll">
      <table className="eng-total eng-cmp__stats eng-cmp__combat">
        <thead>
          <tr>
            <th>Combat and flight</th>
            <th className="eng-num">{shipName}</th>
            <th className="eng-num">{buildName}</th>
            <th className="eng-num">Build vs ship</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const finite = r.ship != null && r.build != null && Number.isFinite(r.ship) && Number.isFinite(r.build);
            const d = finite ? r.build! - r.ship! : null;
            const shown = d == null ? "" : fmtCombat(Math.abs(d), r);
            const zero = d == null || /^0(\.0+)?( |$)/.test(shown);
            const cls = zero || r.better === 0 ? "" : d! * r.better > 0 ? "is-good" : "is-bad";
            return (
              <tr key={r.key} className={r.label.startsWith("  ") ? "eng-cmp__sub" : undefined}>
                <th scope="row" title={r.title}>
                  {r.label.trim()}
                </th>
                <td className="eng-num">{fmtCombat(r.ship, r)}</td>
                <td className="eng-num">{fmtCombat(r.build, r)}</td>
                <td className={`eng-num ${cls}`}>{zero ? "" : `${d! > 0 ? "+" : "−"}${shown}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Under 0.05 %: shown as no change (EDSY rounds its values). */
const tiny = (c: number | null): boolean => c != null && Math.abs(c) < 0.0005;

const fmtStat = (v: number | null, r: Pick<StatRow, "digits" | "unit">): string =>
  v == null ? "—" : `${v.toLocaleString("en-GB", { minimumFractionDigits: r.digits, maximumFractionDigits: r.digits })} ${r.unit}`;

function Side({ m, empty }: { m: SideModule | null; empty: string }) {
  if (!m) return <span className="dim">{empty}</span>;
  return (
    <>
      <span className="eng-cmp__name">{m.name}</span>
      <span className="dim tiny eng-cmp__eng">
        {m.engineering ? (
          <>
            {m.engineering}
            {m.quality != null ? ` (${Math.round(m.quality * 100)} %)` : ""}
            {m.effect ? ` · ${m.effect}` : ""}
          </>
        ) : (
          "not engineered"
        )}
      </span>
    </>
  );
}

function Values({ row }: { row: CompareRow }) {
  const mods = compareModifiers(row);
  if (!mods.length) return <p className="dim tiny">Neither side has engineering values here.</p>;
  return (
    <table className="eng-mods eng-cmp__mods">
      <thead>
        <tr>
          <th>Value</th>
          <th className="eng-num">This ship</th>
          <th className="eng-num">Build</th>
          <th className="eng-num">Build vs ship</th>
        </tr>
      </thead>
      <tbody>
        {mods.map((x) => (
          <tr key={x.label}>
            <td>{words(x.label)}</td>
            <td className="eng-num" title={x.shipBase ? "Not in this side's list: the module's own value" : undefined}>
              {x.text && x.ship == null ? x.text : fmtNum(x.ship)}
              {x.shipBase ? "*" : ""}
            </td>
            <td className="eng-num" title={x.buildBase ? "Not in this side's list: the module's own value" : undefined}>
              {fmtNum(x.build)}
              {x.buildBase ? "*" : ""}
            </td>
            <td className={`eng-num ${x.buildBetter == null || tiny(x.change) ? "" : x.buildBetter ? "is-good" : "is-bad"}`}>
              {x.change == null || tiny(x.change) ? "" : `${x.change > 0 ? "+" : ""}${(x.change * 100).toFixed(1)} %`}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function BuildCompare({ data, build, ship }: { data: EngData; build: PlanBuild; ship: EngShip | null }) {
  const [diffOnly, setDiffOnly] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => compareBuild(data, build, ship), [data, build, ship]);
  const stats = useMemo(() => compareStats(build, ship), [build, ship]);
  const statsData = useShipStatsData();
  const combat = useMemo(() => (statsData ? compareCombat(statsData, build, ship) : []), [statsData, build, ship]);
  if (!ship) return <p className="dim tiny">Pick a ship above to see it beside the build.</p>;
  if (!ship.modules)
    return <p className="dim tiny">{ship.name || shipTypeName(ship.type)} has not been flown since your journals begin, so its modules are not known: board it once.</p>;
  const differs = (r: CompareRow) => r.diff !== "same" || r.valuesDiffer;
  const differ = rows.filter(differs).length;
  const shown = diffOnly ? rows.filter(differs) : rows;
  const shipName = ship.name || shipTypeName(ship.type);
  const buildName = build.name || `${build.from} build`;
  const toggle = (slot: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(slot)) n.delete(slot);
      else n.add(slot);
      return n;
    });
  return (
    <div className="eng-cmp">
      {stats.length ? (
        <div className="eng-cmp__scroll">
          <table className="eng-total eng-cmp__stats">
            <thead>
              <tr>
                <th />
                <th className="eng-num">{shipName}</th>
                <th className="eng-num">{buildName}</th>
                <th className="eng-num">Build vs ship</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((r) => {
                const d = r.ship != null && r.build != null ? r.build - r.ship : null;
                const cls = d == null || d === 0 || r.better === 0 ? "" : d * r.better > 0 ? "is-good" : "is-bad";
                return (
                  <tr key={r.key}>
                    <th scope="row">{r.label}</th>
                    <td className="eng-num">{fmtStat(r.ship, r)}</td>
                    <td className="eng-num">{fmtStat(r.build, r)}</td>
                    <td className={`eng-num ${cls}`}>{d == null || d === 0 ? "" : `${d > 0 ? "+" : "−"}${fmtStat(Math.abs(d), r)}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {combat.length ? <CombatTable rows={combat} shipName={shipName} buildName={buildName} /> : null}
      {stats.some((r) => r.ship == null && r.key !== "value") ? (
        <p className="dim tiny">Totals not read for {shipName} yet: they come with its next Loadout (login, outfitting or a swap).</p>
      ) : null}
      <div className="eng-plan__bar">
        <span className="dim tiny" role="status">
          {differ ? `${differ} of ${rows.length} slots differ.` : `All ${rows.length} slots the same.`}
        </span>
        <label className="dim tiny">
          <input type="checkbox" checked={diffOnly} onChange={(e) => setDiffOnly(e.target.checked)} /> Only the slots that differ
        </label>
      </div>
      <div className="eng-cmp__scroll">
        <table className="eng-engs eng-cmp__table">
          <thead>
            <tr>
              <th>Slot</th>
              <th>{shipName}</th>
              <th>{buildName}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const hasValues = !!(r.ship?.modifiers.length || r.build?.modifiers.length);
              const isOpen = open.has(r.slot);
              return (
                <Fragment key={r.slot}>
                  <tr className={`eng-cmp__row is-${r.diff}${r.valuesDiffer ? " is-values" : ""}`}>
                    <td>
                      {hasValues ? (
                        <button type="button" className="eng-link" aria-expanded={isOpen} onClick={() => toggle(r.slot)} title="The values the engineering changed, side by side">
                          {isOpen ? "▾" : "▸"} {r.title}
                        </button>
                      ) : (
                        r.title
                      )}
                      {r.diff !== "same" ? (
                        <span className="eng-badge is-mid">{DIFF_TEXT[r.diff]}</span>
                      ) : r.valuesDiffer ? (
                        <span className="eng-badge is-dim" title="The same blueprint, grade and experimental; a value apart (another roll, or the tool's own grade value): open the slot to see which">
                          values differ
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <Side m={r.ship} empty="empty" />
                    </td>
                    <td>
                      <Side m={r.build} empty="empty" />
                    </td>
                  </tr>
                  {isOpen ? (
                    <tr className="eng-cmp__values">
                      <td colSpan={3}>
                        <Values row={r} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="dim tiny">
        * not in that side's list: the module's own value. Totals as each side counts them: the game's Loadout, {build.from}'s export.
        Combat and flight worked out the same way for both from each module's values (EDSY's data); every module on, four pips where pips
        matter, a full tank and an empty hold.
      </p>
    </div>
  );
}
