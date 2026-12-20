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
import type { EngModifier } from "@shared/engineeringState";
import { engineeredModifiers } from "@shared/engineeringMath";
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

const diffText = (d: SlotDiff, right: string): string => {
  const side = right === "Build" ? "the build" : right;
  return { same: "", engineering: "engineering differs", module: "another module", buildOnly: `only in ${side}`, shipOnly: `empty in ${side}` }[d];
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

export function useShipStatsData(): ShipStatsData | null {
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

/**
 * The numbers side by side in sections (owner 2026-12-20: "needs a slight rework to make it more readable and better
 * structured"): travel, mass and power, shields, hull, weapons, cost; one card each, the ship, the build and the
 * difference, rows that are the same dimmed so the ones that differ stand out.
 */
const SECTIONS: readonly { title: string; keys: readonly string[] }[] = [
  { title: "Travel", keys: ["jump", "maxJumpLy", "fuel2", "fuelMain", "speed", "boost"] },
  { title: "Mass and power", keys: ["mass", "unladenMass", "cargo2", "cargo", "power"] },
  { title: "Shields", keys: ["shield", "shield-kinetic", "shield-thermal", "shield-explosive", "shield-regen", "shield-cells"] },
  { title: "Hull", keys: ["armour", "hull-kinetic", "hull-thermal", "hull-explosive", "hull-caustic", "module-protection"] },
  { title: "Weapons", keys: ["dps", "dps-kinetic", "dps-thermal", "dps-explosive", "dps-absolute", "dps-sustained", "wep-time", "weapon-heat"] },
  { title: "Cost", keys: ["rebuy", "value"] },
];

/** Shorter names inside a section that already says what they are of. */
const SHORT: Record<string, string> = {
  shield: "Strength",
  "shield-kinetic": "Kinetic resistance",
  "shield-thermal": "Thermal resistance",
  "shield-explosive": "Explosive resistance",
  "shield-regen": "Regeneration",
  "shield-cells": "Cells, all of them",
  "hull-kinetic": "Kinetic resistance",
  "hull-thermal": "Thermal resistance",
  "hull-explosive": "Explosive resistance",
  "hull-caustic": "Caustic resistance",
  "dps-sustained": "Damage per second, reloads in",
  "wep-time": "Firing until the capacitor is dry",
};

interface NumRow {
  key: string;
  label: string;
  sub: boolean;
  title?: string;
  ship: string;
  build: string;
  diff: string;
  cls: string;
  same: boolean;
}

function statRow(r: StatRow): NumRow {
  const d = r.ship != null && r.build != null ? r.build - r.ship : null;
  const same = d === 0;
  return {
    key: r.key,
    label: SHORT[r.key] ?? r.label,
    sub: false,
    ship: fmtStat(r.ship, r),
    build: fmtStat(r.build, r),
    diff: d == null || d === 0 ? "" : `${d > 0 ? "+" : "−"}${fmtStat(Math.abs(d), r)}`,
    cls: d == null || d === 0 || r.better === 0 ? "" : d * r.better > 0 ? "is-good" : "is-bad",
    same,
  };
}

function combatRow(r: CombatRow): NumRow {
  const finite = r.ship != null && r.build != null && Number.isFinite(r.ship) && Number.isFinite(r.build);
  const d = finite ? r.build! - r.ship! : null;
  const shown = d == null ? "" : fmtCombat(Math.abs(d), r);
  const zero = d == null || /^0(\.0+)?( |$)/.test(shown);
  return {
    key: r.key,
    label: SHORT[r.key] ?? r.label.trim(),
    sub: r.label.startsWith("  "),
    ...(r.title ? { title: r.title } : {}),
    ship: fmtCombat(r.ship, r),
    build: fmtCombat(r.build, r),
    diff: zero ? "" : `${d! > 0 ? "+" : "−"}${shown}`,
    cls: zero || r.better === 0 ? "" : d! * r.better > 0 ? "is-good" : "is-bad",
    same: d != null && zero,
  };
}

/** What each side is called (2026-12-20: two ships, two builds, or a build before and after the editor). */
export interface SideLabels {
  /** Short column heads ("Ship", "Build", "Now", "Edited"). */
  left: string;
  right: string;
  /** In brackets after each name ("its last Loadout", "from EDSY"). */
  leftNote: string;
  rightNote: string;
}

function SideBySide({ stats, combat, shipName, buildName, labels }: { stats: StatRow[]; combat: CombatRow[]; shipName: string; buildName: string; labels: SideLabels }) {
  // The worked-out totals stand in for the game's (the same on both sides, and an edited build has no game totals).
  const worked: Record<string, string> = { jump: "maxJumpLy", mass: "unladenMass", cargo2: "cargo", fuel2: "fuelMain" };
  const covered = new Set(combat.filter((r) => r.ship != null && r.build != null && worked[r.key]).map((r) => worked[r.key]!));
  const byKey = new Map<string, NumRow>([
    ...stats.filter((r) => !covered.has(r.key)).map((r) => [r.key, statRow(r)] as const),
    ...combat.filter((r) => !worked[r.key] || covered.has(worked[r.key]!)).map((r) => [r.key, combatRow(r)] as const),
  ]);
  // No weapons on either side: no Weapons card (its rows would all read 0 and "no limit").
  const dps = combat.find((r) => r.key === "dps");
  const unarmed = !!dps && !dps.ship && !dps.build;
  const cards = SECTIONS.filter((sec) => !(unarmed && sec.title === "Weapons"))
    .map((sec) => ({ title: sec.title, rows: sec.keys.flatMap((k) => byKey.get(k) ?? []) }))
    .filter((c) => c.rows.length);
  if (!cards.length) return null;
  return (
    <>
      <p className="eng-cmp__legend tiny">
        <span>
          <span className="dim">{labels.left}:</span> <strong>{shipName}</strong> <span className="dim">({labels.leftNote})</span>
        </span>
        <span>
          <span className="dim">{labels.right}:</span> <strong>{buildName}</strong> <span className="dim">({labels.rightNote})</span>
        </span>
        <span className="dim">
          ±: {labels.right} against {labels.left}, green where it is better
        </span>
      </p>
      <div className="eng-cmpcards">
        {cards.map((c) => (
          <section key={c.title} className="eng-cmpcard">
            <table className="eng-cmpcard__table">
              <thead>
                <tr>
                  <th scope="col">{c.title}</th>
                  <th scope="col" className="eng-num">
                    {labels.left}
                  </th>
                  <th scope="col" className="eng-num">
                    {labels.right}
                  </th>
                  <th scope="col" className="eng-num">
                    ±
                  </th>
                </tr>
              </thead>
              <tbody>
                {c.rows.map((r) => (
                  <tr key={r.key} className={`${r.sub ? "eng-cmp__sub" : ""}${r.same ? " is-same" : ""}`}>
                    <th scope="row" title={r.title}>
                      {r.label}
                    </th>
                    <td className="eng-num">{r.ship}</td>
                    <td className="eng-num">{r.build}</td>
                    <td className={`eng-num ${r.cls}`}>{r.diff}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </>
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

function Values({ row, labels }: { row: CompareRow; labels: SideLabels }) {
  const mods = compareModifiers(row);
  if (!mods.length) return <p className="dim tiny">Neither side has engineering values here.</p>;
  return (
    <table className="eng-mods eng-cmp__mods">
      <thead>
        <tr>
          <th>Value</th>
          <th className="eng-num">{labels.left}</th>
          <th className="eng-num">{labels.right}</th>
          <th className="eng-num">±</th>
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

/** Modules whose engineering has no values get them worked out (EDSY's rules); the rest as they are. */
function withValues<M extends { item: string; engineering: { blueprint: string; level: number; quality: number; effect: string | null; modifiers: EngModifier[] } | null }>(
  data: EngData,
  stats: ShipStatsData,
  modules: readonly M[],
): M[] {
  return modules.map((m) =>
    m.engineering && !m.engineering.modifiers.length
      ? {
          ...m,
          engineering: {
            ...m.engineering,
            modifiers: engineeredModifiers(stats, data, m.item, { blueprint: m.engineering.blueprint, level: m.engineering.level, quality: m.engineering.quality, effect: m.engineering.effect }),
          },
        }
      : m,
  );
}

export function BuildCompare({ data, build, ship, labels: given }: { data: EngData; build: PlanBuild; ship: EngShip | null; labels?: SideLabels }) {
  const labels: SideLabels = given ?? { left: "Ship", right: "Build", leftNote: "its last Loadout", rightNote: `from ${build.from}` };
  const [diffOnly, setDiffOnly] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const statsData = useShipStatsData();
  // A side whose engineered modules carry no values (a SLEF written without them) gets them worked out from its
  // blueprint, grade and roll (engineeringMath.ts), so its numbers are not the stock module's.
  const filledBuild = useMemo(() => (statsData ? { ...build, modules: withValues(data, statsData, build.modules) } : build), [data, statsData, build]);
  const filledShip = useMemo(() => (statsData && ship?.modules ? { ...ship, modules: withValues(data, statsData, ship.modules) } : ship), [data, statsData, ship]);
  const rows = useMemo(() => compareBuild(data, filledBuild, filledShip), [data, filledBuild, filledShip]);
  const stats = useMemo(() => compareStats(build, ship), [build, ship]);
  const combat = useMemo(() => (statsData ? compareCombat(statsData, filledBuild, filledShip) : []), [statsData, filledBuild, filledShip]);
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
      <SideBySide stats={stats} combat={combat} shipName={shipName} buildName={buildName} labels={labels} />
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
              <th>
                <span className="dim">{labels.left} ·</span> {shipName}
              </th>
              <th>
                <span className="dim">{labels.right} ·</span> {buildName}
              </th>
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
                        <span className="eng-badge is-mid">{diffText(r.diff, labels.right)}</span>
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
                        <Values row={r} labels={labels} />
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
