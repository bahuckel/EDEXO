/**
 * Options › Look: what a panel snapshot stamps beside the EDEXO mark. All off by default; the EDEXO stamp itself has no
 * option. The camera sits on Exo-signals, Candidate species and the system map.
 */
import type { AppSnapshot } from "@shared/types";
import { useState } from "react";
import { OptionRow } from "./OptionParts";
import { postSetting } from "./postSetting";

const ROWS: { key: keyof NonNullable<AppSnapshot["photoStamp"]>; label: string }[] = [
  { key: "commander", label: "Commander name" },
  { key: "system", label: "System name" },
  { key: "timestamp", label: "Date and time (UTC)" },
];

export function SnapshotStampPanel({ prefs }: { prefs: AppSnapshot["photoStamp"] | undefined }) {
  const p = prefs ?? { commander: false, system: false, timestamp: false };
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <OptionRow
      label="Write on snapshots"
      note="beside the EDEXO stamp, on the pictures the camera buttons make"
      below={
        <div className="opt-ticks">
          {ROWS.map((r) => (
            <label key={r.key} className="options-toggle">
              <input
                type="checkbox"
                checked={p[r.key]}
                disabled={busy}
                onChange={(ev) => {
                  const value = ev.target.checked;
                  setBusy(true);
                  setMsg(null);
                  void postSetting("/api/settings/photo-stamp", { [r.key]: value })
                    .then((res) => {
                      if (!res.ok) setMsg(res.error ?? "Could not change the setting.");
                    })
                    .finally(() => setBusy(false));
                }}
              />
              <span>{r.label}</span>
            </label>
          ))}
          {msg ? <p className="warn tiny">{msg}</p> : null}
        </div>
      }
    />
  );
}
