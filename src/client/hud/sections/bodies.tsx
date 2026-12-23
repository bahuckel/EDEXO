import type { HudSnapshot } from "../types";
import { Head, type HudSection } from "../parts";
import { rowCap } from "../fitRows";
import { listBodyKey } from "./candidates";

/* ============================================================== Exo bodies ================== */
/*
  Every exobiology body of the system in one line, the one on show in a pill (owner, 2026-12-23: "Bodies: [1 A - 19M CR]
  | 1 B - 1M CR | …"). The app's tab order and its numbers (shared/exoBodyLine.ts); the previous / next body keys and a
  target in the game move the pill and the candidate list together. Long systems wrap: the window is click-through. In
  the cockpit, where the page may only be so tall, the bodies around the one on show stay (bodiesAround).
*/

/** About as many bodies as fit on one line. */
const BODIES_A_ROW = 3;

/** The bodies shown when there is room for `rows` lines: those around the one on show. */
export function bodiesAround<T extends { key: string }>(list: T[], at: string | null | undefined, rows: number): T[] {
  const most = rows * BODIES_A_ROW;
  if (list.length <= most) return list;
  const from = list.findIndex((b) => b.key === at) - Math.floor(most / 2);
  const start = Math.max(0, Math.min(from, list.length - most));
  return list.slice(start, start + most);
}

/** "19M", "2.8M", "119K": short enough for a line of them. */
export function shortCredits(n: number): string {
  if (n >= 1e6) {
    const m = n / 1e6;
    return `${m >= 9.95 ? Math.round(m) : Number(m.toFixed(1))}M`;
  }
  return n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n));
}

function Bodies({ d }: { d: HudSnapshot }) {
  const line = d.exoBodyLine;
  const list = line?.bodies ?? [];
  const leftOut = line?.leftOut ?? 0;
  const at = listBodyKey(d);
  const shown = bodiesAround(list, at, rowCap());
  return (
    <>
      <Head title="Exo bodies" status={d.journalBoot ? "Journal loading" : list.length ? String(list.length) : "None here"} />
      {list.length ? (
        <div className="body-line" data-f="line">
          {shown.map((b) => (
            <span
              key={b.key}
              className={
                "body-line__item" +
                (b.key === at ? " body-line__item--on" : "") +
                (b.done ? " body-line__item--done" : "") +
                (b.noMatch ? " body-line__item--out" : "")
              }
            >
              {b.label}
              <span className="body-line__cr">{b.credits != null ? ` - ${shortCredits(b.credits)} CR${b.x5 ? " ×5" : ""}` : " - ?"}</span>
            </span>
          ))}
        </div>
      ) : d.journalBoot ? null : (
        <p className="body-line__none">No exobiology bodies known in this system.</p>
      )}
      {shown.length < list.length ? <p className="body-line__none">+{list.length - shown.length} more, all of them in the app</p> : null}
      {leftOut ? (
        <p className="body-line__none" data-f="out">
          {leftOut} outside your filter
        </p>
      ) : null}
    </>
  );
}

export const bodies: HudSection = {
  // What it reads of the snapshot: drawn again only when one of these changed (Panel.tsx; tests/hudSectionKeys.test.tsx).
  keys: ["exoBodyLine", "exoOverlayFocusBodyKey", "journalBoot", "statusDestination", "targetLeads"],
  title: "Exo bodies",
  relevant: (d) => !!d.exoBodyLine && d.exoBodyLine.bodies.length + d.exoBodyLine.leftOut > 0,
  render: (d) => <Bodies d={d} />,
};
