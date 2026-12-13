/**
 * The Engineering tab's On foot view (1.4.7; owner 2026-12-12: on-foot engineering in too). The commander's suits and
 * weapons with their grade and mods (SuitLoadout), what the next grade takes (upgraded at a suit or weapon merchant),
 * the mods each on-foot engineer fits, and the ship locker's items, components, consumables and data.
 */
import { useMemo, useState, type ReactNode } from "react";
import type { EngSuit, EngWeapon } from "@shared/engineeringState";
import { coverage, nameOf, type EngData, type EngReply } from "./engData";
import { AddButton, GradePips, Ingredients } from "./EngParts";
import type { ListItem } from "./useEngineering";
import { unlockText } from "./ModulesView";

const SUIT_FAMILY: Record<string, string> = { utilitysuit: "Maverick", explorationsuit: "Artemis", tacticalsuit: "Dominator", flightsuit: "Flight suit" };

function suitFamily(s: EngSuit): string {
  return SUIT_FAMILY[s.name.replace(/_class\d$/, "")] ?? s.displayName ?? s.name;
}

/** "weapon_headshotdamage" -> the mod's name in the data, or the symbol in words. */
function modName(data: EngData, sym: string): string {
  const hit = data.onFoot.find((o) => o.symbol === sym);
  if (hit) return hit.mod.replace(/ \(.*\)$/, "");
  return sym.replace(/^(suit|weapon)_/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
}

export function OnFootView({
  data,
  reply,
  canSave,
  onAdd,
}: {
  data: EngData;
  reply: EngReply;
  canSave: boolean;
  onAdd: (it: ListItem) => void;
}) {
  const [part, setPart] = useState<"gear" | "mods" | "locker">("gear");
  const st = reply.state;
  const suits = Object.values(st.suits);
  const weapons = Object.values(st.weapons);
  return (
    <div className="eng-foot">
      <div className="eng-subbar" role="radiogroup" aria-label="On foot">
        {(
          [
            ["gear", `Suits and weapons (${suits.length + weapons.length})`],
            ["mods", "Engineer mods"],
            ["locker", "Items and data"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={part === k} className={`fdb-chip${part === k ? " fdb-chip--on" : ""}`} onClick={() => setPart(k)}>
            {label}
          </button>
        ))}
      </div>
      {part === "gear" ? (
        <div className="eng-gear">
          <section>
            <h4 className="eng-h4">Suits</h4>
            {suits.length ? (
              <ul className="eng-cards">
                {suits.map((s) => (
                  <GearCard key={s.id} data={data} reply={reply} title={suitFamily(s)} kind="suit" family={suitFamily(s)} grade={s.grade} mods={s.mods} canSave={canSave} onAdd={onAdd} />
                ))}
              </ul>
            ) : (
              <p className="dim tiny">No suit in the journals yet.</p>
            )}
            {Object.values(st.loadouts).length ? (
              <p className="dim tiny">
                Loadouts:{" "}
                {Object.values(st.loadouts)
                  .map((l) => {
                    const s = st.suits[String(l.suitId)];
                    const ws = Object.values(l.weapons)
                      .map((w) => st.weapons[String(w)]?.displayName ?? "")
                      .filter(Boolean);
                    return `${l.name} (${s ? suitFamily(s) : "suit"}${ws.length ? `, ${ws.join(", ")}` : ""})`;
                  })
                  .join(" · ")}
              </p>
            ) : null}
          </section>
          <section>
            <h4 className="eng-h4">Weapons</h4>
            {weapons.length ? (
              <ul className="eng-cards">
                {weapons.map((w) => (
                  <GearCard key={w.id} data={data} reply={reply} title={weaponTitle(w)} kind="weapon" family={w.displayName ?? ""} grade={w.grade} mods={w.mods} canSave={canSave} onAdd={onAdd} />
                ))}
              </ul>
            ) : (
              <p className="dim tiny">No weapon in the journals yet.</p>
            )}
          </section>
        </div>
      ) : part === "mods" ? (
        <ModCatalog data={data} reply={reply} canSave={canSave} onAdd={onAdd} />
      ) : (
        <Locker data={data} reply={reply} />
      )}
    </div>
  );
}

function weaponTitle(w: EngWeapon): string {
  return w.displayName ?? w.name.replace(/^wpn_[sm]_/, "").replace(/_/g, " ");
}

function GearCard({
  data,
  reply,
  title,
  kind,
  family,
  grade,
  mods,
  canSave,
  onAdd,
}: {
  data: EngData;
  reply: EngReply;
  title: string;
  kind: "suit" | "weapon";
  family: string;
  grade: number | null;
  mods: string[];
  canSave: boolean;
  onAdd: (it: ListItem) => void;
}) {
  const next = grade != null && grade < 5 ? data.onFoot.find((o) => o.kind === kind && o.mod === family && o.grade === grade + 1) : undefined;
  return (
    <li className="eng-card">
      <div className="eng-card__title">
        <strong>{title}</strong>
        {grade != null ? <GradePips grade={grade} /> : null}
      </div>
      {mods.length ? <p className="tiny">Mods: {mods.map((m) => modName(data, m)).join(", ")}</p> : <p className="dim tiny">No mods.</p>}
      {next ? (
        <>
          <div className="eng-synth__gh">
            <span className="tiny">
              To grade {next.grade} (at a {kind} merchant{next.credits ? `, ${next.credits.toLocaleString("en-US")} cr` : ""})
            </span>
            <span className="eng-card__can">{coverage(reply, next.ingredients).times ? "materials on hand" : "short"}</span>
            <AddButton disabled={!canSave} onAdd={() => onAdd({ kind: "onfoot", ref: `${kind}|${family}|${next.grade}`, qty: 1, label: `${title} to G${next.grade}` })} />
          </div>
          <Ingredients data={data} reply={reply} need={next.ingredients} />
          {next.costsSince ? <p className="dim tiny">Cost as since Update 18.08 (Aug 2024): no Power Regulators.</p> : null}
        </>
      ) : grade === 5 ? (
        <p className="dim tiny">Top grade.</p>
      ) : null}
    </li>
  );
}

function ModCatalog({ data, reply, canSave, onAdd }: { data: EngData; reply: EngReply; canSave: boolean; onAdd: (it: ListItem) => void }) {
  const [kind, setKind] = useState<"suit" | "weapon">("suit");
  const rows = useMemo(() => data.onFoot.filter((o) => o.kind === kind && o.grade == null).sort((a, b) => a.mod.localeCompare(b.mod)), [data, kind]);
  const engs = reply.state.engineers;
  const standing = (name: string) => Object.values(engs).find((e) => e.name === name)?.progress ?? null;
  return (
    <div>
      <div className="eng-subbar" role="radiogroup" aria-label="Mods for">
        {(["suit", "weapon"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} className={`fdb-chip${kind === k ? " fdb-chip--on" : ""}`} onClick={() => setKind(k)}>
            {k === "suit" ? "Suit mods" : "Weapon mods"}
          </button>
        ))}
      </div>
      <ul className="eng-cards">
        {rows.map((o) => (
          <li key={o.mod} className="eng-card">
            <div className="eng-card__title">
              <strong>{o.mod}</strong>
              <span className="eng-card__can">{coverage(reply, o.ingredients).times ? "materials on hand" : "short"}</span>
              <AddButton disabled={!canSave} onAdd={() => onAdd({ kind: "onfoot", ref: `${o.kind}|${o.mod}|mod`, qty: 1, label: o.mod })} />
            </div>
            <p className="tiny">
              {o.engineers
                .filter((e) => !e.startsWith("@"))
                .map((e) => (
                  <span key={e} title={standing(e) !== "Unlocked" && unlockText(data, e) ? `To unlock: ${unlockText(data, e)}` : undefined}>
                    {e}
                    {standing(e) ? ` (${standing(e)!.toLowerCase()})` : ""}
                  </span>
                ))
                .reduce<ReactNode[]>((acc, el, i) => (i ? [...acc, ", ", el] : [el]), [])}
            </p>
            {o.costNote ? <p className="eng-bpnote is-pre">{o.costNote}</p> : null}
            <Ingredients data={data} reply={reply} need={o.ingredients} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Locker({ data, reply }: { data: EngData; reply: EngReply }) {
  const l = reply.state.locker;
  if (!l) return <p className="dim">No ship locker line yet: it comes at the next login.</p>;
  const groups = [
    ["Items", l.items],
    ["Components", l.components],
    ["Consumables", l.consumables],
    ["Data", l.data],
  ] as const;
  return (
    <div className="eng-locker">
      {groups.map(([title, g]) => (
        <section key={title} className="eng-kind">
          <h4 className="eng-h4">
            {title} ({Object.keys(g).length})
          </h4>
          <ul>
            {Object.entries(g)
              .sort((a, b) => nameOf(data, a[0]).localeCompare(nameOf(data, b[0])))
              .map(([k, n]) => (
                <li key={k} className="eng-matrow eng-matrow--static">
                  <span className="eng-matrow__name">{nameOf(data, k)}</span>
                  <span className="eng-matrow__n">{n}</span>
                </li>
              ))}
          </ul>
        </section>
      ))}
      {reply.state.lockerAt ? <p className="dim tiny">As of {new Date(reply.state.lockerAt).toLocaleString(undefined)}.</p> : null}
    </div>
  );
}
