/** Small parts the Engineering tab's views share: an ingredient list with what is held, a grade pip, a list button. */
import { useState, type ReactNode } from "react";
import { CAP, cargoKnown, heldOf, nameOf, type EngData, type EngReply } from "./engData";
import { sameItem, useListApi, type ListItem } from "./useEngineering";

/**
 * Each ingredient as "have 37, need 5", short ones with what is missing (Fable review E7: "37 / 5" read like
 * Inventory's held / cap). Commodities count the ship's hold (Cargo.json) once it is known.
 */
export function Ingredients({
  data,
  reply,
  need,
  times = 1,
  onPick,
}: {
  data: EngData | null;
  reply: EngReply | null;
  need: Record<string, number>;
  times?: number;
  onPick?: (sym: string) => void;
}) {
  const rows = Object.entries(need).filter(([, n]) => n > 0);
  if (!rows.length) return <p className="dim tiny">Nothing needed.</p>;
  return (
    <ul className="eng-ingr">
      {rows.map(([k, n]) => {
        const want = n * times;
        const commodity = k.startsWith("@");
        const counted = !commodity || cargoKnown(reply);
        const have = counted ? heldOf(reply, k) : null;
        const ok = have != null && have >= want;
        const grade = data?.materials[k]?.grade ?? null;
        return (
          <li key={k} className={`eng-ingr__row${!counted ? " is-commodity" : ok ? " is-ok" : " is-short"}`} title={commodity ? (counted ? "A commodity: counted in your ship's hold" : "A commodity: the hold is not known yet") : undefined}>
            {onPick && !commodity ? (
              <button type="button" className="eng-link" onClick={() => onPick(k)} title="What uses it and where to get it">
                {nameOf(data, k)}
              </button>
            ) : (
              <span>{nameOf(data, k)}</span>
            )}
            {grade ? <span className="eng-ingr__g" title={`Grade ${grade}, cap ${CAP[grade]}`}>G{grade}</span> : null}
            <span className="eng-ingr__n">
              {!counted ? (
                `need ${want} (commodity)`
              ) : (
                <>
                  have {have}
                  {commodity ? " in hold" : ""}, need {want}
                  {ok ? " ✓" : <span className="eng-ingr__short"> · short {want - (have ?? 0)}</span>}
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function GradePips({ grade, max = 5, title }: { grade: number; max?: number; title?: string }) {
  return (
    <span className="eng-pips" title={title ?? `Grade ${grade}`} aria-label={title ?? `Grade ${grade}`}>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={`eng-pip${i < grade ? " is-on" : ""}`} />
      ))}
    </span>
  );
}

/**
 * "Add to shopping list", and once it is there "On the list ✓ · remove" (Fable review E6). The list comes from
 * ListContext (EngineeringScreen); saving is the PC's.
 */
export function ListToggle({ item, disabled, label = "Add to shopping list" }: { item: ListItem; disabled?: boolean; label?: string }) {
  const list = useListApi();
  if (!list) return null;
  const on = list.items.some((x) => sameItem(x, item));
  if (on)
    return (
      <span className="eng-onlist" role="status">
        <span className="eng-onlist__ok">On the list ✓</span>
        {list.canSave ? (
          <button type="button" className="eng-link" onClick={() => list.remove(item)}>
            remove
          </button>
        ) : null}
      </span>
    );
  return (
    <button
      type="button"
      className="ui-btn ui-btn--secondary ui-btn--sm eng-add"
      onClick={() => list.add(item)}
      disabled={disabled || !list.canSave}
      title={!list.canSave ? "The shopping list is kept on the PC" : "Add to the shopping list"}
    >
      {label}
    </button>
  );
}

/** A line that opens to show more (an experimental effect's materials). */
export function Expander({ head, children, open: start = false }: { head: ReactNode; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <>
      <div className="eng-exp__head">
        <button type="button" className="eng-exp__toggle" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={open ? "Hide the materials" : "Show the materials"}>
          {open ? "▾" : "▸"}
        </button>
        {head}
      </div>
      {open ? <div className="eng-exp__body">{children}</div> : null}
    </>
  );
}

/** "Unlocked", "Invited", ... with its colour. */
export function UnlockBadge({ progress, rank }: { progress: string | null; rank: number | null }) {
  const p = progress ?? "Unknown";
  const cls = p === "Unlocked" ? "is-ok" : p === "Invited" || p === "Acquainted" ? "is-mid" : "is-dim";
  return (
    <span className={`eng-badge ${cls}`} title={rank != null ? `${p}, rank ${rank}` : p}>
      {p}
      {rank != null && p === "Unlocked" ? ` · rank ${rank}` : ""}
    </span>
  );
}
