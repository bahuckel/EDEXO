/**
 * The Engineering tab's Modules view (1.4.7): the chosen ship from above with every module on its slot and the list of
 * them; a module's panel shows its engineering now (blueprint, grade, quality, modifiers against the original), what
 * every blueprint its type takes needs for the next grades and who offers it, and its experimental effects. Two more
 * views: every module type's blueprints (not only the fitted ones) and the technology broker modules.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { EngModule, EngShip } from "@shared/engineeringState";
import { partOf } from "@shared/shipDamage";
import { shipTypeName } from "@shared/shipNames";
import {
  blueprintRolls,
  coverage,
  fmtLy,
  itemName,
  nameOf,
  offersFor,
  typeOfItem,
  type EngData,
  type EngReply,
} from "./engData";
import { AddButton, GradePips, Ingredients, UnlockBadge } from "./EngParts";
import { EngShipOutline } from "./EngShipOutline";
import { ShipExport } from "./ShipExport";
import { PlanFromEdsy } from "./PlanFromEdsy";
import { BrokerList } from "./BrokerList";
import type { ListItem } from "./useEngineering";

const GROUPS = [
  ["core", "Core"],
  ["hardpoint", "Hardpoints"],
  ["utility", "Utility mounts"],
  ["optional", "Optional internals"],
] as const;

/** "FSDOptimalMass" -> "FSD optimal mass". */
function words(label: string): string {
  return label
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/ ([A-Z])([a-z])/g, (_m, a: string, b: string) => ` ${a.toLowerCase()}${b}`);
}

/** The game marks a module bought engineered with EngineerID 399999 and no engineer (his SCO FSD, size 5 / 6 racks). */
export function isPreEngineered(e: { engineer: string | null; engineerId: number | null }): boolean {
  return e.engineerId === 399999 || (!e.engineer && e.engineerId == null);
}

function fmtNum(v: number | null): string {
  if (v == null) return "—";
  const a = Math.abs(v);
  return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
}

export function ModulesView({
  data,
  reply,
  ship,
  canSave,
  onAdd,
  onAddMany,
  onShowList,
  onMaterial,
}: {
  data: EngData;
  reply: EngReply;
  ship: EngShip | null;
  canSave: boolean;
  onAdd: (it: ListItem) => void;
  onAddMany: (its: ListItem[], plan?: string) => void;
  onShowList: () => void;
  onMaterial: (sym: string) => void;
}) {
  const [mode, setMode] = useState<"ship" | "types" | "broker" | "plan">("ship");
  const [picked, setPicked] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const modules = ship?.modules ?? null;
  const pickedModule = modules?.find((m) => m.slot === picked) ?? null;
  // The module's panel sits beside the list on a wide window; under it on a narrower one, where a pick brings it into
  // view (Fable review E1: it opened below the window's edge and the screen looked as if nothing happened).
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = detailRef.current;
    if (!picked || !el) return;
    const r = el.getBoundingClientRect();
    if (r.top > window.innerHeight - 120 || r.bottom < 0) el.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [picked]);

  return (
    <div className="eng-modules">
      <div className="eng-subbar" role="radiogroup" aria-label="What to show">
        {(
          [
            ["ship", "This ship"],
            ["types", "Every module type"],
            ["broker", "Technology broker modules"],
            ["plan", "Plan from EDSY"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={mode === k} className={`fdb-chip${mode === k ? " fdb-chip--on" : ""}`} onClick={() => setMode(k)}>
            {label}
          </button>
        ))}
      </div>
      {mode === "plan" ? (
        <PlanFromEdsy data={data} ship={ship} canSave={canSave} onAddMany={onAddMany} onShowList={onShowList} />
      ) : mode === "broker" ? (
        <BrokerList data={data} reply={reply} canSave={canSave} onAdd={onAdd} onMaterial={onMaterial} />
      ) : mode === "types" ? (
        <TypeBrowser data={data} reply={reply} canSave={canSave} onAdd={onAdd} onMaterial={onMaterial} />
      ) : !ship ? (
        <p className="dim">No ship yet: the journals name one at the next login.</p>
      ) : !modules ? (
        <p className="dim">
          {ship.name || shipTypeName(ship.type)} has not been flown since your journals begin, so its modules are not known: board it once.
        </p>
      ) : (
        <div className="eng-ship">
          <div className="eng-ship__left">
            <EngShipOutline ship={ship.type} modules={modules} picked={picked} hovered={hovered} onPick={setPicked} onHover={setHovered} />
            <p className="dim tiny">
              Centre line: core modules; beside it: optional internals; squares: weapons; small rings: utilities. Lit marks are engineered,
              with their grade. Modules as of {ship.loadoutAt ? new Date(ship.loadoutAt).toLocaleString(undefined) : "?"}.
            </p>
            <ShipExport shipId={ship.id} />
          </div>
          {/* The list, and the module's panel beside it (wide) or under it; the ship stays in view (sticky) without covering them. */}
          <div className="eng-ship__right">
            <ModuleList data={data} modules={modules} picked={picked} hovered={hovered} onPick={setPicked} onHover={setHovered} />
            <div className="eng-ship__detail" ref={detailRef}>
              {pickedModule ? (
                // Keyed (Fable review K3): another module, or the same slot on another ship, starts with its own blueprint.
                <ModuleDetail
                  key={`${ship.id}:${pickedModule.slot}:${pickedModule.item}`}
                  data={data}
                  reply={reply}
                  module={pickedModule}
                  canSave={canSave}
                  onAdd={onAdd}
                  onMaterial={onMaterial}
                />
              ) : (
                <p className="dim eng-hint">Pick a module on the ship or in the list for its engineering.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ModuleList({
  data,
  modules,
  picked,
  hovered,
  onPick,
  onHover,
}: {
  data: EngData;
  modules: EngModule[];
  picked: string | null;
  hovered: string | null;
  onPick: (s: string) => void;
  onHover: (s: string | null) => void;
}) {
  const rows = modules.map((m) => ({ m, p: partOf(m.slot, m.item) }));
  return (
    <div className="eng-modlist" onMouseLeave={() => onHover(null)}>
      {GROUPS.map(([g, title]) => {
        const list = rows.filter((r) => (r.p?.group ?? (r.m.slot === "Armour" ? "core" : null)) === g);
        if (!list.length) return null;
        return (
          <section key={g}>
            <h4 className="eng-h4">{title}</h4>
            <ul>
              {list.map(({ m, p }) => {
                const e = m.engineering;
                return (
                  <li key={m.slot}>
                    <button
                      type="button"
                      className={`eng-modrow${picked === m.slot ? " is-picked" : ""}${hovered === m.slot ? " is-hover" : ""}${e ? " is-eng" : ""}`}
                      onClick={() => onPick(m.slot)}
                      onMouseEnter={() => onHover(m.slot)}
                      onFocus={() => onHover(m.slot)}
                    >
                      <span className="eng-modrow__name">{m.slot === "Armour" ? itemName(data, m.item) : (p?.label ?? itemName(data, m.item))}</span>
                      {e ? (
                        <span className="eng-modrow__eng">
                          {data.blueprints[e.blueprint]?.name ?? e.blueprint}
                          <GradePips grade={e.level} />
                          {e.effectName || (e.effect && data.effects[e.effect]?.name) ? <span className="eng-modrow__fx">{e.effectName ?? data.effects[e.effect!]?.name}</span> : null}
                        </span>
                      ) : typeOfItem(data, m.item) && data.moduleTypes[typeOfItem(data, m.item)!]?.blueprints.length ? (
                        <span className="eng-modrow__eng dim">not engineered</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function ModuleDetail({
  data,
  reply,
  module: m,
  canSave,
  onAdd,
  onMaterial,
}: {
  data: EngData;
  reply: EngReply;
  module: EngModule;
  canSave: boolean;
  onAdd: (it: ListItem) => void;
  onMaterial: (sym: string) => void;
}) {
  const mtype = typeOfItem(data, m.item);
  const t = mtype ? data.moduleTypes[mtype] : undefined;
  const e = m.engineering;
  const [bp, setBp] = useState<string | null>(e?.blueprint ?? t?.blueprints[0] ?? null);
  const label = m.slot === "Armour" ? itemName(data, m.item) : (partOf(m.slot, m.item)?.label ?? itemName(data, m.item));
  return (
    <section className="eng-detail" aria-label={`${label}: engineering`}>
      <header className="eng-detail__head">
        <h3>{label}</h3>
        <span className="dim">{itemName(data, m.item)}</span>
      </header>
      {e ? (
        <div className="eng-now">
          <p>
            <strong>{data.blueprints[e.blueprint]?.name ?? e.blueprint}</strong> <GradePips grade={e.level} /> grade {e.level}
            {e.quality < 1 ? `, ${Math.round(e.quality * 100)} % of the way to the next` : ", complete"}
            {e.engineer ? ` · by ${e.engineer}` : ""}
            {isPreEngineered(e) ? (
              <span className="eng-badge is-mid" title="Bought engineered (technology broker, Powerplay or a reward): no engineer rolled it">
                pre-engineered
              </span>
            ) : null}
          </p>
          {e.effect ? <p>Experimental: {e.effectName ?? data.effects[e.effect]?.name ?? e.effect}</p> : null}
          {e.modifiers.length ? (
            <table className="eng-mods">
              <thead>
                <tr>
                  <th>Modifier</th>
                  <th>Now</th>
                  <th>Original</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {e.modifiers.map((x) => {
                  const ch = x.value != null && x.original ? (x.value - x.original) / Math.abs(x.original) : null;
                  const good = ch == null ? null : x.lessIsGood ? ch < 0 : ch > 0;
                  return (
                    <tr key={x.label}>
                      <td>{words(x.label)}</td>
                      <td>{x.text ?? fmtNum(x.value)}</td>
                      <td>{fmtNum(x.original)}</td>
                      <td className={good == null ? "" : good ? "is-good" : "is-bad"}>{ch == null ? "" : `${ch > 0 ? "+" : ""}${(ch * 100).toFixed(1)} %`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
        </div>
      ) : (
        <p className="dim">Not engineered.</p>
      )}
      {!t || !t.blueprints.length ? (
        <p className="dim">This module takes no engineering.</p>
      ) : (
        <>
          <h4 className="eng-h4">Blueprints for {t.name.toLowerCase()}</h4>
          <div className="eng-chips" role="radiogroup" aria-label="Blueprint">
            {t.blueprints.map((b) => (
              <button key={b} type="button" role="radio" aria-checked={bp === b} className={`fdb-chip${bp === b ? " fdb-chip--on" : ""}${e?.blueprint === b ? " is-fitted" : ""}`} onClick={() => setBp(b)}>
                {data.blueprints[b]?.name ?? b}
                {e?.blueprint === b ? " ●" : ""}
              </button>
            ))}
          </div>
          {bp ? (
            <BlueprintPanel
              key={bp}
              data={data}
              reply={reply}
              mtype={mtype!}
              blueprint={bp}
              fromGrade={e?.blueprint === bp ? e.level : 0}
              quality={e?.blueprint === bp ? e.quality : 1}
              canSave={canSave}
              onAdd={onAdd}
              onMaterial={onMaterial}
            />
          ) : null}
          {t.effects.length ? (
            <>
              <h4 className="eng-h4">Experimental effects</h4>
              <ul className="eng-fx">
                {t.effects.map((f) => {
                  const fx = data.effects[f]!;
                  const cov = coverage(reply, fx.mats);
                  return (
                    <li key={f} className={e?.effect === f ? "is-fitted" : ""}>
                      <div className="eng-fx__head">
                        <strong>{fx.name}</strong>
                        {e?.effect === f ? <span className="eng-badge is-ok">fitted</span> : null}
                        <span className="dim tiny">{fx.note}</span>
                        <span className="eng-fx__can">{cov.times ? `can apply ${cov.times}×` : "short"}</span>
                        <AddButton disabled={!canSave} onAdd={() => onAdd({ kind: "effect", ref: f, mtype: mtype!, qty: 1, label: `${fx.name} (${t.name})` })} />
                      </div>
                      <Ingredients data={data} reply={reply} need={fx.mats} onPick={onMaterial} />
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

export function BlueprintPanel({
  data,
  reply,
  mtype,
  blueprint,
  fromGrade,
  quality = 1,
  canSave,
  onAdd,
  onMaterial,
}: {
  data: EngData;
  reply: EngReply;
  mtype: string;
  blueprint: string;
  fromGrade: number;
  /** How far the fitted grade is done (0–1): the rest of it is counted first. */
  quality?: number;
  canSave: boolean;
  onAdd: (it: ListItem) => void;
  onMaterial: (sym: string) => void;
}) {
  const b = data.blueprints[blueprint];
  const max = b?.grades.length ?? 0;
  const [to, setTo] = useState(Math.min(max, Math.max(fromGrade + 1, 1)));
  const offers = useMemo(() => offersFor(data, reply, mtype, blueprint), [data, reply, mtype, blueprint]);
  if (!b) return null;
  const target = Math.min(to, max);
  // A fitted grade not yet done (G5 at 40 %) still takes rolls: it can be picked to finish it (Fable review K5).
  const rest = fromGrade > 0 && quality < 1;
  const open = target > fromGrade || (rest && target === fromGrade);
  const plan = blueprintRolls(data, reply, mtype, blueprint, fromGrade, target, quality);
  const need = plan.need;
  const note = data.moduleTypes[mtype]?.notes?.[blueprint];
  if (note?.kind === "pre")
    return (
      <div className="eng-bp">
        <p className="eng-bpnote">{note.note}</p>
      </div>
    );
  return (
    <div className="eng-bp">
      {note ? (
        <p className={`eng-bpnote is-${note.kind}`}>
          {note.note}
          {note.inferred ? " Engineers inferred from the module type's usual ones." : ""}
        </p>
      ) : null}
      <div className="eng-bp__grades" role="radiogroup" aria-label="Up to grade">
        {b.grades.map((_, i) => {
          const done = i + 1 < fromGrade || (i + 1 === fromGrade && !rest);
          return (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={target === i + 1}
              disabled={done}
              className={`eng-grade${target === i + 1 ? " is-on" : ""}${done ? " is-done" : ""}`}
              onClick={() => setTo(i + 1)}
              title={done ? "Done" : i + 1 === fromGrade ? `Finish grade ${i + 1} (${Math.round(quality * 100)} % done)` : `Up to grade ${i + 1}`}
            >
              G{i + 1}
            </button>
          );
        })}
        <AddButton
          disabled={!canSave || !open}
          onAdd={() =>
            onAdd({
              kind: "blueprint",
              ref: blueprint,
              mtype,
              from: fromGrade,
              to: target,
              ...(rest ? { quality } : {}),
              qty: 1,
              label: `${b.name} ${target > fromGrade ? `G${fromGrade + 1}–${target}` : `G${target} (the rest)`} (${data.moduleTypes[mtype]?.name ?? mtype})`,
            })
          }
        />
      </div>
      {open ? (
        <>
          <p className="dim tiny">
            {plan.rolls.map((r) => `G${r.grade} ×${r.rolls}${r.known ? "" : "?"}`).join(", ")} rolls
            {plan.rolls.every((r) => r.known)
              ? ` (at ${[...new Set(plan.rolls.map((r) => r.engineer))].join(" / ")}'s rank: 5 at the grade's own rank, one fewer per rank above)`
              : " — ? = no engineer you unlocked rolls that grade yet: counted at 5, the most a grade takes"}
            .
          </p>
          <Ingredients data={data} reply={reply} need={need} onPick={onMaterial} />
        </>
      ) : (
        <p className="dim tiny">{fromGrade >= max ? "At its top grade, done." : "Done to this grade."}</p>
      )}
      <h4 className="eng-h4">Engineers</h4>
      {offers.length ? (
        <table className="eng-engs">
          <tbody>
            {offers.map((o) => (
              <tr key={o.name} className={o.maxGrade < target ? "is-dim" : ""}>
                <td>
                  {o.name}
                  {o.progress !== "Unlocked" && unlockText(data, o.name) ? <div className="dim tiny">To unlock: {unlockText(data, o.name)}</div> : null}
                </td>
                <td>up to G{o.maxGrade}</td>
                <td>
                  <UnlockBadge progress={o.progress} rank={o.rank} />
                </td>
                <td className="dim">
                  {o.base}, {o.system}
                </td>
                <td className="eng-num">{fmtLy(o.distance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="dim tiny">No engineer known for this one in the data.</p>
      )}
    </div>
  );
}

/** An engineer's unlock steps in words: the items, an "any of" total, and the steps no item covers. */
export function unlockText(data: EngData, name: string): string | null {
  const u = data.engineerUnlocks[name];
  if (!u) return null;
  if (u.note) return u.note;
  const items = Object.entries(u.ingredients).map(([k, n]) => `${n} ${nameOf(data, k)}`);
  return items.length ? items.join(", ") : null;
}

function TypeBrowser({ data, reply, canSave, onAdd, onMaterial }: { data: EngData; reply: EngReply; canSave: boolean; onAdd: (it: ListItem) => void; onMaterial: (sym: string) => void }) {
  const types = useMemo(
    () =>
      Object.entries(data.moduleTypes)
        .filter(([, t]) => t.blueprints.length)
        .sort((a, b) => a[1].name.localeCompare(b[1].name)),
    [data],
  );
  const [mt, setMt] = useState<string>(types[0]?.[0] ?? "");
  const [bp, setBp] = useState<string | null>(null);
  const t = data.moduleTypes[mt];
  const pick = bp && t?.blueprints.includes(bp) ? bp : (t?.blueprints[0] ?? null);
  return (
    <div className="eng-types">
      <ul className="eng-types__list" aria-label="Module types">
        {types.map(([k, x]) => (
          <li key={k}>
            <button type="button" className={`eng-modrow${mt === k ? " is-picked" : ""}`} onClick={() => setMt(k)}>
              {x.name}
            </button>
          </li>
        ))}
      </ul>
      {t ? (
        <section className="eng-detail">
          <h3>{t.name}</h3>
          <div className="eng-chips" role="radiogroup" aria-label="Blueprint">
            {t.blueprints.map((b) => (
              <button key={b} type="button" role="radio" aria-checked={pick === b} className={`fdb-chip${pick === b ? " fdb-chip--on" : ""}`} onClick={() => setBp(b)}>
                {data.blueprints[b]?.name ?? b}
              </button>
            ))}
          </div>
          {pick ? <BlueprintPanel key={`${mt}:${pick}`} data={data} reply={reply} mtype={mt} blueprint={pick} fromGrade={0} canSave={canSave} onAdd={onAdd} onMaterial={onMaterial} /> : null}
          {t.effects.length ? (
            <>
              <h4 className="eng-h4">Experimental effects</h4>
              <ul className="eng-fx">
                {t.effects.map((f) => (
                  <li key={f}>
                    <div className="eng-fx__head">
                      <strong>{data.effects[f]!.name}</strong>
                      <span className="dim tiny">{data.effects[f]!.note}</span>
                      <AddButton disabled={!canSave} onAdd={() => onAdd({ kind: "effect", ref: f, mtype: mt, qty: 1, label: `${data.effects[f]!.name} (${t.name})` })} />
                    </div>
                    <Ingredients data={data} reply={reply} need={data.effects[f]!.mats} onPick={onMaterial} />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
