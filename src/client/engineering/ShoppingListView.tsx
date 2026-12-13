/**
 * The shopping list (owner 2026-12-12: "Yes, in 1.4.7"): blueprints to grades, experimental effects, syntheses, broker
 * unlocks and on-foot upgrades and mods added from the other views; the materials they all take together against what
 * is held, what is short, and where it comes from — a trade from the commander's own surplus where the trader's rates
 * cover it (one grade down gives 3 for 1), the nearest trader of the kind, or a market for commodities.
 */
import { useMemo } from "react";
import { CAP, KIND_NAME, addNeeds, blueprintNeed, heldOf, nameOf, type EngData, type EngReply, type MatKind } from "./engData";
import type { ListItem } from "./useEngineering";

export function needOf(data: EngData, it: ListItem): Record<string, number> {
  const out: Record<string, number> = {};
  if (it.kind === "blueprint") addNeeds(out, blueprintNeed(data, it.ref, it.from ?? 0, it.to ?? 1), it.qty);
  else if (it.kind === "effect") addNeeds(out, data.effects[it.ref]?.mats ?? {}, it.qty);
  else if (it.kind === "synthesis") {
    const [type, grade] = it.ref.split("|");
    addNeeds(out, data.synthesis.find((s) => s.type === type && s.grade === grade)?.ingredients ?? {}, it.qty);
  } else if (it.kind === "broker") addNeeds(out, data.broker.find((b) => b.item === it.ref)?.ingredients ?? {}, it.qty);
  else if (it.kind === "onfoot") {
    const [kind, name, g] = it.ref.split("|");
    const hit = data.onFoot.find((o) => o.kind === kind && o.mod === name && (g === "mod" ? o.grade == null : String(o.grade) === g));
    addNeeds(out, hit?.ingredients ?? {}, it.qty);
  }
  return out;
}

interface Line {
  sym: string;
  need: number;
  have: number;
  short: number;
  kind: MatKind | "commodity" | "onfoot";
  grade: number | null;
}

/** A trade from surplus of the same kind, one or more grades up (each grade down gives 3 for 1). */
function tradeFor(data: EngData, reply: EngReply, l: Line, used: Record<string, number>): string | null {
  if (l.kind === "commodity" || l.kind === "onfoot" || l.grade == null || /^(guardian_|tg_)/.test(l.sym)) return null;
  let best: { sym: string; cost: number } | null = null;
  for (const [sym, m] of Object.entries(data.materials)) {
    if (m.kind !== l.kind || m.grade == null || m.grade <= l.grade || /^(guardian_|tg_)/.test(sym)) continue;
    const spare = heldOf(reply, sym) - (used[sym] ?? 0);
    const cost = Math.ceil(l.short / 3 ** (m.grade - l.grade));
    if (spare >= cost && (!best || cost < best.cost)) best = { sym, cost };
  }
  return best ? `trade ${best.cost} ${nameOf(data, best.sym)}` : null;
}

export function ShoppingListView({
  data,
  reply,
  items,
  canSave,
  onSave,
  onMaterial,
}: {
  data: EngData;
  reply: EngReply;
  items: ListItem[];
  canSave: boolean;
  onSave: (next: ListItem[]) => void;
  onMaterial: (sym: string) => void;
}) {
  const { lines, used } = useMemo(() => {
    const total: Record<string, number> = {};
    for (const it of items) addNeeds(total, needOf(data, it));
    const ls: Line[] = Object.entries(total).map(([sym, need]) => {
      const commodity = sym.startsWith("@");
      const m = data.materials[sym];
      const have = commodity ? 0 : heldOf(reply, sym);
      return {
        sym,
        need,
        have,
        short: commodity ? need : Math.max(0, need - have),
        kind: commodity ? "commodity" : m ? m.kind : "onfoot",
        grade: m?.grade ?? null,
      };
    });
    ls.sort((a, b) => Number(b.short > 0) - Number(a.short > 0) || a.kind.localeCompare(b.kind) || (a.grade ?? 0) - (b.grade ?? 0) || nameOf(data, a.sym).localeCompare(nameOf(data, b.sym)));
    return { lines: ls, used: total };
  }, [data, reply, items]);

  if (!items.length)
    return (
      <p className="dim">
        The list is empty. Add blueprints, experimental effects, syntheses, broker unlocks or on-foot upgrades with “+ List” in the other views.
      </p>
    );
  const shortCount = lines.filter((l) => l.short > 0).length;
  return (
    <div className="eng-list">
      <section>
        <h4 className="eng-h4">On the list</h4>
        <ul className="eng-listitems">
          {items.map((it, i) => (
            <li key={`${it.kind}|${it.ref}|${it.mtype ?? ""}|${it.to ?? ""}`}>
              <span className="eng-listitems__label">{it.label}</span>
              <label className="dim tiny">
                ×{" "}
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={it.qty}
                  disabled={!canSave}
                  onChange={(e) => {
                    const q = Math.max(1, Math.min(999, Math.round(Number(e.target.value) || 1)));
                    onSave(items.map((x, k) => (k === i ? { ...x, qty: q } : x)));
                  }}
                />
              </label>
              <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" disabled={!canSave} onClick={() => onSave(items.filter((_, k) => k !== i))} aria-label={`Remove ${it.label}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        {canSave ? (
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => onSave([])}>
            Clear the list
          </button>
        ) : null}
      </section>
      <section>
        <h4 className="eng-h4">{shortCount ? `Materials: ${shortCount} short` : "Materials: all on hand"}</h4>
        <table className="eng-total">
          <thead>
            <tr>
              <th>Material</th>
              <th>Need</th>
              <th>Held</th>
              <th>Short</th>
              <th>Where</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const trade = l.short > 0 ? tradeFor(data, reply, l, used) : null;
              const where =
                l.short <= 0
                  ? ""
                  : l.kind === "commodity"
                    ? "a commodity market"
                    : l.kind === "onfoot"
                      ? "on foot (settlements, bartenders)"
                      : /^(guardian_|tg_)/.test(l.sym)
                        ? "Guardian / Thargoid sites"
                        : (trade ?? `a ${KIND_NAME[l.kind].toLowerCase()} trader`);
              return (
                <tr key={l.sym} className={l.short > 0 ? "is-short" : "is-ok"}>
                  <td>
                    {l.kind === "commodity" || l.kind === "onfoot" ? (
                      nameOf(data, l.sym)
                    ) : (
                      <button type="button" className="eng-link" onClick={() => onMaterial(l.sym)}>
                        {nameOf(data, l.sym)}
                      </button>
                    )}
                    {l.grade ? <span className="eng-ingr__g">G{l.grade}</span> : null}
                    {l.grade && l.need > (CAP[l.grade] ?? Infinity) ? <span className="eng-badge is-mid" title="More than the storage cap: gather it in steps">over cap</span> : null}
                  </td>
                  <td className="eng-num">{l.need}</td>
                  <td className="eng-num">{l.kind === "commodity" ? "—" : l.have}</td>
                  <td className="eng-num">{l.short || ""}</td>
                  <td className="dim tiny">{where}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="dim tiny">Commodities are not counted (the cargo hold is not read here). A trade suggestion uses only what the rest of the list does not need.</p>
      </section>
    </div>
  );
}
