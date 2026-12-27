/** Small parts the Engineering tab's views share: an ingredient list with what is held, a grade pip, a list button. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CAP, MERC_COIN, cargoKnown, heldOf, mercKnown, nameOf, type EngData, type EngReply } from "./engData";
import type { EngCarrierKind } from "@shared/engineeringState";
import { CARRIER_TAG } from "./listLines";
import { lineReplaced, onList, useListApi, type ListItem } from "./useEngineering";

/**
 * Each ingredient as "have 37, need 5", short ones with what is missing (Fable review E7: "37 / 5" read like
 * Inventory's held / cap). Commodities count the ship's hold (Cargo.json) once it is known.
 */
export function Ingredients({
  data,
  reply,
  need,
  onPick,
}: {
  data: EngData | null;
  reply: EngReply | null;
  need: Record<string, number>;
  onPick?: (sym: string) => void;
}) {
  const rows = Object.entries(need).filter(([, n]) => n > 0);
  if (!rows.length) return <p className="dim tiny">Nothing needed.</p>;
  return (
    <ul className="eng-ingr">
      {rows.map(([k, want]) => {
        const commodity = k.startsWith("@");
        const merc = k === MERC_COIN;
        const counted = commodity ? cargoKnown(reply) : merc ? mercKnown(reply) : true;
        const have = counted ? heldOf(reply, k) : null;
        const ok = have != null && have >= want;
        const grade = data?.materials[k]?.grade ?? null;
        return (
          <li key={k} className={`eng-ingr__row${!counted ? " is-commodity" : ok ? " is-ok" : " is-short"}`} title={
              commodity
                ? counted
                  ? "A commodity: counted in your ship's hold"
                  : "A commodity: the hold is not known yet"
                : merc
                  ? counted
                    ? "Merc Coin, from Operations: your balance as of your last login"
                    : "Merc Coin, from Operations: your balance comes with your next login"
                  : undefined
            }
          >
            {onPick && !commodity && !merc ? (
              <button type="button" className="eng-link" onClick={() => onPick(k)} title="What uses it and where to get it">
                {nameOf(data, k)}
              </button>
            ) : (
              <span>{nameOf(data, k)}</span>
            )}
            {grade ? <span className="eng-ingr__g" title={`Grade ${grade}, cap ${CAP[grade]}`}>G{grade}</span> : null}
            <span className="eng-ingr__n">
              {!counted ? (
                `need ${want} (${merc ? "balance not read yet" : "commodity"})`
              ) : (
                <>
                  have {have}
                  {commodity ? " in hold" : merc ? " at login" : ""}, need {want}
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

/** A hex nut face-on (the game draws engineering grades as nuts; owner 2026-12-13): the hexagon and its hole. */
const NUT = "M9.6 5L7.3 9H2.7L0.4 5L2.7 1H7.3Z M6.8 5A1.8 1.8 0 1 0 3.2 5A1.8 1.8 0 1 0 6.8 5Z";

/** The grade as a row of nuts, the reached ones filled (owner 2026-12-13: "nuts there, like the game"). */
export function GradePips({ grade }: { grade: number }) {
  const label = `Grade ${grade}`;
  return (
    <svg className="eng-pips" viewBox="0 0 54 10" role="img" aria-label={label}>
      <title>{label}</title>
      {Array.from({ length: 5 }, (_, i) => (
        <path key={i} className={`eng-pip${i < grade ? " is-on" : ""}`} d={NUT} transform={`translate(${i * 11} 0)`} fillRule="evenodd" />
      ))}
    </svg>
  );
}

/**
 * "Add to shopping list", and once it is there "On the list ✓ · remove" (Fable review E6). The list comes from
 * ListContext (EngineeringScreen); saving is the PC's.
 */
export function ListToggle({ item, disabled, label = "Add to shopping list" }: { item: ListItem; disabled?: boolean; label?: string }) {
  const list = useListApi();
  // A module's item: on the list when that module's own line is this work, whoever added it ("Add what is left", an
  // EDSY build, this button); the other boosters' lines do not count (owner 2026-12-15, list lines tied to modules).
  // Another item: a line of the same work not tied to a module (Fable review G1).
  const on = !!list && onList(list.items, item);
  // The module has a line for other work (another grade, blueprint or effect): adding takes its place, and says so.
  const swap = list ? lineReplaced(list.items, item) : null;
  // The pressed button is replaced by the other one: focus goes with it instead of dropping to the page (Fable review
  // 2026-12-15, by the reader).
  const addRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    (on ? removeRef : addRef).current?.focus();
  }, [on]);
  if (!list) return null;
  if (on)
    return (
      <span className="eng-onlist" role="status">
        <span className="eng-onlist__ok">On the list ✓</span>
        {list.canSave ? (
          <button
            ref={removeRef}
            type="button"
            className="eng-link"
            onClick={() => {
              pressed.current = true;
              list.remove(item);
            }}
          >
            remove
          </button>
        ) : null}
      </span>
    );
  return (
    <button
      ref={addRef}
      type="button"
      className="ui-btn ui-btn--secondary ui-btn--sm eng-add"
      onClick={() => {
        pressed.current = true;
        list.add(item);
      }}
      disabled={disabled || !list.canSave}
      title={!list.canSave ? (list.why ?? "The shopping list is kept on the PC") : swap ? `Takes the place of this module's line on the list: ${swap.label}` : "Add to the shopping list"}
    >
      {swap ? "Replace on the list" : label}
    </button>
  );
}

/** A line that opens to show more (an experimental effect's materials). */
export function Expander({ head, children }: { head: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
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

/** Beside a ship stored on a carrier: whose kind it is. */
export function CarrierBadge({ kind }: { kind: EngCarrierKind }) {
  return (
    <span className={`eng-badge is-carrier${kind === "squadron" ? " is-squadron" : ""}`} title={`Stored on a ${kind} carrier`}>
      {CARRIER_TAG[kind]}
    </span>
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
