/** The button that opens the exobiology filter, with the number of rules set. */
import { exoFilterRules, type ExoFilter } from "@shared/exoFilter";

export function ExoFilterButton({ filter, onOpen }: { filter: ExoFilter; onOpen: () => void }) {
  const rules = exoFilterRules(filter);
  return (
    <button
      type="button"
      className={`candidate-species-filter-toggle btn-top-toggle${rules ? " btn-top-toggle--on" : ""}`}
      onClick={onOpen}
      aria-haspopup="dialog"
      title={rules ? `${rules} rule${rules === 1 ? "" : "s"} set: some species or bodies are left out. Click to change.` : "Choose which species and bodies you want to see. Everything is shown now."}
    >
      {rules ? `Filter (${rules})` : "Filter"}
    </button>
  );
}
