/**
 * The cards for signals the candidate list cannot fill (BodyPane.tsx): an unknown plant, a genus the scanner named
 * with no species that fits.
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
            <strong>{slot.genus ? `Unknown ${slot.genus}` : "Unknown plant"}</strong>
            <span className="dim tiny">
              {slot.genus
                ? "The scanner named this genus, and no species in the data fits this body. Worth a look: it may be a new find."
                : "A signal with no candidate the data knows. Worth a look: it may be a new find."}
            </span>
          </div>
        </article>
      ))}
    </div>
  );
}
