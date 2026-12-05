/**
 * The Boxels table's search row (Boxel.tsx): what the search looks at, the words or star type, the Not flown yet,
 * Nobody logged and Dice columns switches, and how many systems are shown.
 */
import { Select } from "../ui/Select";
import { BOXEL_FILTER_KINDS, BOXEL_STAR_OPTIONS, type BoxelFilterKind } from "../boxelFilter";

export function BoxelFilterBar({
  filterKind,
  setFilterKind,
  filterQuery,
  setFilterQuery,
  suggestions,
  notFlownOnly,
  setNotFlownOnly,
  unloggedOnly,
  setUnloggedOnly,
  diceColumns,
  setDiceColumns,
  shownCount,
  allCount,
}: {
  filterKind: BoxelFilterKind;
  setFilterKind: (v: BoxelFilterKind) => void;
  filterQuery: string;
  setFilterQuery: (v: string) => void;
  suggestions: string[];
  notFlownOnly: boolean;
  setNotFlownOnly: (on: boolean) => void;
  unloggedOnly: boolean;
  setUnloggedOnly: (on: boolean) => void;
  diceColumns: boolean;
  setDiceColumns: (on: boolean) => void;
  /** The systems the filter leaves, of all the ticked boxels' systems. */
  shownCount: number;
  allCount: number;
}) {
  const kindDef = BOXEL_FILTER_KINDS.find((k) => k.value === filterKind)!;
  return (
    <div className="boxel-filter" role="search">
      {/* Not "Looking for" above it, which says where to fly (owner 2026-12-05: "a bit misleading"): this narrows the table. */}
      <span className="dim tiny">Show only systems with</span>
      <Select
        ariaLabel="What the search looks at"
        className="boxel-filter__kind"
        value={filterKind}
        options={BOXEL_FILTER_KINDS.map((k) => ({ value: k.value, label: k.label }))}
        onChange={(v) => {
          // A star type's key means nothing to the other searches, and their words nothing to the list.
          if ((v === "star") !== (filterKind === "star")) setFilterQuery("");
          setFilterKind(v);
        }}
      />
      {filterKind === "star" ? (
        <Select
          ariaLabel="Show only systems with a star type"
          className="boxel-filter__input boxel-filter__star"
          value={BOXEL_STAR_OPTIONS.some((o) => o.value === filterQuery) ? filterQuery : ""}
          options={[...BOXEL_STAR_OPTIONS]}
          onChange={(v) => setFilterQuery(v)}
        />
      ) : (
        <input
          type="search"
          className="my-exo-search-input boxel-filter__input"
          placeholder={kindDef.hint}
          aria-label={`Show only systems with ${kindDef.label}`}
          list={suggestions.length ? "boxel-filter-suggest" : undefined}
          value={filterQuery}
          onChange={(ev) => setFilterQuery(ev.target.value)}
        />
      )}
      {filterKind !== "star" && suggestions.length ? (
        <datalist id="boxel-filter-suggest">
          {suggestions.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      ) : null}
      <button
        type="button"
        className={`disc-chip${notFlownOnly ? " disc-chip--on" : ""}`}
        aria-pressed={notFlownOnly}
        onClick={() => setNotFlownOnly(!notFlownOnly)}
      >
        Not flown yet
      </button>
      <button
        type="button"
        className={`disc-chip${unloggedOnly ? " disc-chip--on" : ""}`}
        aria-pressed={unloggedOnly}
        title="Systems nobody logged: not in your journals, the galaxy index, a Spansh look-up or a route you plotted — a first discovery, if the system is there. Look the boxel up on Spansh to be sure (a system it does not have reads “not on Spansh”)."
        onClick={() => setUnloggedOnly(!unloggedOnly)}
      >
        Nobody logged
      </button>
      <button
        type="button"
        className={`disc-chip${diceColumns ? " disc-chip--on" : ""}`}
        aria-pressed={diceColumns}
        title="Two more columns from each system's own dice: its arrival star's birth mass, and how its age is made (window, young, old)"
        onClick={() => setDiceColumns(!diceColumns)}
      >
        Dice columns
      </button>
      <span className="dim tiny">
        {shownCount === allCount
          ? `${allCount.toLocaleString("en-US")} systems`
          : `${shownCount.toLocaleString("en-US")} of ${allCount.toLocaleString("en-US")}`}
      </span>
    </div>
  );
}
