/**
 * Where EDEXO looks systems up (owner 2026-12-10: "if EDEXO-API is on, users can only send data and have other API
 * services as backup, if enabled"): EDEXO-API first while it is online, Spansh and EDSM behind it while this switch
 * is on (his default). While EDEXO-API is coming soon the switch shows, greyed out: Spansh and EDSM answer as before.
 */
import { useState } from "react";
import type { AppSnapshot } from "@shared/types";
import { FoldPanel } from "../ui/Fold";
import { postSetting } from "./postSetting";

export function LookupPanel({ lookups, comingSoon }: { lookups: AppSnapshot["lookups"]; comingSoon: boolean }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const backup = lookups?.backup ?? true;
  const local = lookups?.local === true;
  const summary = comingSoon ? "Spansh and EDSM" : backup ? "EDEXO-API, then Spansh / EDSM" : "EDEXO-API only";

  return (
    <FoldPanel
      foldKey="options-lookups"
      defaultOpen={false}
      className="options-meta-block"
      title="Look-ups"
      summary={summary + (local ? " · this PC's service" : "")}
      help={
        <>
          <p>
            Where EDEXO looks up systems you have not scanned yourself: their bodies, signals, names, boxels, the route
            ahead and Find Tritium.
          </p>
          <p>
            <strong>EDEXO-API first.</strong> {comingSoon ? "Once it is online, " : ""}EDEXO asks its own galaxy
            service first. With the switch on, Spansh and EDSM are asked when EDEXO-API has no answer or can&rsquo;t be
            reached; with it off, they are not asked for anything EDEXO-API can answer.
          </p>
          <p>
            What only Spansh or EDSM can do (Spansh route links, Colonize searches, carriers by callsign) keeps working
            either way. Sending to EDSM, EDDN, Canonn and EDEXO-API is set below and is not changed by this switch.
          </p>
          {comingSoon ? (
            <p>
              <strong>Coming soon.</strong> EDEXO-API is not online yet: EDEXO looks systems up on Spansh and EDSM, as
              before.
            </p>
          ) : null}
        </>
      }
    >
      {local ? (
        <p className="dim options-canonn-privacy">
          <strong>EDEXO-API on this PC.</strong> Your local service answers; every look-up goes to it.
        </p>
      ) : null}
      <label
        className={`options-toggle${comingSoon ? " options-toggle--soon" : ""}`}
        title={comingSoon ? "No effect until EDEXO-API is online: Spansh and EDSM answer now" : undefined}
        data-testid="lookup-backup-toggle"
      >
        <input
          type="checkbox"
          checked={backup}
          disabled={busy || comingSoon}
          onChange={(ev) => {
            const enabled = ev.target.checked;
            setBusy(true);
            setMsg(null);
            void postSetting("/api/settings/lookup-backup", { enabled })
              .then((r) => {
                if (!r.ok) setMsg(r.error ?? "Could not change the setting.");
              })
              .finally(() => setBusy(false));
          }}
        />
        <span>Use Spansh and EDSM when EDEXO-API can&rsquo;t answer</span>
        {comingSoon ? <span className="options-soon-tag">Coming soon</span> : null}
      </label>
      {msg ? <p className="warn tiny">{msg}</p> : null}
    </FoldPanel>
  );
}
