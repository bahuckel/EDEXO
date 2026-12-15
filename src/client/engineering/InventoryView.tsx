/**
 * The Engineering tab's Inventory (1.4.7; owner: "Inventory (split into materials and encoded materials)"): every
 * material by kind and grade with what is held against the cap; a material's panel says what uses it (blueprints,
 * experimental effects, synthesis, broker unlocks), the nearest trader of its kind and the trade rates.
 */
import { useMemo, useState } from "react";
import { CAP, KIND_NAME, heldOf, tradeable, type EngData, type EngReply, type MatKind } from "./engData";
import { NearestStations } from "./NearestStations";

export function InventoryView({
  data,
  reply,
  picked,
  onPick,
}: {
  data: EngData;
  reply: EngReply;
  picked: string | null;
  onPick: (sym: string | null) => void;
}) {
  const [view, setView] = useState<"materials" | "encoded">(() => (picked && data.materials[picked]?.kind === "encoded" ? "encoded" : "materials"));
  const [onlyHeld, setOnlyHeld] = useState(false);
  const kinds: MatKind[] = view === "encoded" ? ["encoded"] : ["raw", "manufactured"];
  const at = reply.materials.at;
  return (
    <div className="eng-inv">
      <div className="eng-subbar">
        <div role="radiogroup" aria-label="Materials">
          {(
            [
              ["materials", "Materials"],
              ["encoded", "Encoded"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={view === k} className={`fdb-chip${view === k ? " fdb-chip--on" : ""}`} onClick={() => setView(k)}>
              {label}
            </button>
          ))}
        </div>
        <label className="dim tiny eng-check">
          <input type="checkbox" checked={onlyHeld} onChange={(e) => setOnlyHeld(e.target.checked)} /> Held only
        </label>
        <span className="dim tiny">{at ? `Counts from your login at ${new Date(at).toLocaleString(undefined)} and every change since.` : "No Materials line yet: counts come at the next login."}</span>
      </div>
      <div className="eng-inv__body">
        <div className="eng-inv__grid">
          {kinds.map((k) => (
            <KindTable key={k} data={data} reply={reply} kind={k} onlyHeld={onlyHeld} picked={picked} onPick={onPick} />
          ))}
        </div>
        {picked && data.materials[picked] ? <MaterialPanel data={data} reply={reply} sym={picked} onClose={() => onPick(null)} /> : null}
      </div>
    </div>
  );
}

function KindTable({
  data,
  reply,
  kind,
  onlyHeld,
  picked,
  onPick,
}: {
  data: EngData;
  reply: EngReply;
  kind: MatKind;
  onlyHeld: boolean;
  picked: string | null;
  onPick: (sym: string) => void;
}) {
  const byGrade = useMemo(() => {
    const g: [number, [string, { name: string }][]][] = [];
    for (let i = 1; i <= 5; i++) {
      const list = Object.entries(data.materials)
        .filter(([, m]) => m.kind === kind && m.grade === i)
        .sort((a, b) => a[1].name.localeCompare(b[1].name));
      if (list.length) g.push([i, list]);
    }
    const loose = Object.entries(data.materials).filter(([, m]) => m.kind === kind && m.grade == null);
    if (loose.length) g.push([0, loose]);
    return g;
  }, [data, kind]);
  return (
    <section className="eng-kind" aria-label={KIND_NAME[kind]}>
      <h4 className="eng-h4">{KIND_NAME[kind]}</h4>
      {byGrade.map(([g, list]) => {
        const rows = list.filter(([k]) => !onlyHeld || heldOf(reply, k) > 0);
        if (!rows.length) return null;
        return (
          <div key={g} className="eng-gradeblock">
            <div className="eng-gradeblock__h">{g ? `Grade ${g} · cap ${CAP[g]}` : "Grade not known"}</div>
            <ul>
              {rows.map(([k, m]) => {
                const have = heldOf(reply, k);
                const cap = g ? CAP[g] : 0;
                return (
                  <li key={k}>
                    <button type="button" className={`eng-matrow${picked === k ? " is-picked" : ""}${have ? "" : " is-none"}`} onClick={() => onPick(k)}>
                      <span className="eng-matrow__name">{m.name}</span>
                      <span className="eng-matrow__n">
                        {have}
                        {cap ? <span className="dim">/{cap}</span> : null}
                      </span>
                      {cap ? (
                        <span className="eng-bar" aria-hidden="true">
                          <span style={{ width: `${Math.min(100, (100 * have) / cap)}%` }} className={have >= cap ? "is-full" : ""} />
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

/** What uses a material: blueprints by grade, experimental effects, synthesis, broker unlocks. */
function usesOf(data: EngData, sym: string) {
  const blueprints: { name: string; grades: number[] }[] = [];
  for (const [, b] of Object.entries(data.blueprints)) {
    const grades = b.grades.flatMap((g, i) => (g.mats[sym] ? [i + 1] : []));
    if (grades.length) blueprints.push({ name: b.name, grades });
  }
  const effects = Object.values(data.effects).filter((e) => e.mats[sym]).map((e) => e.name);
  const synthesis = data.synthesis.filter((s) => s.ingredients[sym]).map((s) => `${s.type} (${s.grade})`);
  const broker = data.broker.filter((b) => b.ingredients[sym]).map((b) => b.item);
  return { blueprints, effects: [...new Set(effects)], synthesis, broker };
}

function MaterialPanel({ data, reply, sym, onClose }: { data: EngData; reply: EngReply; sym: string; onClose: () => void }) {
  const m = data.materials[sym]!;
  const have = heldOf(reply, sym);
  const u = useMemo(() => usesOf(data, sym), [data, sym]);
  const special = !tradeable(data, sym);
  return (
    <aside className="eng-matpanel" aria-label={m.name}>
      <header className="eng-detail__head">
        <h3>{m.name}</h3>
        <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>
      <p>
        {KIND_NAME[m.kind]}
        {m.grade ? `, grade ${m.grade}` : ""} · held <strong>{have}</strong>
        {m.grade ? ` of ${CAP[m.grade]}` : ""}
        {m.nameUnverified ? <span className="dim tiny"> (name not confirmed yet)</span> : null}
      </p>
      {special ? (
        <p className="dim tiny">
          Material traders do not take or give it (Guardian, Thargoid and obelisk materials): it comes from their sites (Synthesis → Laboratory → Guardian for the Guardian ones).
        </p>
      ) : (
        <>
          <NearestStations what="trader" kind={m.kind} title={`Nearest ${KIND_NAME[m.kind].toLowerCase()} material traders`} limit={4} pos={reply.position} />
          <p className="dim tiny">
            Trader rates: within one row (family) a grade down gives 3 for 1 and a grade up costs 6 for 1; another row of the same kind costs a further 6 for 1, and going down it trades in pairs: two for 1, 3, 9 or 27 (one to four grades down). A trader trades only its own kind.
          </p>
        </>
      )}
      <h4 className="eng-h4">Used by</h4>
      {u.blueprints.length ? (
        <p className="tiny">
          <strong>Blueprints:</strong> {u.blueprints.map((b) => `${b.name} G${b.grades.join("/")}`).join(", ")}
        </p>
      ) : null}
      {u.effects.length ? (
        <p className="tiny">
          <strong>Experimental effects:</strong> {u.effects.join(", ")}
        </p>
      ) : null}
      {u.synthesis.length ? (
        <p className="tiny">
          <strong>Synthesis:</strong> {u.synthesis.join(", ")}
        </p>
      ) : null}
      {u.broker.length ? (
        <p className="tiny">
          <strong>Technology broker:</strong> {u.broker.join(", ")}
        </p>
      ) : null}
      {!u.blueprints.length && !u.effects.length && !u.synthesis.length && !u.broker.length ? <p className="dim tiny">Nothing in the data uses it.</p> : null}
    </aside>
  );
}
