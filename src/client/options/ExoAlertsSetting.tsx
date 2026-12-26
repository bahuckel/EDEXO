/**
 * Options › Exobiology: where the codex-consistency alerts look, and showing dismissed ones again. The envelope in the
 * app bar stays hidden until it has something to say, so its switches live here.
 */
import { useState } from "react";
import { EXO_ALERT_DETECT_FEEDER_LS, EXO_ALERT_DETECT_JOURNAL_LS, requestExoAlertRescan, setExoAlertSource } from "../exoAlertsStore";
import { readLsBool } from "../lsPrefs";
import { OptionGroup, OptionRow, OptionSwitch } from "./OptionParts";

export function ExoAlertsSetting() {
  const [journal, setJournal] = useState(() => readLsBool(EXO_ALERT_DETECT_JOURNAL_LS, true));
  const [feeder, setFeeder] = useState(() => readLsBool(EXO_ALERT_DETECT_FEEDER_LS, true));
  return (
    <OptionGroup
      title="Codex alerts"
      help={
        <>
          <p>
            The envelope beside the bell shows when the species data disagrees with what was seen: a journal scan the
            codex data does not allow, or an Exo-Feeder profile that contradicts it. It stays hidden while there is
            nothing to show.
          </p>
          <p>
            <strong>Show dismissed again</strong> brings back the alerts you dismissed for the sources ticked here; with
            Exo-Feeder ticked it also reloads the species data from disk.
          </p>
        </>
      }
    >
      <OptionSwitch
        label="Check against the journal"
        checked={journal}
        onChange={(on) => {
          setJournal(on);
          setExoAlertSource("journal", on);
        }}
      />
      <OptionSwitch
        label="Check against Exo-Feeder profiles"
        checked={feeder}
        onChange={(on) => {
          setFeeder(on);
          setExoAlertSource("feeder", on);
        }}
      />
      <OptionRow label="Dismissed alerts">
        <button type="button" className="btn-top-neutral ui-btn ui-btn--secondary ui-btn--sm" disabled={!journal && !feeder} onClick={() => requestExoAlertRescan()}>
          Show dismissed again
        </button>
      </OptionRow>
    </OptionGroup>
  );
}
