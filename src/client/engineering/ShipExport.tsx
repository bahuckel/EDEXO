/**
 * The ship for EDSY, Inara and the other outfitting tools (owner 2026-12-13: "the same export option as they do"):
 * open it in EDSY, copy EDSY's import link, copy SLEF (EDSY's and Inara's import format) for this ship or the fleet.
 * The server builds them from the ship's last Loadout (shared/shipExport.ts).
 */
import { useState } from "react";
import { copyText } from "../copyText";

type What = "edsy" | "slef" | "fleet";

export function ShipExport({ shipId }: { shipId: number }) {
  const [done, setDone] = useState<{ what: What; ok: boolean; note: string } | null>(null);
  const copy = async (what: What) => {
    try {
      const r = await fetch(`/api/engineering/ship-export?${new URLSearchParams({ ship: what === "fleet" ? "all" : String(shipId) })}`);
      const j = (await r.json()) as { slef?: string; edsyUrl?: string | null; ships?: number; error?: string };
      if (!r.ok) throw new Error(j.error ?? `Failed (${r.status})`);
      const text = what === "edsy" ? j.edsyUrl : j.slef;
      if (!text) throw new Error("Nothing to copy");
      // copyText: the phone reaches the app over plain HTTP, with no Clipboard API there (review 2026-12-13).
      await copyText(text);
      setDone({ what, ok: true, note: what === "fleet" ? `Copied: ${j.ships} ships` : "Copied" });
    } catch (e) {
      setDone({ what, ok: false, note: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <div className="eng-shipexport">
      <a className="ui-btn ui-btn--secondary ui-btn--sm" href={`/api/engineering/ship-link?${new URLSearchParams({ ship: String(shipId) })}`} target="_blank" rel="noopener noreferrer">
        Open in EDSY
      </a>
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => void copy("edsy")} title="EDSY's import link for this ship">
        Copy EDSY link
      </button>
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => void copy("slef")} title="SLEF: paste into EDSY's or Inara's import">
        Copy SLEF
      </button>
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => void copy("fleet")} title="SLEF of every ship whose modules your journals know">
        SLEF, every ship
      </button>
      {done ? (
        <span className={`tiny ${done.ok ? "dim" : "eng-shipexport__err"}`} role="status">
          {done.note}
        </span>
      ) : null}
    </div>
  );
}
