/**
 * The Boxels side menu's saved boxels (Boxel.tsx): one row per boxel with its tick, name, progress bar, counts and
 * its actions, or the note that stands in for an empty list.
 */
import { boxelDone, type SavedBoxelDTO } from "@shared/boxel";
import { GoldenTag } from "../BoxelAdvice";
import { LoadingNote } from "../ui/Loading";
import { BoxelSideActions } from "./BoxelSideActions";
import { catalogueStarsTitle } from "./catalogueStars";
import type { SideTab } from "./boxelLabels";

export function BoxelSavedList({
  saved,
  sideShown,
  sideTab,
  sideQuery,
  ids,
  tick,
  only,
  looked,
  running,
  copied,
  copyText,
  lookUpBoxel,
  patch,
  addBoxel,
  remove,
}: {
  saved: SavedBoxelDTO[] | null;
  /** The saved boxels of this tab that match the search. */
  sideShown: SavedBoxelDTO[];
  sideTab: SideTab;
  sideQuery: string;
  /** The ticked boxels, in the table. */
  ids: string[];
  tick: (id: string, on: boolean) => void;
  only: (id: string) => void;
  looked: Map<string, { fetchedAt: string; systems: number }>;
  running: boolean;
  copied: string | null;
  copyText: (text: string) => void;
  lookUpBoxel: (b: SavedBoxelDTO) => void;
  patch: (id: string, body: Record<string, unknown>) => Promise<unknown>;
  addBoxel: (system: string, end?: number | null) => void;
  remove: (id: string) => void;
}) {
  return !saved ? (
    <LoadingNote className="tiny" label="Reading…" />
  ) : saved.length === 0 ? (
    <p className="dim tiny">
      No boxels yet. Paste a system such as Eol Prou AB-C d1-23 in <strong>Add a boxel</strong>, or press{" "}
      <strong>Add</strong> while you are in one.
    </p>
  ) : sideShown.length === 0 ? (
    <p className="dim tiny">
      {sideTab === "explored"
        ? "None yet: a boxel moves here when every system is flown or skipped."
        : sideQuery.trim()
          ? "No saved boxel matches."
          : "Every saved boxel is done."}
    </p>
  ) : (
    <ul className="boxel-side__list">
      {sideShown.map((b) => {
        const on = ids.includes(b.id);
        const done = boxelDone(b);
        return (
          <li
            key={b.id}
            className={`boxel-side__item${on ? " boxel-side__item--on" : ""}${done ? " boxel-side__item--done" : ""}`}
          >
            <label className="boxel-side__tick">
              <input
                type="checkbox"
                checked={on}
                onChange={(ev) => tick(b.id, ev.target.checked)}
                aria-label={`Show ${b.boxel} in ${b.sector} in the table`}
              />
            </label>
            <button
              type="button"
              className="boxel-side__name"
              title="Show only this boxel"
              onClick={() => only(b.id)}
            >
              <strong>{b.boxel}</strong> <span className="dim">{b.sector}</span>
              {b.current ? <span className="boxel-side__here">you are here</span> : null}
              {b.run ? (
                <span
                  className="boxel-side__here"
                  title="Boxel run: after every jump its next system is on the clipboard (F7 finishes it)"
                >
                  run
                </span>
              ) : null}
              <GoldenTag boxel={b.boxel} />
            </button>
            <span
              className="boxel-side__bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={b.total}
              aria-valuenow={b.flown + b.skipped.length}
              aria-label={`${b.flown} of ${b.total} flown`}
            >
              <span style={{ width: `${b.total ? ((b.flown + b.skipped.length) / b.total) * 100 : 100}%` }} />
            </span>
            <span className="boxel-side__count dim tiny">
              {b.flown} / {b.total} flown
              {b.skipped.length ? ` · ${b.skipped.length} skipped` : ""}
              {b.catalogue ? <span title={catalogueStarsTitle(b.catalogue)}> · {b.catalogue} catalogue</span> : null}
              {" · "}
              <span className={b.notable ? "boxel-notable" : undefined}>{b.notable} notable</span>
              {b.endKnown ? <span title="You checked in the galaxy map that the next system does not exist"> · ends at -{b.end}</span> : null}
            </span>
            <span className="boxel-side__actions boxel-side__actions--menu">
              <BoxelSideActions
                b={b}
                lookedAt={looked.get(b.id)}
                lookupRunning={running}
                copied={copied}
                onCopy={copyText}
                onLookUp={() => lookUpBoxel(b)}
                onPatch={(body) => void patch(b.id, body)}
                onSetEnd={(n) => addBoxel(b.lastSystem, n)}
                onDelete={() => remove(b.id)}
              />
            </span>
          </li>
        );
      })}
    </ul>
  );
}
