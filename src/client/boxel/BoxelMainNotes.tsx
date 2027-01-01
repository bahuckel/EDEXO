/**
 * The lines above the Boxels table (Boxel.tsx): the summary of the ticked boxels, the Spansh look-up's progress,
 * and the question before a cut ("Delete from here").
 */
import type { BoxelLookupStatus, SavedBoxelDTO } from "@shared/boxel";
import { RollingNumber } from "../ui/RollingNumber";
import type { BoxelSources } from "./boxelSources";

export function BoxelSummary({
  ticked,
  sources,
  rowCount,
}: {
  ticked: SavedBoxelDTO[];
  sources: BoxelSources;
  /** Every number of the ticked boxels; those of catalogue stars are no systems to fly. */
  rowCount: number;
}) {
  return (
    // Review P7 (owner, 2026-11-05): nine pieces were one line; the sources' split is in the tooltip.
    <div className="fdb-summary">
      <span>
        <strong>{ticked.length === 1 ? ticked[0]!.boxel : `${ticked.length} boxels`}</strong>
        {ticked.length === 1 ? ` in ${ticked[0]!.sector}` : ""}
      </span>
      <span title={sources.split}>
        <strong>
          <RollingNumber text={sources.flown.toLocaleString("en-US")} />
        </strong> / {(rowCount - sources.catalogue).toLocaleString("en-US")} flown
        {sources.skipped ? ` · ${sources.skipped.toLocaleString("en-US")} skipped` : ""}
        {sources.catalogue ? ` · ${sources.catalogue.toLocaleString("en-US")} catalogue` : ""}
        {sources.elsewhere ? ` · ${sources.elsewhere.toLocaleString("en-US")} known elsewhere` : ""}
      </span>
    </div>
  );
}

export function BoxelLookupLine({ lookup, onStop }: { lookup: BoxelLookupStatus; onStop: () => void }) {
  return (
    <p className="boxel-lookup-status" role="status">
      {lookup.running ? (
        <>
          Looking up <strong>{lookup.boxel}</strong> on {lookup.asking === "edexo-api" ? "EDEXO-API" : "Spansh"}: {lookup.systems.toLocaleString("en-US")}{" "}
          systems in {lookup.pages} page{lookup.pages === 1 ? "" : "s"}…{" "}
          <button
            type="button"
            className="fdb-chip"
            onClick={onStop}
          >
            Stop
          </button>
        </>
      ) : (
        <span className="dim">
          {lookup.boxel}: {lookup.note}
        </span>
      )}
    </p>
  );
}

export function BoxelCutAsk({
  cutAsk,
  byId,
  setCutAsk,
  patch,
}: {
  cutAsk: { id: string; n: number };
  byId: Map<string, SavedBoxelDTO>;
  setCutAsk: (ask: { id: string; n: number } | null) => void;
  patch: (id: string, body: Record<string, unknown>) => Promise<unknown>;
}) {
  const b = byId.get(cutAsk.id);
  if (!b) return null;
  const n = cutAsk.n;
  const after = b.end - n;
  // Offered only after the last system known to exist (knownMax), so nothing flown is cut.
  return (
    <div className="boxel-cut" role="alertdialog" aria-label="Delete from here">
      <span>
        Delete{" "}
        <strong>
          {b.boxel} -{n}
        </strong>
        {after > 0 ? ` and the ${after.toLocaleString("en-US")} after it` : ""}? The boxel will end
        at -{n - 1}.
      </span>
      <span className="boxel-cut__actions">
        <button
          type="button"
          className="fdb-chip boxel-del"
          onClick={() => {
            setCutAsk(null);
            void patch(b.id, { cutFrom: n });
          }}
        >
          Delete from -{n}
        </button>
        <button type="button" className="fdb-chip" onClick={() => setCutAsk(null)}>
          Cancel
        </button>
      </span>
    </div>
  );
}
