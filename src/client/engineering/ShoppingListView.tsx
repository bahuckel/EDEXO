/**
 * The shopping list (owner 2026-12-12: "Yes, in 1.4.7"): blueprints to grades, experimental effects, syntheses, broker
 * unlocks and on-foot upgrades and mods added from the other views; the materials they all take together against what
 * is held, what is short, and where it comes from — a trade from the commander's own surplus where the trader's rates
 * cover it (one grade down gives 3 for 1), the nearest trader of the kind, or a market for commodities.
 */
import { useMemo, useState, type ReactNode } from "react";
import { CopySystemButton } from "../CopySystemButton";
import {
  CAP,
  KIND_NAME,
  addNeeds,
  blueprintRolls,
  cargoKnown,
  mercKnown,
  MERC_COIN,
  MERC_WIP,
  fmtLy,
  heldOf,
  nameOf,
  nextEngineer,
  offersFor,
  tradeCost,
  tradeable,
  type EngData,
  type EngReply,
  type EngineerOffer,
  type MatKind,
} from "./engData";
import { mercUnpriced } from "./engSearch";
import { unlockText } from "./ModulesView";
import { StateBadge, useNearest } from "./NearestStations";
import { moduleKey, type ListItem } from "./useEngineering";
import { liveLine } from "./listLines";
import { MaterialBodies } from "./MaterialBodies";
import { SiteHint, useMaterialSites } from "./MaterialSites";
import { useConfirm } from "../ui/feedback";

/**
 * What one list item takes, `qty` times. A blueprint counts every roll (since Update 18.08 the rolls a grade takes are
 * fixed by the engineer's rank: here the one to fly to, as in Where to go; 5 where none can roll it yet).
 */
export function needOf(data: EngData, it: ListItem, reply: EngReply | null = null): Record<string, number> {
  const out: Record<string, number> = {};
  if (it.kind === "blueprint") addNeeds(out, blueprintRolls(data, reply, it.mtype ?? "", it.ref, it.from ?? 0, it.to ?? 1, it.quality ?? 1).need, it.qty);
  else if (it.kind === "effect") addNeeds(out, data.effects[it.ref]?.mats ?? {}, it.qty);
  else if (it.kind === "synthesis") {
    const [type, grade] = it.ref.split("|");
    addNeeds(out, data.synthesis.find((s) => s.type === type && s.grade === grade)?.ingredients ?? {}, it.qty);
  } else if (it.kind === "broker") addNeeds(out, data.broker.find((b) => b.item === it.ref)?.ingredients ?? {}, it.qty);
  else if (it.kind === "onfoot") addNeeds(out, onFootRow(data, it.ref)?.ingredients ?? {}, it.qty);
  return out;
}

/** The on-foot upgrade or mod a list item names ("suit|Maverick|3", "weapon|Magazine size|mod"). */
export function onFootRow(data: EngData, ref: string): EngData["onFoot"][number] | null {
  const [kind, name, g] = ref.split("|");
  return data.onFoot.find((o) => o.kind === kind && o.mod === name && (g === "mod" ? o.grade == null : String(o.grade) === g)) ?? null;
}

/** A list item whose cost the data has from before an update lowered it (its card says so; Fable review 2026-12-15, by the reader). */
export function oldCostNote(data: EngData, it: ListItem): string | null {
  return it.kind === "onfoot" ? (onFootRow(data, it.ref)?.costNote ?? null) : null;
}

export interface Line {
  sym: string;
  need: number;
  have: number;
  short: number;
  kind: MatKind | "commodity" | "onfoot" | "merc";
  grade: number | null;
}

/** A material (raw, manufactured, encoded): traded, gathered, picked in the materials view; not a commodity, an on-foot item or Merc Coin. */
const isMaterial = (l: Pick<Line, "kind">) => l.kind !== "commodity" && l.kind !== "onfoot" && l.kind !== "merc";

/** What is held cannot be counted yet: the hold before Cargo.json, Merc Coin before a Statistics event. */
const heldUnknown = (kind: Line["kind"], reply: EngReply | null) => (kind === "commodity" && !cargoKnown(reply)) || (kind === "merc" && !mercKnown(reply));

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

/**
 * The cheapest trade from the commander's own surplus (what the rest of the list does not need) at a trader of the
 * material's kind, by the trader's rates (tradeCost); the share of the surplus it uses breaks ties.
 */
function tradePick(data: EngData, reply: EngReply, l: Line, used: Record<string, number>): { sym: string; cost: number } | null {
  if (!isMaterial(l) || !tradeable(data, l.sym)) return null;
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
  notice = null,
  onSave,
  onMaterial,
  onPlan,
}: {
  data: EngData;
  reply: EngReply;
  items: ListItem[];
  canSave: boolean;
  /** Why the list cannot be changed (its read failed), shown on top (Fable review R3). */
  notice?: string | null;
  onSave: (next: ListItem[]) => void;
  onMaterial: (sym: string) => void;
  /** Modules → Paste an EDSY build (Fable review E10: the whole job in one step, offered where the list starts). */
  onPlan: () => void;
}) {
  // Each line as it counts now: a module's line from the module as it is, done ones left out (listLines.ts; the PC
  // also takes them off the saved list: usePruneDone). `i`: the line's place in `items`, for the times box and Remove.
  const open = useMemo(
    () =>
      items
        .map((it, i) => ({ ...liveLine(data, reply, it), i }))
        .filter((l) => !l.done),
    [data, reply, items],
  );
  const openItems = useMemo(() => open.map((l) => l.it), [open]);
  const { lines, trades } = useMemo(() => {
    const total: Record<string, number> = {};
    for (const l of open) addNeeds(total, needOf(data, l.it, reply));
    const ls: Line[] = Object.entries(total).map(([sym, need]) => {
      const commodity = sym.startsWith("@");
      const merc = sym === MERC_COIN;
      const m = data.materials[sym];
      const have = heldOf(reply, sym);
      const kind: Line["kind"] = commodity ? "commodity" : merc ? "merc" : m ? m.kind : "onfoot";
      return {
        sym,
        need,
        have,
        short: heldUnknown(kind, reply) ? need : Math.max(0, need - have),
        kind,
        grade: m?.grade ?? null,
      };
    });
    ls.sort((a, b) => Number(b.short > 0) - Number(a.short > 0) || a.kind.localeCompare(b.kind) || (a.grade ?? 0) - (b.grade ?? 0) || nameOf(data, a.sym).localeCompare(nameOf(data, b.sym)));
    return { lines: ls, trades: tradesFor(data, reply, ls, total) };
  }, [data, reply, open]);
  const sites = useMaterialSites(
    lines.filter((l) => l.short > 0 && isMaterial(l)).map((l) => l.sym),
    reply.position,
  );

  const confirm = useConfirm();
  const clear = async () => {
    const n = open.length;
    const ok = await confirm({
      title: "Clear the shopping list?",
      message: `${n === 1 ? "The one line on it is" : `All ${n} lines on it are`} removed. This cannot be undone.`,
      confirmLabel: "Clear the list",
      tone: "danger",
    });
    if (ok) onSave([]);
  };

  const noticeLine = notice ? (
    <p className="tiny eng-shipexport__err" role="status">
      {notice}
    </p>
  ) : null;
  if (!open.length)
    return (
      <div className="eng-empty">
        {noticeLine}
        <p className="dim">The list is empty. Add blueprints, experimental effects, syntheses, broker unlocks or on-foot upgrades with “Add to shopping list” in the other views, or start from a build:</p>
        <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={onPlan}>
          Start from an EDSY build
        </button>
      </div>
    );
  const short = lines.filter((l) => l.short > 0);
  const covered = lines.filter((l) => l.short <= 0);
  const oldCosts = open.filter((l) => oldCostNote(data, l.it)).length;
  const table = (rows: Line[], withWhere: boolean) => (
    <table className="eng-total">
      <thead>
        <tr>
          <th>Material</th>
          <th>Need</th>
          <th>Held</th>
          {withWhere ? (
            <>
              <th>Short</th>
              <th>Where</th>
            </>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((l) => (
          <tr key={l.sym} className={l.short > 0 ? "is-short" : "is-ok"}>
            <td>
              {!isMaterial(l) ? (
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
            <td className="eng-num">{heldUnknown(l.kind, reply) ? "—" : l.have}</td>
            {withWhere ? (
              <>
                <td className="eng-num">{l.short || ""}</td>
                <td className="dim tiny eng-where">
                  {whereOf(data, l, trades[l.sym] ?? null)}
                  <SiteHint sym={l.sym} sites={sites[l.sym]} />
                </td>
              </>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <div className="eng-list">
      <section>
        {noticeLine}
        <div className="eng-list__head">
          <h4 className="eng-h4">On the list</h4>
          <button type="button" className="eng-link" onClick={onPlan}>
            Start from an EDSY build
          </button>
        </div>
        <ul className="eng-listitems">
          {open.map(({ it, i, fitted }) => (
            // A module's line is one a module (four boosters: four keys); another by its work and plan.
            <li key={moduleKey(it) ? `${it.kind}|${moduleKey(it)}` : `${it.kind}|${it.ref}|${it.mtype ?? ""}|${it.from ?? ""}|${it.to ?? ""}|${it.quality ?? ""}|${it.plan ?? ""}`}>
              <span className="eng-listitems__label">
                {it.label}
                {oldCostNote(data, it) ? (
                  <span className="eng-badge is-mid" title={oldCostNote(data, it)!}>
                    old cost
                  </span>
                ) : null}
                {it.kind === "blueprint" && it.mtype && mercUnpriced(data, it.mtype, it.ref) ? (
                  <span className="eng-badge is-merc" title="It charges Merc Coin a roll besides the materials. How many is not published yet, so they are not counted here; the engineer's screen shows them.">
                    {MERC_WIP}
                  </span>
                ) : null}
                {fitted === false ? (
                  <span className="eng-badge is-dim" title="The ship's slot holds another module, or none: counted as it was added until this module is fitted there.">
                    not fitted
                  </span>
                ) : null}
              </span>
              {/* "× 200" read as 200 units (Fable review E3): it is how many times. */}
              <label className="dim tiny eng-times">
                <TimesBox value={it.qty} disabled={!canSave} onCommit={(q) => onSave(items.map((x, k) => (k === i ? { ...x, qty: q } : x)))} />{" "}
                {it.qty === 1 ? "time" : "times"}
              </label>
              <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" disabled={!canSave} onClick={() => onSave(items.filter((_, k) => k !== i))} aria-label={`Remove ${it.label}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        {canSave ? (
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => void clear()}>
            Clear the list
          </button>
        ) : null}
      </section>
      <section>
        <TripStops data={data} reply={reply} items={openItems} lines={lines} />
        <h4 className="eng-h4">{short.length ? `Short (${short.length})` : "Nothing short: every material is on hand"}</h4>
        {short.length ? table(short, true) : null}
        {covered.length ? (
          <details className="eng-covered">
            <summary>Covered ({covered.length})</summary>
            {table(covered, false)}
          </details>
        ) : null}
        <p className="dim tiny">
          {cargoKnown(reply) ? "Commodities are counted from your ship's hold (the game's Cargo.json)." : "Commodities are not counted until the game writes your hold (Cargo.json)."} A trade uses only what the rest of the list and the trades above it do not need.
          {oldCosts
            ? ` ${oldCosts === 1 ? "One on-foot mod" : `${oldCosts} on-foot mods`} on the list (“old cost”) ${oldCosts === 1 ? "is" : "are"} counted at a cost from before a later update lowered it: the totals may be high.`
            : ""}
        </p>
        <MaterialBodies data={data} syms={short.filter((l) => l.kind === "raw").map((l) => l.sym)} pos={reply.position} />
      </section>
    </div>
  );
}

/**
 * How many times a list line is wanted (Fable review 2026-12-15, by the reader): typed freely, emptied on the way, and
 * saved once on leaving the box or on Enter. It snapped an empty box to 1, so typing 5 over 3 gave 15, and every key
 * was a save. An empty or nonsense entry goes back to the saved number.
 */
export function TimesBox({ value, disabled, onCommit }: { value: number; disabled: boolean; onCommit: (q: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text == null) return;
    setText(null);
    const n = Math.round(Number(text));
    if (!text.trim() || !Number.isFinite(n) || n < 1) return;
    const q = Math.min(999, n);
    if (q !== value) onCommit(q);
  };
  return (
    <input
      type="number"
      min={1}
      max={999}
      value={text ?? String(value)}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

/** The Where cell with its kind of advice in front (Fable review E3): Trade, Trader, Market, On foot, Sites. */
function whereOf(data: EngData, l: Line, trade: string | null): ReactNode {
  const k = (word: string, text: ReactNode) => (
    <span className="eng-sitehint__line">
      <b className="eng-where__k">{word}:</b> {text}
    </span>
  );
  if (l.kind === "commodity") return k("Market", "a commodity market");
  if (l.kind === "onfoot") return k("On foot", "settlements, bartenders");
  if (l.kind === "merc") return k("Operations", "Merc Coin from Operations (about 1,000 a week at most); held: your balance at your last login");
  if (!tradeable(data, l.sym)) return k("Sites", "Guardian or Thargoid sites (no trader takes it)");
  const kind = KIND_NAME[l.kind as MatKind].toLowerCase();
  const a = /^[aeiou]/.test(kind) ? "an" : "a";
  return trade ? k("Trade", `${trade.replace(/^trade /, "")} at ${a} ${kind} trader`) : k("Trader", `${a} ${kind} trader (your surplus does not cover it)`);
}

/**
 * The trip the list asks for (Fable review E3: it stopped at "a raw trader"): the nearest trader of each kind a short
 * material needs, and the engineer to fly to for each blueprint (★ unlocked and nearest; else who could, with what
 * unlocks them).
 */
function TripStops({ data, reply, items, lines }: { data: EngData; reply: EngReply; items: readonly ListItem[]; lines: readonly Line[] }) {
  const kinds = (["raw", "manufactured", "encoded"] as const).filter((k) => lines.some((l) => l.short > 0 && l.kind === k && tradeable(data, l.sym)));
  const engineers = useMemo(() => {
    const by = new Map<string, { o: EngineerOffer; what: string[] }>();
    const nobody: string[] = [];
    for (const it of items) {
      if (it.kind !== "blueprint" || !it.mtype) continue;
      const to = it.to ?? 1;
      const go = nextEngineer(offersFor(data, reply, it.mtype, it.ref), to);
      const what = `${data.moduleTypes[it.mtype]?.name ?? it.mtype} G${to}`;
      if (!go) {
        nobody.push(what);
        continue;
      }
      const e = by.get(go.name) ?? { o: go, what: [] };
      if (!e.what.includes(what)) e.what.push(what);
      by.set(go.name, e);
    }
    return { list: [...by.values()].sort((a, b) => Number(b.o.progress === "Unlocked") - Number(a.o.progress === "Unlocked") || (a.o.distance ?? 1e12) - (b.o.distance ?? 1e12)), nobody };
  }, [data, reply, items]);
  if (!kinds.length && !engineers.list.length && !engineers.nobody.length) return null;
  return (
    <div className="eng-trip">
      <h4 className="eng-h4">Where to go</h4>
      <ul className="eng-trip__list">
        {kinds.map((k) => (
          <TraderStop key={k} kind={k} pos={reply.position} />
        ))}
        {engineers.list.map(({ o, what }) => (
          <li key={o.name} className={o.progress === "Unlocked" ? "is-pick" : ""}>
            <b>{o.progress === "Unlocked" ? "★ " : ""}{o.name}</b>
            {o.base ? `, ${o.base}` : ""}
            {o.system ? (
              <>
                , {o.system} <CopySystemButton system={o.system} />
              </>
            ) : null}{" "}
            <span className="dim">{fmtLy(o.distance)}</span> <span className="dim">— for {what.join(", ")}</span>
            {o.progress !== "Unlocked" ? (
              <div className="dim tiny">
                Not unlocked ({(o.progress ?? "unknown").toLowerCase()}){unlockText(data, o.name) ? `. To unlock: ${unlockText(data, o.name)}` : ""}
              </div>
            ) : null}
          </li>
        ))}
        {engineers.nobody.length ? <li className="dim tiny">No engineer in the data rolls: {engineers.nobody.join(", ")}.</li> : null}
      </ul>
    </div>
  );
}

function TraderStop({ kind, pos }: { kind: MatKind; pos: EngReply["position"] }) {
  const { rows, error } = useNearest("trader", kind, 1, "", pos);
  const r = rows?.[0];
  return (
    <li>
      <b>{KIND_NAME[kind]} trader</b>:{" "}
      {error ? (
        <span className="dim">{error}</span>
      ) : !rows ? (
        <span className="dim">looking…</span>
      ) : !r ? (
        <span className="dim">none found</span>
      ) : (
        <>
          {r.name}, {r.system} <CopySystemButton system={r.system} /> <span className="dim">{fmtLy(r.distanceLy)}</span>
          {r.pad ? <span className="dim"> · pad {r.pad}</span> : null}
          <StateBadge r={r} />
          {r.kindConfirmed ? <span className="dim" title="Your own trade there named it"> ✓</span> : null}
        </>
      )}
    </li>
  );
}
