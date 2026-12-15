/**
 * Technology broker modules (1.4.7; owner: "pre-engineered modules (guardian and thargoid) their technology brokers
 * locations with distance to them"): every unlock EDEngineer lists (29 Guardian, 21 human), what it takes, whether the
 * commander unlocked it already (TechnologyBroker lines), and the nearest brokers of that kind.
 */
import { useEffect, useMemo, useState } from "react";
import { commodityMergeBucket } from "@shared/colonize/commodityKey";
import { brokerModules, coverage, nameOf, type EngData, type EngReply } from "./engData";
import { Ingredients, ListToggle } from "./EngParts";
import { NearestStations } from "./NearestStations";

const KIND_LABEL: Record<string, string> = { guardian: "Guardian", human: "Human", rescue: "Rescue megaship" };

export function BrokerList({ data, reply, onMaterial }: { data: EngData; reply: EngReply; onMaterial: (sym: string) => void }) {
  const [kind, setKind] = useState<string>("guardian");
  const kinds = useMemo(() => ["guardian", "human", ...new Set(data.broker.map((b) => b.broker).filter((k) => k !== "guardian" && k !== "human"))], [data]);
  const [open, setOpen] = useState<string | null>(null);
  const got = reply.state.brokerUnlocked;
  // Which broker items the journals show unlocked (TechnologyBroker lines name the module).
  const done = useMemo(() => new Set(data.broker.filter((b) => brokerModules(data, b).some((fd) => got[fd] != null)).map((b) => b.item)), [data, got]);
  const mine = Object.keys(got).map((fd) => data.modules[fd]?.name ?? fd);
  const rows = data.broker.filter((b) => b.broker === kind);
  useEffect(() => setOpen(null), [kind]);
  return (
    <div className="eng-broker">
      <div className="eng-subbar" role="radiogroup" aria-label="Broker">
        {kinds.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} className={`fdb-chip${kind === k ? " fdb-chip--on" : ""}`} onClick={() => setKind(k)}>
            {KIND_LABEL[k] ?? k} ({data.broker.filter((b) => b.broker === k).length})
          </button>
        ))}
      </div>
      {mine.length ? <p className="tiny">Your unlocks: {[...new Set(mine)].join(", ")}.</p> : null}
      <ul className="eng-cards">
        {rows.map((b) => {
          const cov = coverage(reply, b.ingredients);
          const isDone = done.has(b.item);
          const isOpen = open === b.item;
          return (
            <li key={b.item} className={`eng-card${isDone ? " is-done" : ""}`}>
              <button type="button" className="eng-card__head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : b.item)}>
                <strong>{b.item}</strong>
                {isDone ? (
                  <span className="eng-badge is-ok">{b.perPurchase ? "bought" : "unlocked"}</span>
                ) : (
                  <span className="eng-card__can">
                    {Object.keys(cov.short).length ? `${Object.keys(cov.short).length} of ${Object.keys(b.ingredients).length} short` : "materials on hand"}
                  </span>
                )}
              </button>
              {isOpen ? (
                <div className="eng-card__body">
                  {b.perPurchase ? <p className="dim tiny">Bought one at a time (pre-engineered), not a lasting unlock.</p> : null}
                  {b.costNote ? <p className="eng-bpnote is-pre">{b.costNote}</p> : null}
                  <PaidLine data={data} reply={reply} item={b} />
                  <Ingredients data={data} reply={reply} need={b.ingredients} onPick={onMaterial} />
                  <ListToggle item={{ kind: "broker", ref: b.item, qty: 1, label: `${b.item} (${kind} broker)` }} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {/* The brokers after the items the commander came for (Fable review E12). */}
      {kind === "guardian" || kind === "human" ? (
        <NearestStations what="broker" kind={kind} title={`Nearest ${kind} technology brokers`} pos={reply.position} />
      ) : (
        <p className="dim tiny">Sold at the rescue megaships' brokers (and Prospect&apos;s Deep in Mbooni, permit): not in the station list.</p>
      )}
      <p className="dim tiny">
        Commodities count what is in your ship's hold now (the game's Cargo.json).
      </p>
    </div>
  );
}

/** A commodity symbol from the journal ("thargoidtitandrivecomponent") in the recipe's own words where it names it. */
function commodityLabel(item: EngData["broker"][number], sym: string): string {
  const b = commodityMergeBucket(sym.replace(/^\$|_name;$/g, ""));
  const hit = Object.keys(item.ingredients).find((x) => x.startsWith("@") && commodityMergeBucket(x.slice(1)) === b);
  return hit ? hit.slice(1) : sym.replace(/^\$|_name;$/g, "");
}

/** What his own purchase of this item charged (TechnologyBroker line): the game's cost beats the published tables. */
function PaidLine({ data, reply, item }: { data: EngData; reply: EngReply; item: EngData["broker"][number] }) {
  const paid = brokerModules(data, item)
    .map((fd) => reply.state.brokerPaid?.[fd])
    .find(Boolean);
  if (!paid) return null;
  const parts = [
    ...Object.entries(paid.materials).map(([k, n]) => `${n} ${nameOf(data, k)}`),
    ...Object.entries(paid.commodities).map(([k, n]) => `${n} ${commodityLabel(item, k)}`),
  ];
  return (
    <p className="tiny">
      Your purchase{paid.at ? ` on ${new Date(paid.at).toLocaleDateString(undefined)}` : ""} charged: {parts.join(", ") || "nothing listed"}.
    </p>
  );
}
