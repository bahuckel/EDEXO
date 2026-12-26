/** A place in Options, named in a sentence and opened with a press: "Options → Notices". */
import { OPTIONS_SECTIONS, openOptions, type OptionsSection } from "./sections";

export function OptionsLink({ to }: { to: OptionsSection }) {
  return (
    <button type="button" className="opt-link" onClick={() => openOptions(to)}>
      Options → {OPTIONS_SECTIONS.find((s) => s.key === to)?.label}
    </button>
  );
}
