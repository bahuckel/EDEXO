/**
 * The Engineering tab's On foot view (1.4.7; owner 2026-12-12: on-foot engineering in too). The commander's suits and
 * weapons with their grade and mods (SuitLoadout), what the next grade takes (upgraded at a suit or weapon merchant),
 * the mods each on-foot engineer fits, and the ship locker's items, components, consumables and data.
 */
import { useMemo, useState, type ReactNode } from "react";
import type { EngSuit, EngWeapon } from "@shared/engineeringState";
import { coverage, nameOf, type EngData, type EngReply } from "./engData";
import { GradePips, Ingredients, ListToggle } from "./EngParts";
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

/** "2 of 5 short" (Fable review E11: a bare "short" said nothing until the rows were read). */
function shortWords(reply: EngReply, need: Record<string, number>): string {
  const n = Object.keys(coverage(reply, need).short).length;
  return n ? `${n} of ${Object.keys(need).length} short` : "materials on hand";
}

export function OnFootView({ data, reply }: { data: EngData; reply: EngReply }) {
  const [part, setPart] = useState<"gear" | "mods" | "locker">("gear");
  const st = reply.state;
  const suits = Object.values(st.suits);
  const weapons = Object.values(st.weapons);
  // Which loadouts use each suit and weapon: two Artemis cards are told apart by them (Fable review E11).
  const usedIn = (pred: (l: (typeof st.loadouts)[string]) => boolean) =>
    Object.values(st.loadouts)
      .filter(pred)
      .map((l) => l.name)
      .filter(Boolean);
  const anyCost = [...suits.map((x) => ({ kind: "suit" as const, family: suitFamily(x), grade: x.grade })), ...weapons.map((w) => ({ kind: "weapon" as const, family: w.displayName ?? "", grade: w.grade }))].some(
    (g) => g.grade != null && g.grade < 5 && data.onFoot.some((o) => o.kind === g.kind && o.mod === g.family && o.grade === g.grade! + 1 && o.costsSince),
  );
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
          {anyCost ? <p className="dim tiny">Grade-up costs as since Update 18.08 (Aug 2024): no Power Regulators.</p> : null}
          <section>
            <h4 className="eng-h4">Suits</h4>
            {suits.length ? (
              <ul className="eng-cards">
                {suits.map((s) => (
                  <GearCard key={s.id} data={data} reply={reply} title={suitFamily(s)} kind="suit" family={suitFamily(s)} grade={s.grade} mods={s.mods} loadouts={usedIn((l) => l.suitId === s.id)} />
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
                  <GearCard
                    key={w.id}
                    data={data}
                    reply={reply}
                    title={weaponTitle(w)}
                    kind="weapon"
                    family={w.displayName ?? ""}
                    grade={w.grade}
                    mods={w.mods}
                    loadouts={usedIn((l) => Object.values(l.weapons).includes(w.id))}
                  />
                ))}
              </ul>
            ) : (
              <p className="dim tiny">No weapon in the journals yet.</p>
            )}
          </section>
        </div>
      ) : part === "mods" ? (
        <ModCatalog data={data} reply={reply} />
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
  loadouts,
}: {
  data: EngData;
  reply: EngReply;
  title: string;
  kind: "suit" | "weapon";
  family: string;
  grade: number | null;
  mods: string[];
  loadouts: string[];
}) {
  const next = grade != null && grade < 5 ? data.onFoot.find((o) => o.kind === kind && o.mod === family && o.grade === grade + 1) : undefined;
  return (
    <li className="eng-card">
      <div className="eng-card__title">
        <strong>{title}</strong>
        {grade != null ? <GradePips grade={grade} /> : null}
      </div>
      <p className="dim tiny">{loadouts.length ? `In loadout${loadouts.length > 1 ? "s" : ""}: ${loadouts.join(", ")}` : "In no loadout"}</p>
      {mods.length ? <p className="tiny">Mods: {mods.map((m) => modName(data, m)).join(", ")}</p> : <p className="dim tiny">No mods.</p>}
      {next ? (
        <>
          <div className="eng-synth__gh">
            <span className="tiny">
              To grade {next.grade} (at a {kind} merchant{next.credits ? `, ${next.credits.toLocaleString("en-US")} cr` : ""})
            </span>
            <span className="eng-card__can">{shortWords(reply, next.ingredients)}</span>
            <ListToggle item={{ kind: "onfoot", ref: `${kind}|${family}|${next.grade}`, qty: 1, label: `${title} to G${next.grade}` }} label="Add to list" />
          </div>
          <Ingredients data={data} reply={reply} need={next.ingredients} />
        </>
      ) : grade === 5 ? (
        <p className="dim tiny">Top grade.</p>
      ) : null}
    </li>
  );
}

function ModCatalog({ data, reply }: { data: EngData; reply: EngReply }) {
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
              <span className="eng-card__can">{shortWords(reply, o.ingredients)}</span>
              <ListToggle item={{ kind: "onfoot", ref: `${o.kind}|${o.mod}|mod`, qty: 1, label: o.mod }} label="Add to list" />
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
