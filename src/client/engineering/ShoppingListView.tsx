/**
 * The shopping list (owner 2026-12-12: "Yes, in 1.4.7"): blueprints to grades, experimental effects, syntheses, broker
 * unlocks and on-foot upgrades and mods added from the other views; the materials they all take together against what
 * is held, what is short, and where it comes from — a trade from the commander's own surplus where the trader's rates
 * cover it (one grade down gives 3 for 1), the nearest trader of the kind, or a market for commodities.
 */
import { useMemo } from "react";
import { CAP, KIND_NAME, addNeeds, blueprintRolls, cargoKnown, heldOf, nameOf, tradeCost, tradeable, type EngData, type EngReply, type MatKind } from "./engData";
import type { ListItem } from "./useEngineering";
import { MaterialBodies } from "./MaterialBodies";
import { SiteHint, useMaterialSites } from "./MaterialSites";

/**
 * What one list item takes, `qty` times. A blueprint counts every roll (since Update 18.08 the rolls a grade takes are
 * fixed by the best unlocked engineer's rank; 5 where none can roll it yet).
 */
export function needOf(data: EngData, it: ListItem, reply: EngReply | null = null): Record<string, number> {
  const out: Record<string, number> = {};
  if (it.kind === "blueprint") addNeeds(out, blueprintRolls(data, reply, it.mtype ?? "", it.ref, it.from ?? 0, it.to ?? 1, it.quality ?? 1).need, it.qty);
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

export interface Line {
  sym: string;
  need: number;
  have: number;
  short: number;
  kind: MatKind | "commodity" | "onfoot";
  grade: number | null;
}

/**
 * The cheapest trade from the commander's own surplus (what the rest of the list does not need) at a trader of the
 * material's kind, by the trader's rates (tradeCost); the share of the surplus it uses breaks ties.
 */
export function tradeFor(data: EngData, reply: EngReply, l: Line, used: Record<string, number>): string | null {
  const t = tradePick(data, reply, l, used);
  return t ? `trade ${t.cost} ${nameOf(data, t.sym)}` : null;
}

/**
 * The trades for every short line, in the list's order: each one's material counts as used for the lines after it, so
 * one surplus is never offered twice (Fable review K6).
 */
export function tradesFor(data: EngData, reply: EngReply, lines: readonly Line[], used: Record<string, number>): Record<string, string> {
  const spent = { ...used };
  const out: Record<string, string> = {};
  for (const l of lines) {
    if (l.short <= 0) continue;
    const t = tradePick(data, reply, l, spent);
    if (!t) continue;
    spent[t.sym] = (spent[t.sym] ?? 0) + t.cost;
    out[l.sym] = `trade ${t.cost} ${nameOf(data, t.sym)}`;
  }
  return out;
}

function tradePick(data: EngData, reply: EngReply, l: Line, used: Record<string, number>): { sym: string; cost: number } | null {
  if (l.kind === "commodity" || l.kind === "onfoot" || !tradeable(data, l.sym)) return null;
  let best: { sym: string; cost: number; share: number } | null = null;
  for (const sym of Object.keys(data.materials)) {
    const cost = tradeCost(data, sym, l.sym, l.short);
    if (cost == null) continue;
    const spare = heldOf(reply, sym) - (used[sym] ?? 0);
    if (spare < cost) continue;
    const share = cost / spare;
    if (!best || share < best.share) best = { sym, cost, share };
  }
  return best ? { sym: best.sym, cost: best.cost } : null;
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
  const { lines, trades } = useMemo(() => {
    const total: Record<string, number> = {};
    for (const it of items) addNeeds(total, needOf(data, it, reply));
    const ls: Line[] = Object.entries(total).map(([sym, need]) => {
      const commodity = sym.startsWith("@");
      const m = data.materials[sym];
      const have = heldOf(reply, sym);
      return {
        sym,
        need,
        have,
        short: commodity && !cargoKnown(reply) ? need : Math.max(0, need - have),
        kind: commodity ? "commodity" : m ? m.kind : "onfoot",
        grade: m?.grade ?? null,
      };
    });
    ls.sort((a, b) => Number(b.short > 0) - Number(a.short > 0) || a.kind.localeCompare(b.kind) || (a.grade ?? 0) - (b.grade ?? 0) || nameOf(data, a.sym).localeCompare(nameOf(data, b.sym)));
    return { lines: ls, trades: tradesFor(data, reply, ls, total) };
  }, [data, reply, items]);
  const sites = useMaterialSites(lines.filter((l) => l.short > 0 && l.kind !== "commodity" && l.kind !== "onfoot").map((l) => l.sym));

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
              const trade = trades[l.sym] ?? null;
              const where =
                l.short <= 0
                  ? ""
                  : l.kind === "commodity"
                    ? "a commodity market"
                    : l.kind === "onfoot"
                      ? "on foot (settlements, bartenders)"
                      : !tradeable(data, l.sym)
                        ? "Guardian / Thargoid sites (no trader)"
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
                  <td className="eng-num">{l.kind === "commodity" && !cargoKnown(reply) ? "—" : l.have}</td>
                  <td className="eng-num">{l.short || ""}</td>
                  <td className="dim tiny">
                    {where}
                    {l.short > 0 ? <SiteHint sym={l.sym} sites={sites[l.sym]} /> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="dim tiny">
          {cargoKnown(reply) ? "Commodities are counted from your ship's hold (the game's Cargo.json)." : "Commodities are not counted until the game writes your hold (Cargo.json)."} A trade suggestion uses only what the rest of the list and the trades above it do not need.
        </p>
        <MaterialBodies data={data} syms={lines.filter((l) => l.short > 0 && l.kind === "raw").map((l) => l.sym)} />
      </section>
    </div>
  );
}
