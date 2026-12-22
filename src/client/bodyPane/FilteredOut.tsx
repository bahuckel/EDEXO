/**
 * What the commander's filter leaves out of a body's candidate list (owner, 2026-12-23): a line under the list, or, when
 * nothing here matches, the screen that says so in place of it.
 */
import { hiddenLeader, type ExoFilterView } from "@shared/exoFilter";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "2 signals, most likely Bacterium Aurasus 95 %." */
export function NoFilterMatch({ view, signals, onOpen }: { view: ExoFilterView; signals: number | null; onOpen: () => void }) {
  const leader = hiddenLeader(view);
  const facts = [
    signals != null && signals > 0 ? plural(signals, "biological signal", "biological signals") : null,
    leader ? `most likely ${leader}` : null,
  ].filter(Boolean);
  return (
    <div className="filter-none" role="note">
      <strong>Nothing here matches your filter</strong>
      {facts.length ? <span>{facts.join(", ")}.</span> : null}
      {view.bodyReason ? <span>Left out because {view.bodyReason}.</span> : null}
      <span className="dim">This body is at the back of the tabs, and the body keys skip it.</span>
      <button type="button" className="btn-top-neutral" onClick={onOpen}>
        Change the filter
      </button>
    </div>
  );
}

/** Under a list that shows some of them. */
export function FilteredOutLine({ view, onOpen }: { view: ExoFilterView; onOpen: () => void }) {
  const n = view.hidden.length;
  if (!n) return null;
  return (
    <p className="filter-line dim tiny">
      {plural(n, "candidate is", "candidates are")} left out by your filter, most likely {hiddenLeader(view)}.{" "}
      <button type="button" className="filter-line__open" onClick={onOpen}>
        Change
      </button>
    </p>
  );
}
