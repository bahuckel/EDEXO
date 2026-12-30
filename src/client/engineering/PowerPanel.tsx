/**
 * A ship's power on one line: the draw of each priority against what the plant gives, from 0 to 100 % and past it, with
 * the hardpoints in and out (shared/shipPower.ts). Past 100 % the priorities the game switches off are marked and named.
 * Below it, closed at first: every priority's modules, and every plant the ship can take with its output.
 */
import { useMemo, useState } from "react";
import { shipPower, type PowerLoad, type PowerModule, type PowerUse, type ShipPower } from "@shared/shipPower";
import type { ShipStatsData } from "@shared/shipStats";
import { withValues, type Engineered } from "./buildValues";
import { itemName, type EngData } from "./engData";
import { PLANT_VARIANTS, plantRows } from "./powerPlants";

const mw = (v: number) => `${v.toFixed(2)} MW`;
const pct = (v: number, of: number) => `${of > 0 ? ((v / of) * 100).toFixed(1) : "0"} %`;

/** A module of a ship or of a build. */
type Fitted = Engineered & { slot: string; on?: boolean; priority?: number | null };

/** The modules as the power maths reads them; `fromGame`: the game's own Loadout (buildValues.ts). */
export function powerModules(data: EngData, stats: ShipStatsData, modules: readonly Fitted[], fromGame: boolean): PowerModule[] {
  return withValues(data, stats, modules, fromGame).map((m) => ({ slot: m.slot, item: m.item, on: m.on !== false, priority: m.priority ?? null, modifiers: m.engineering?.modifiers ?? [] }));
}

/** "Fuel Scoop 7A, 2 x Shield Booster 0A": the modules by name, the same ones together. */
function names(data: EngData, uses: readonly PowerUse[]): string {
  const n = new Map<string, number>();
  for (const u of uses) {
    const name = itemName(data, u.item);
    n.set(name, (n.get(name) ?? 0) + 1);
  }
  return [...n].map(([name, k]) => (k > 1 ? `${k} × ${name}` : name)).join(", ");
}

/** The same module at the same draw once, with how many: six shield boosters are one entry. The largest first. */
function alike(uses: readonly PowerUse[]): { use: PowerUse; count: number; mw: number }[] {
  const out: { use: PowerUse; count: number; mw: number }[] = [];
  for (const u of uses) {
    const same = out.find((x) => x.use.item === u.item && x.use.mw.toFixed(2) === u.mw.toFixed(2));
    if (same) {
      same.count++;
      same.mw += u.mw;
    } else out.push({ use: u, count: 1, mw: u.mw });
  }
  return out.sort((a, b) => b.mw - a.mw);
}

function Line({ label, load, output, scale }: { label: string; load: PowerLoad; output: number; scale: number }) {
  const at = (v: number) => `${(v / scale) * 100}%`;
  return (
    <div className="eng-power__line">
      <span className="eng-power__label">{label}</span>
      <div className="eng-power__track" role="img" aria-label={`${label}: ${mw(load.total)} of ${mw(output)}, ${pct(load.total, output)}`}>
        {load.groups.map((g) => (
          <span
            key={g.priority}
            className={`eng-power__seg is-p${g.priority}${g.runs ? "" : " is-off"}`}
            style={{ left: at(g.upTo - g.mw), width: at(g.mw) }}
            title={`Priority ${g.priority}: ${mw(g.mw)} (${pct(g.mw, output)}); up to here ${pct(g.upTo, output)}${g.runs ? "" : ". Switched off: more than the plant gives"}`}
          >
            {g.mw / scale > 0.025 ? g.priority : ""}
          </span>
        ))}
        <span className="eng-power__full" style={{ left: at(output) }} title={`100 %: ${mw(output)}`} />
      </div>
      <span className={`eng-power__sum${load.total > output && load.groups.some((g) => !g.runs) ? " is-over" : ""}`}>
        <strong>{pct(load.total, output)}</strong> <span className="dim">{mw(load.total)}</span>
      </span>
    </div>
  );
}

/** What the game switches off, in words; the same for both lines said once. */
function Verdict({ data, power }: { data: EngData; power: ShipPower }) {
  const shed = (load: PowerLoad, uses: readonly PowerUse[]) => {
    const off = new Set(load.groups.filter((g) => !g.runs).map((g) => g.priority));
    return uses.filter((u) => u.on && off.has(u.priority));
  };
  const inside = shed(power.retracted, power.uses.filter((u) => !u.deployedOnly));
  const out = shed(power.deployed, power.uses);
  if (!inside.length && !out.length) return <p className="tiny dim eng-power__verdict">Everything switched on stays on, hardpoints in or out.</p>;
  const priorities = (uses: readonly PowerUse[]) => [...new Set(uses.map((u) => u.priority))].sort().join(", ");
  const line = (when: string, uses: readonly PowerUse[]) => (
    <p className="tiny eng-power__verdict is-over">
      ⚠ {when}: more than the plant gives. Priority {priorities(uses)} switches off: {names(data, uses)}.
    </p>
  );
  return (
    <>
      {inside.length ? line("Hardpoints in", inside) : null}
      {out.length ? line("Hardpoints out", out) : null}
    </>
  );
}

/** Modules by name with what they draw, a line each. */
function Draws({ data, uses, title }: { data: EngData; uses: readonly PowerUse[]; title?: string }) {
  if (!uses.length) return null;
  return (
    <>
      {title ? <p className="tiny dim eng-power__when">{title}</p> : null}
      <ul>
        {alike(uses).map(({ use, count, mw: together }) => (
          <li key={use.slot} title={count > 1 ? `${mw(use.mw)} each` : undefined}>
            <span>
              {itemName(data, use.item)}
              {count > 1 ? <span className="dim"> × {count}</span> : null}
            </span>
            <span>{together.toFixed(2)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** A card a priority, in the colour it has on the lines above, and one for what is switched off in outfitting. */
function Priorities({ data, power }: { data: EngData; power: ShipPower }) {
  const off = power.uses.filter((u) => !u.on);
  return (
    <details className="eng-power__more">
      <summary>What draws power, by priority</summary>
      <div className="eng-power__cards">
        {power.deployed.groups.map((g) => {
          const uses = power.uses.filter((u) => u.on && u.priority === g.priority);
          return (
            <section key={g.priority} className={g.runs ? "" : "is-over"} aria-label={`Priority ${g.priority}`}>
              <h4>
                <span className={`eng-power__no is-p${g.priority}`}>{g.priority}</span>
                <span>{mw(g.mw)}</span>
                <span className="dim" title="This priority and those before it, of what the plant gives, with the hardpoints out">
                  up to {pct(g.upTo, power.output)}
                </span>
              </h4>
              <Draws data={data} uses={uses.filter((u) => !u.deployedOnly)} />
              <Draws data={data} uses={uses.filter((u) => u.deployedOnly)} title="Only with the hardpoints out" />
            </section>
          );
        })}
        {off.length ? (
          <section className="is-out" aria-label="Switched off">
            <h4>
              <span>Switched off in outfitting</span>
            </h4>
            <Draws data={data} uses={off} />
          </section>
        ) : null}
      </div>
      <p className="dim tiny">In MW. Priority 1 stays on longest, 5 goes first.</p>
    </details>
  );
}

function Plants({ data, stats, shipType, modules, power }: { data: EngData; stats: ShipStatsData; shipType: string; modules: readonly PowerModule[]; power: ShipPower }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const rows = useMemo(() => (open ? plantRows(data, stats, shipType, modules) : []), [open, data, stats, shipType, modules]);
  const need = power.deployed.total;
  const enough = rows.filter((r) => r.output.some((v) => v != null && v + 0.0005 >= need));
  const shown = all || !enough.length ? rows : enough;
  const fitted = modules.find((m) => m.slot === "PowerPlant")?.item.toLowerCase();
  return (
    <details className="eng-power__more" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Every power plant it can take</summary>
      {open ? (
        <>
          <div className="eng-cmp__scroll">
            <table className="eng-engs eng-power__table">
              <thead>
                <tr>
                  <th scope="col">Plant</th>
                  <th scope="col" className="eng-num">
                    Mass
                  </th>
                  {PLANT_VARIANTS.map((v) => (
                    <th key={v.key} scope="col" className="eng-num">
                      {v.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.key} className={r.key === fitted ? "is-fitted" : ""}>
                    <th scope="row">
                      {r.name}
                      {r.key === fitted ? <span className="eng-badge is-mid">fitted</span> : null}
                    </th>
                    <td className="eng-num">{r.mass} t</td>
                    {r.output.map((v, i) => (
                      <td key={PLANT_VARIANTS[i]!.key} className={`eng-num${v != null && v + 0.0005 < need ? " is-over" : ""}`}>
                        {v == null ? (
                          <span className="dim">—</span>
                        ) : (
                          <>
                            {mw(v)} <span className="tiny">{pct(need, v)}</span>
                          </>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="dim tiny">
            What each gives, and how full this ship makes it with the hardpoints out. Mass as bought (Armoured adds to it).{" "}
            {enough.length && enough.length < rows.length ? (
              <button type="button" className="eng-link" onClick={() => setAll(!all)}>
                {all ? "Only the ones that run everything" : `Also show the ${rows.length - enough.length} too small for it`}
              </button>
            ) : null}
          </p>
        </>
      ) : null}
    </details>
  );
}

export function PowerPanel({
  data,
  stats,
  shipType,
  modules,
  fromGame,
  title = "Power",
  plants = true,
}: {
  data: EngData;
  stats: ShipStatsData | null;
  shipType: string;
  modules: readonly Fitted[];
  /** The game's own Loadout: it lists every value the engineering changed. */
  fromGame: boolean;
  title?: string;
  /** With the table of every plant (the ship's page). */
  plants?: boolean;
}) {
  const own = useMemo(() => (stats ? powerModules(data, stats, modules, fromGame) : null), [data, stats, modules, fromGame]);
  const power = useMemo(() => (stats && own ? shipPower(stats, own) : null), [stats, own]);
  if (!stats || !own || !power || !power.output) return null;
  const plant = modules.find((m) => m.slot === "PowerPlant")!;
  const e = plant.engineering;
  const scale = Math.max(power.output, power.deployed.total, power.retracted.total);
  const noPriorities = modules.every((m) => m.priority == null);
  return (
    <section className="eng-power" aria-label={title}>
      <header className="eng-power__head">
        <h3>{title}</h3>
        <span className="tiny">
          {itemName(data, plant.item.toLowerCase())}
          {e ? `, ${data.blueprints[e.blueprint]?.name ?? e.blueprint} G${e.level}${e.effect ? `, ${data.effects[e.effect]?.name ?? e.effect}` : ""}` : ", not engineered"}: gives{" "}
          <strong>{mw(power.output)}</strong>
        </span>
      </header>
      <Line label="Hardpoints in" load={power.retracted} output={power.output} scale={scale} />
      <Line label="Hardpoints out" load={power.deployed} output={power.output} scale={scale} />
      <Verdict data={data} power={power} />
      {noPriorities ? <p className="tiny dim eng-power__verdict">This build names no priorities: every module counts as priority 1.</p> : null}
      <Priorities data={data} power={power} />
      {plants ? <Plants data={data} stats={stats} shipType={shipType} modules={own} power={power} /> : null}
    </section>
  );
}
