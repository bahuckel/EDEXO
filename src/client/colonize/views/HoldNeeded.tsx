/**
 * Shown in place of the trips while no hold is known: the ship flown has no cargo racks (an explorer's), or the
 * journal has not named its hold yet. The two reach the window alike (server/colonize/journalEvents.ts), so it says
 * both. More sellers cannot help here; the hold of the ship he hauls with can.
 */
import { useState } from "react";
import { typedWhole } from "../../../shared/typedNumber";
import { HOLD_PRESETS } from "../../holdPresets";
import { BTN, BTN_GO, Panel } from "./ui";

export function HoldNeeded({ onHold }: { onHold: (tons: number) => void }) {
  const [own, setOwn] = useState("");
  const tons = Math.floor(typedWhole(own) ?? 0);
  return (
    <Panel k="plan-no-hold" title="No hold to fill">
      <div className="cz-stack">
        <p style={{ margin: 0 }}>
          The ship you fly has no cargo racks, or the game has not said how big its hold is. Plan for the hold of the ship you
          haul with:
        </p>
        <div className="cz-actions">
          {HOLD_PRESETS.map((t) => (
            <button key={t} type="button" className={BTN} onClick={() => onHold(t)}>
              {t} t
            </button>
          ))}
        </div>
        <form
          className="cz-actions"
          onSubmit={(e) => {
            e.preventDefault();
            if (tons > 0) onHold(tons);
          }}
        >
          <input
            className="cz-input"
            inputMode="numeric"
            size={5}
            placeholder="tons"
            aria-label="Hold size in tons"
            value={own}
            onChange={(e) => setOwn(e.target.value)}
          />
          <button type="submit" className={BTN_GO} disabled={!(tons > 0)}>
            Plan
          </button>
        </form>
        <p className="cz-small cz-dim" style={{ margin: 0 }}>
          It stays until you change it: click Hold in the bar above, and leave it empty to follow your ship again.
        </p>
      </div>
    </Panel>
  );
}
