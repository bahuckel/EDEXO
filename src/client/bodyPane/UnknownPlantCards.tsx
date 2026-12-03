/**
 * The cards for signals the candidate list cannot fill (BodyPane.tsx): an unknown plant, a genus the scanner named
 * with no species that fits, or Bacterium switched off in the search.
 */
import type { UnknownPlantSlot } from "@shared/unknownPlants";

/** One card per signal the candidate list cannot fill (client/unknownPlants.ts). */
export function UnknownPlantCards({ slots }: { slots: readonly UnknownPlantSlot[] }) {
  return (
    <div className="species-list species-list--unknown">
      {slots.map((slot, i) => (
        <article key={i} className="species-card species-card--unknown">
          <div className="species-unknown-mark" aria-hidden>
            ?
          </div>
          <div className="species-unknown-text">
            <strong>
              {slot.genus && slot.maybeBacterium
                ? `${slot.genus} — switched off in the search`
                : slot.genus
                  ? `Unknown ${slot.genus}`
                  : slot.maybeBacterium
                    ? "Unknown plant — probably Bacterium"
                    : "Unknown plant"}
            </strong>
            <span className="dim tiny">
              {slot.genus && slot.maybeBacterium
                ? "The scanner named Bacterium here. Switch Bacterium on above the list to see which one."
                : slot.genus
                ? "The scanner named this genus, and no species in the data fits this body. Worth a look: it may be a new find."
                : slot.maybeBacterium
                  ? "A signal with no candidate. Bacterium is switched off in the search; if it is not that, it may be a new find."
                  : "A signal with no candidate the data knows. Worth a look: it may be a new find."}
            </span>
          </div>
        </article>
      ))}
    </div>
  );
}
