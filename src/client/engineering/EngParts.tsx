/** Small parts the Engineering tab's views share: an ingredient list with what is held, a grade pip, a list button. */
import type { ReactNode } from "react";
import { CAP, cargoKnown, heldOf, nameOf, type EngData, type EngReply } from "./engData";

/** Each ingredient with held / needed; short ones marked. Commodities count the ship's hold (Cargo.json) once it is known. */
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
          <li key={k} className={`eng-ingr__row${!counted ? " is-commodity" : ok ? " is-ok" : " is-short"}`} title={commodity ? (counted ? "A commodity: in your ship's hold / needed" : "A commodity: the hold is not known yet") : undefined}>
            {onPick && !commodity ? (
              <button type="button" className="eng-link" onClick={() => onPick(k)} title="What uses it and where to get it">
                {nameOf(data, k)}
              </button>
            ) : (
              <span>{nameOf(data, k)}</span>
            )}
            {grade ? <span className="eng-ingr__g" title={`Grade ${grade}, cap ${CAP[grade]}`}>G{grade}</span> : null}
            <span className="eng-ingr__n">{!counted ? `${want} (commodity)` : `${have} / ${want}${commodity ? " in hold" : ""}`}</span>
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

export function AddButton({ onAdd, disabled, title, children }: { onAdd: () => void; disabled?: boolean; title?: string; children?: ReactNode }) {
  return (
    <button
      type="button"
      className="ui-btn ui-btn--secondary ui-btn--sm eng-add"
      onClick={onAdd}
      disabled={disabled}
      title={disabled ? "The shopping list is kept on the PC" : (title ?? "Add to the shopping list")}
    >
      {children ?? "+ List"}
    </button>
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
