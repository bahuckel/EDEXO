import { useState } from "react";
import { Tooltip } from "./ui/Tooltip";
import { DataDownloadsDialog } from "./options/DataDownloadsPanel";
import { checkDataUpdatesDue, useDataUpdatesDue } from "./dataUpdatesDue";

/**
 * The header's data icon beside the APIs pill, with a count in its corner: how many files there are to download, newer
 * versions and those never downloaded alike. The one place that says so, for the galaxy map's data too. Opens Download /
 * update data, which asks every source again as it opens.
 */
export function DataUpdatesIcon() {
  const st = useDataUpdatesDue();
  const [open, setOpen] = useState(false);
  const count = st.newer.length + st.missing.length;
  const tip = !st.known
    ? "Download / update data: checking your downloads against their sources."
    : count
      ? [st.newer.length ? `Newer: ${st.newer.join(", ")}.` : "", st.missing.length ? `Not downloaded: ${st.missing.join(", ")}.` : "", "Click to see and download."].filter(Boolean).join(" ")
      : "Download / update data: everything is here and up to date. Click to check again.";
  return (
    <>
      <Tooltip text={tip}>
        <button
          type="button"
          className="appbar-icon-btn data-updates-btn"
          aria-label={count ? `Download / update data: ${count} to download` : "Download / update data"}
          data-testid="data-updates"
          onClick={() => setOpen(true)}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 4v11" />
            <path d="M7 10l5 5 5-5" />
            <path d="M5 20h14" />
          </svg>
          {count ? (
            // The notices bell's count badge (shell.css), without its glow.
            <span className="exo-data-alerts-trigger__badge data-updates-btn__count" data-testid="data-updates-count">
              {count}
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
