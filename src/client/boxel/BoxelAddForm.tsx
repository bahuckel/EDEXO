/**
 * The Boxels screen's one field in the header (Boxel.tsx): paste any system of a boxel to save it, or Add with the
 * field empty to save the boxel you are in.
 */
import type { BoxelName } from "@shared/boxel";

export function BoxelAddForm({
  addInput,
  setAddInput,
  addTarget,
  addWhat,
  typed,
  addBoxel,
}: {
  addInput: string;
  setAddInput: (v: string) => void;
  /** The system Add saves, else null (Add is off). */
  addTarget: string | null;
  /** The boxel Add saves, for the button's words. */
  addWhat: BoxelName | null;
  /** The field holds a system with a boxel name (not the boxel you are in). */
  typed: boolean;
  addBoxel: (system: string) => void;
}) {
  /*
    One field (review P1, owner 2026-11-05): "Current boxel", "Plan" and "Last system #" overlapped. Any system
    of a boxel adds it, flown or not; empty, Add takes the boxel you are in. Its end is set on its own row (⋯).
  */
  return (
    <form
      className="boxel-current"
      onSubmit={(ev) => {
        ev.preventDefault();
        if (addTarget) addBoxel(addTarget);
      }}
    >
      <input
        className="carriers-search__input boxel-add__input"
        value={addInput}
        placeholder="Add a boxel: paste any system of it"
        aria-label="Add a boxel: any system name in it, flown or not"
        onChange={(ev) => setAddInput(ev.target.value)}
      />
      <button
        type="submit"
        className="fdb-chip fdb-chip--on fdb-chip--primary ui-btn ui-btn--primary ui-btn--sm"
        disabled={!addTarget}
        title={
          addWhat
            ? `Save ${addWhat.boxel} in ${addWhat.sector} and show it`
            : addInput.trim()
              ? "Type a system with a boxel name (sector, letters, mass code and number)"
              : "You are in a system with a catalogue name, which belongs to no boxel: paste a system of the boxel"
        }
      >
        {addWhat ? `Add ${addWhat.boxel}${typed ? "" : " (you are here)"}` : "Add"}
      </button>
    </form>
  );
}
