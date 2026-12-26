/**
 * The prediction-miss log, a row of Options › Developer: every species found on a body where the app did not point at
 * it. The accuracy probe only re-measures bodies already in the journal; this grows wherever the commander flies.
 *
 * A count rather than a list: the records carry body parameters and the whole candidate list, which belongs in a file to
 * diff. Silent at zero: "no misses recorded" on a fresh install would read as a claim nothing has earned.
 */
import { useState } from "react";
import type { AppSnapshot } from "@shared/types";
import { OptionRow } from "./options/OptionParts";
import { postSetting } from "./options/postSetting";
import { useToast } from "./ui/feedback";

export function ExoMissLogPanel({ outliers }: { outliers: AppSnapshot["exoOutliers"] }) {
  const toast = useToast();
  const [opening, setOpening] = useState(false);
  if (!outliers || outliers.total <= 0) return null;
  const parts = [
    outliers.absent > 0 ? `${outliers.absent} not listed at all` : null,
    outliers.unlikelyOnly > 0 ? `${outliers.unlikelyOnly} only behind “show unlikely”` : null,
    outliers.rankedLow > 0 ? `${outliers.rankedLow} listed but ranked too low` : null,
    outliers.colour > 0 ? `${outliers.colour} in a colour the app did not predict` : null,
  ].filter(Boolean);

  return (
    <OptionRow
      label={`Misses recorded: ${outliers.total.toLocaleString("en-US")}`}
      note={`species you found where the app did not point at them${parts.length ? `: ${parts.join(", ")}` : ""}. Kept on this PC, with the body's figures, for the next correction.`}
    >
      <button
        type="button"
        className="btn secondary ui-btn ui-btn--secondary ui-btn--sm"
        disabled={opening}
        onClick={() => {
          setOpening(true);
          void postSetting("/api/settings/open-miss-log", {})
            .then((r) => {
              if (!r.ok) toast.error(r.error ?? "Could not open the miss log.");
            })
            .finally(() => setOpening(false));
        }}
      >
        Open JSON
      </button>
    </OptionRow>
  );
}
