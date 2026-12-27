/**
 * Options › Journals and install: how much of the journals the app reads, the copies it kept, and what this install
 * runs on, for a bug report.
 */
import { useCallback, useState } from "react";
import {
  journalHistoryPresetLabel,
  journalHistoryWindowPresetChoices,
  parseJournalHistoryPreset,
} from "@shared/journalHistoryPreset";
import type { AppSnapshot } from "@shared/types";
import { copyText } from "../copyText";
import { Select } from "../ui/Select";
import { useToast } from "../ui/feedback";
import { OldCopiesPanel } from "./OldCopiesPanel";
import { OptionGroup, OptionRow } from "./OptionParts";
import { postSetting } from "./postSetting";

/**
 * "Copy diagnostics": one block of text for a support message — build, system, journal folder, how the journals were
 * read at start, LAN and upload switches, the last warnings. The server leaves out what is private
 * (server/diagnostics.ts); the text is shown here as well, so the commander sees what they are about to send, and can
 * copy it by hand where the clipboard is refused.
 */
function CopyDiagnostics() {
  const toast = useToast();
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/app/diagnostics", { cache: "no-store" });
      if (!r.ok) throw new Error(r.status === 501 ? "Not available in this build." : r.statusText);
      const t = await r.text();
      setText(t);
      try {
        await copyText(t);
        toast.success("Diagnostics copied — paste them into your message.");
      } catch {
        toast.info("Copy them from the box below.");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not read the diagnostics.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <OptionRow
      label="For a bug report"
      note="how the app is set up and its last warnings: no names, keys or links, your home folder as ~"
      below={
        text ? (
          <textarea
            className="options-diagnostics-text"
            readOnly
            value={text}
            rows={Math.min(18, text.split("\n").length)}
            onFocus={(e) => e.currentTarget.select()}
            aria-label="Diagnostics"
          />
        ) : null
      }
    >
      <button type="button" className="btn secondary ui-btn ui-btn--secondary ui-btn--md" disabled={busy} onClick={() => void copy()}>
        Copy diagnostics
      </button>
    </OptionRow>
  );
}

export function JournalsPanel({ snap, compare }: { snap: AppSnapshot; compare: boolean }) {
  const toast = useToast();
  const saveHistory = useCallback(
    (value: string) => {
      void postSetting("/api/settings/journal-history", { preset: parseJournalHistoryPreset(value) }).then((r) => {
        if (!r.ok) toast.error(r.error ?? "Could not save journal history option.");
      });
    },
    [toast],
  );
  const file = snap.journalPath ? snap.journalPath.split(/[/\\]/).pop() : "none";
  return (
    <>
      <OptionGroup
        title="Journals"
        help={
          <p>
            By default the app reads <strong>every</strong> <code>Journal.*.log</code> in your Elite folder. Pick a window
            and it reads only the logs that start inside it, counted back from now as the app runs. A change reads the
            journals again.
          </p>
        }
      >
        <OptionRow label="Journal history" labelFor="journal-history-window" note="how far back the app reads">
          <Select
            id="journal-history-window"
            className="options-inline-select"
            value={snap.journalHistoryPreset ?? "all"}
            options={(["all", ...journalHistoryWindowPresetChoices()] as const).map((p) => ({ value: p, label: journalHistoryPresetLabel(p) }))}
            onChange={saveHistory}
          />
        </OptionRow>
        {compare ? <OldCopiesPanel /> : null}
      </OptionGroup>
      <OptionGroup title="This install" testId="options-install">
        <OptionRow label="Journal" note={<code>{file}</code>}>
          {snap.journalFileCount > 0 ? (
            <span className="opt-row__note">
              {snap.journalFileCount.toLocaleString("en-US")} logs{" "}
              {snap.journalRebuilding ? "being read again for this version, figures may still change" : "read"}
            </span>
          ) : null}
        </OptionRow>
        {snap.lastJournalEventIso ? <OptionRow label="Last event read" note={`${snap.lastJournalEventIso.slice(0, 16).replace("T", " ")} UTC`} /> : null}
        {compare ? <OptionRow label="Species known" note={snap.speciesCount} /> : null}
        <CopyDiagnostics />
      </OptionGroup>
    </>
  );
}
