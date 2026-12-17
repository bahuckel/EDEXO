import { useState } from "react";
import { Tooltip } from "./ui/Tooltip";
import { DataDownloadsDialog } from "./options/DataDownloadsPanel";
import { checkEdastroArchiveDue, useEdastroArchiveDue } from "./edastroArchiveDue";
import { DUE_CLASS } from "./galaxyIndexDue";

/**
 * The header's download icon beside the APIs pill (owner 2026-12-17): shown only while EDEXO's release holds a newer
 * EDAstro archive than the points of interest, stellar phenomena or galactic records here. Opens Download / update data.
 */
export function EdastroArchiveIcon() {
  const due = useEdastroArchiveDue();
  const [open, setOpen] = useState(false);
  if (!due && !open) return null;
  return (
    <>
      {due ? (
        <Tooltip text="A newer EDAstro archive is on EDEXO's release (points of interest, stellar phenomena, galactic records). Click to download it.">
          <button
            type="button"
            className={`appbar-icon-btn edastro-archive-btn ${DUE_CLASS}`}
            aria-label="Download the newer EDAstro archive"
            data-testid="edastro-archive-due"
            onClick={() => setOpen(true)}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 4v11" />
              <path d="M7 10l5 5 5-5" />
              <path d="M5 20h14" />
            </svg>
          </button>
        </Tooltip>
      ) : null}
      {open ? (
        <DataDownloadsDialog
          onClose={() => {
            setOpen(false);
            void checkEdastroArchiveDue();
          }}
        />
      ) : null}
    </>
  );
}
