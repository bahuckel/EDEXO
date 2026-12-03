/**
 * The Boxels side menu's three lists as tabs (Boxel.tsx): to fly, done, and flown through, each with its count.
 */
import type { SavedBoxelDTO } from "@shared/boxel";
import { tabListKeyDown } from "../ui/Tabs";
import type { SideTab } from "./boxelLabels";

export function BoxelSideTabs({
  sideTab,
  setSideTab,
  saved,
  exploredCount,
  showPrevious,
  prevTotal,
}: {
  sideTab: SideTab;
  setSideTab: (k: SideTab) => void;
  saved: SavedBoxelDTO[] | null;
  exploredCount: number;
  showPrevious: boolean;
  prevTotal: number | null;
}) {
  return (
    <div className="boxel-side__tabs" role="tablist" aria-label="Which boxels" onKeyDown={(ev) => tabListKeyDown(ev, { follow: true })}>
      {(
        [
          // Review P4 (owner, 2026-11-05): fully explored ones are saved too, so "Saved" said too little.
          ["saved", "To fly", saved ? saved.length - exploredCount : null],
          ["explored", "Done", saved ? exploredCount : null],
          ["history", "Flown through", showPrevious ? prevTotal : null],
        ] as const
      ).map(([k, label, n]) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={sideTab === k}
          tabIndex={sideTab === k ? 0 : -1}
          className={`disc-tab${sideTab === k ? " disc-tab--on" : ""}`}
          onClick={() => setSideTab(k)}
        >
          {label}
          {n != null ? <span className="dim tiny"> {n.toLocaleString("en-US")}</span> : null}
        </button>
      ))}
    </div>
  );
}
