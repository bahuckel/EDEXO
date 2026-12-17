import { useState } from "react";
import { Tooltip } from "./ui/Tooltip";
import { DataDownloadsDialog } from "./options/DataDownloadsPanel";
import { checkDataUpdatesDue, useDataUpdatesDue } from "./dataUpdatesDue";
import { DUE_CLASS } from "./galaxyIndexDue";

/**
 * The header's data icon beside the APIs pill (plan-1.4.8 item 16, owner 2026-12-17: "there indefinitely"): always
 * shown; it pulses with a count while downloads have newer data at their source. Opens Download / update data, which
 * asks every source again as it opens.
 */
export function DataUpdatesIcon() {
  const st = useDataUpdatesDue();
  const [open, setOpen] = useState(false);
  const due = st.due > 0;
  const tip = !st.known
    ? "Download / update data: checking your downloads against their sources."
    : due
      ? `Newer data for ${st.labels.join(", ")}. Click to see and update.`
      : "Download / update data: everything here is up to date. Click to check again.";
  return (
    <>
      <Tooltip text={tip}>
        <button
          type="button"
          className={`appbar-icon-btn data-updates-btn${due ? ` ${DUE_CLASS}` : ""}`}
          aria-label={due ? `Download / update data: ${st.due} with newer data` : "Download / update data"}
          data-testid="data-updates"
          onClick={() => setOpen(true)}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 4v11" />
            <path d="M7 10l5 5 5-5" />
            <path d="M5 20h14" />
          </svg>
          {due ? (
            // The notices bell's count badge, in its notice colour (shell.css).
            <span className="exo-data-alerts-trigger__badge exo-data-alerts-trigger__badge--notice" data-testid="data-updates-count">
              {st.due}
            </span>
          ) : null}
        </button>
      </Tooltip>
      {open ? (
        <DataDownloadsDialog
          onClose={() => {
            setOpen(false);
            void checkDataUpdatesDue();
          }}
        />
      ) : null}
    </>
  );
}
