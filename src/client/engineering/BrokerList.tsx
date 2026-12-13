/**
 * Technology broker modules (1.4.7; owner: "pre-engineered modules (guardian and thargoid) their technology brokers
 * locations with distance to them"): every unlock EDEngineer lists (29 Guardian, 21 human), what it takes, whether the
 * commander unlocked it already (TechnologyBroker lines), and the nearest brokers of that kind.
 */
import { useEffect, useMemo, useState } from "react";
import { brokerModules, coverage, type EngData, type EngReply } from "./engData";
import { AddButton, Ingredients } from "./EngParts";
import { NearestStations } from "./NearestStations";
import type { ListItem } from "./useEngineering";

export function BrokerList({
  data,
  reply,
  canSave,
  onAdd,
  onMaterial,
}: {
  data: EngData;
  reply: EngReply;
  canSave: boolean;
  onAdd: (it: ListItem) => void;
  onMaterial: (sym: string) => void;
}) {
  const [kind, setKind] = useState<"guardian" | "human">("guardian");
  const [open, setOpen] = useState<string | null>(null);
  const got = reply.state.brokerUnlocked;
  // Which broker items the journals show unlocked (TechnologyBroker lines name the module).
  const done = useMemo(() => new Set(data.broker.filter((b) => brokerModules(data, b.item).some((fd) => got[fd] != null)).map((b) => b.item)), [data, got]);
  const mine = Object.keys(got).map((fd) => data.modules[fd]?.name ?? fd);
  const rows = data.broker.filter((b) => b.broker === kind);
  useEffect(() => setOpen(null), [kind]);
  return (
    <div className="eng-broker">
      <div className="eng-subbar" role="radiogroup" aria-label="Broker">
        {(["guardian", "human"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} className={`fdb-chip${kind === k ? " fdb-chip--on" : ""}`} onClick={() => setKind(k)}>
            {k === "guardian" ? "Guardian" : "Human"} ({data.broker.filter((b) => b.broker === k).length})
          </button>
        ))}
      </div>
      {mine.length ? <p className="tiny">Your unlocks: {[...new Set(mine)].join(", ")}.</p> : null}
      <NearestStations what="broker" kind={kind} title={`Nearest ${kind} technology brokers`} />
      <ul className="eng-cards">
        {rows.map((b) => {
          const cov = coverage(reply, b.ingredients);
          const isDone = done.has(b.item);
          const isOpen = open === b.item;
          return (
            <li key={b.item} className={`eng-card${isDone ? " is-done" : ""}`}>
              <button type="button" className="eng-card__head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : b.item)}>
                <strong>{b.item}</strong>
                {isDone ? <span className="eng-badge is-ok">unlocked</span> : <span className="eng-card__can">{Object.keys(cov.short).length ? `${Object.keys(cov.short).length} short` : "materials on hand"}</span>}
              </button>
              {isOpen ? (
                <div className="eng-card__body">
                  <Ingredients data={data} reply={reply} need={b.ingredients} onPick={onMaterial} />
                  <AddButton disabled={!canSave} onAdd={() => onAdd({ kind: "broker", ref: b.item, qty: 1, label: `${b.item} (${kind} broker)` })} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="dim tiny">
        Newer broker items (the Mk II modules, Merc Coin items) are not in the data yet. Commodities are listed but not counted: the journals do not keep the cargo hold here.
      </p>
    </div>
  );
}
