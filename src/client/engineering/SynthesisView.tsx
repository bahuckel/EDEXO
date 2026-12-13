/**
 * The Engineering tab's Synthesis (1.4.7; owner: "synthesis - FSD injections, AFM refills and all other things from the
 * list"). On top the Laboratory, moved here from the galaxy map (owner 2026-12-13: "Fold into Engineering"): what the
 * jumponium, AFM and Guardian materials make and the nearest bodies and sites for them (a body picked opens the map on
 * it). Below, every synthesis recipe, Basic / Standard / Premium: what it does, what it takes against what is held,
 * how many can be made now.
 */
import { useMemo, useState } from "react";
import { JumponiumDrawer } from "../galaxy3d/JumponiumDrawer";
import { requestGalaxyFly } from "../galaxyFlyRequest";
import { coverage, type EngData, type EngReply } from "./engData";
import { AddButton, Ingredients } from "./EngParts";
import type { ListItem } from "./useEngineering";

export function SynthesisView({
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
  const [part, setPart] = useState<"lab" | "all">("lab");
  const pos = reply.position;
  const shipKey = pos ? `${Math.round(pos.x)},${Math.round(pos.y)},${Math.round(pos.z)}` : "";
  const types = useMemo(() => {
    const m = new Map<string, EngData["synthesis"]>();
    for (const s of data.synthesis) m.set(s.type, [...(m.get(s.type) ?? []), s]);
    const order = ["FSD Injection", "AFM Refill", "Limpets", "SRV Refuel", "SRV Repair", "SRV Ammo Restock", "Life Support", "Heat Sink Launcher", "Chaff Launcher"];
    return [...m.entries()].sort((a, b) => {
      const ia = order.indexOf(a[0]);
      const ib = order.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a[0].localeCompare(b[0]);
    });
  }, [data]);
  const grades = ["Basic", "Standard", "Premium"];
  return (
    <div className="eng-synth">
      <div className="eng-subbar" role="radiogroup" aria-label="Synthesis">
        {(
          [
            ["lab", "Laboratory: jumponium, AFM, Guardian"],
            ["all", `Every recipe (${types.length})`],
          ] as const
        ).map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={part === k} className={`fdb-chip${part === k ? " fdb-chip--on" : ""}`} onClick={() => setPart(k)}>
            {label}
          </button>
        ))}
      </div>
      {part === "lab" ? (
        <JumponiumDrawer embedded shipKey={shipKey} onPick={requestGalaxyFly} />
      ) : (
        <ul className="eng-cards eng-cards--synth">
          {types.map(([type, list]) => (
            <li key={type} className="eng-card">
              <div className="eng-card__title">
                <strong>{type}</strong>
              </div>
              <div className="eng-synth__grades">
                {grades.map((g) => {
                  const r = list.find((x) => x.grade === g);
                  if (!r) return null;
                  const cov = coverage(reply, r.ingredients);
                  const fx = r.effects.filter((e) => e.name).map((e) => `${e.name}${e.value ? ` ${e.value}` : ""}`);
                  return (
                    <div key={g} className={`eng-synth__g${cov.times ? " is-ok" : ""}`}>
                      <div className="eng-synth__gh">
                        <span>{g}</span>
                        <span className="eng-card__can">{cov.times ? `can make ${cov.times}×` : "short"}</span>
                        <AddButton disabled={!canSave} onAdd={() => onAdd({ kind: "synthesis", ref: `${type}|${g}`, qty: 1, label: `${type} (${g})` })} />
                      </div>
                      {fx.length ? <p className="dim tiny">{fx.join(" · ")}</p> : null}
                      <Ingredients data={data} reply={reply} need={r.ingredients} onPick={onMaterial} />
                    </div>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
