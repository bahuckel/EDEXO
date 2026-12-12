/**
 * Where EDEXO looks systems up (owner 2026-12-10: "if EDEXO-API is on, users can only send data and have other API
 * services as backup, if enabled"). Fable review 2026-12-11 §1.5 (owner: "proceed with the plan"): one choice of three
 * in place of the backup switch, EDEXO-API then Spansh / EDSM by default, and what the service says of each front
 * (whole, basic, thin) while it is online. While EDEXO-API is coming soon the choice shows, greyed out: Spansh and EDSM
 * answer as before.
 */
import { useState } from "react";
import type { AppSnapshot } from "@shared/types";
import { FoldPanel } from "../ui/Fold";
import { postSetting } from "./postSetting";

type Mode = "api-then-others" | "api-only" | "others-only";
const MODES: ReadonlyArray<{ key: Mode; label: string; hint: string }> = [
  {
    key: "api-then-others",
    label: "EDEXO-API, then Spansh / EDSM",
    hint: "EDEXO-API first. Spansh and EDSM when it can't be reached, beside it where its data is still thin, and for the body details it does not keep yet",
  },
  { key: "api-only", label: "EDEXO-API only", hint: "Nothing EDEXO-API can answer is asked of Spansh or EDSM" },
  { key: "others-only", label: "Spansh and EDSM only", hint: "EDEXO-API is not asked for anything; Spansh and EDSM answer, as before it" },
];
const FRONT_WORDS: Record<string, string> = {
  systems: "systems",
  bodies: "bodies",
  names: "names",
  boxels: "boxels",
  species: "logged species",
  known: "who has been there",
  hotspots: "ring hotspots",
  markets: "markets",
  ages: "star ages",
  honk: "honk body counts",
};

export function LookupPanel({
  lookups,
  comingSoon,
  live = false,
}: {
  lookups: AppSnapshot["lookups"];
  comingSoon: boolean;
  /** EDEXO-API is released: greyed out then means "not answering right now", not "not online yet". */
  live?: boolean;
}) {
  const down = comingSoon && live;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const mode: Mode = lookups?.mode ?? (lookups?.backup === false ? "api-only" : "api-then-others");
  const local = lookups?.local === true;
  const summary = comingSoon ? "Spansh and EDSM" : (MODES.find((m) => m.key === mode)?.label ?? MODES[0]!.label);
  const fronts = lookups?.fronts;
  const by = (state: string) =>
    fronts
      ? Object.entries(fronts)
          .filter(([, s]) => s === state)
          .map(([f]) => FRONT_WORDS[f] ?? f)
      : [];
  const thin = by("thin");
  const off = by("off");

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
            <strong>EDEXO-API, then Spansh / EDSM</strong> (the default). {comingSoon ? "Once it is online, " : ""}EDEXO
            asks its own galaxy service first; where its data is whole its answer stands. Spansh and EDSM are asked when
            it can&rsquo;t be reached, beside it where its data is still thin (ring hotspots, markets), and for the body
            details it does not keep yet (orbits, star subclass, materials) when you open a system.
          </p>
          <p>
            <strong>EDEXO-API only</strong> never asks Spansh or EDSM for anything EDEXO-API can answer.{" "}
            <strong>Spansh and EDSM only</strong> leaves EDEXO-API out of look-ups, as before it existed.
          </p>
          <p>
            What only Spansh or EDSM can do (Spansh route links, Colonize searches, carriers by callsign) keeps working
            either way. Sending to EDSM, EDDN, Canonn and EDEXO-API is set below and is not changed here.
          </p>
          {down ? (
            <p>
              <strong>Not answering right now.</strong> EDEXO asks EDEXO-API again every 30 minutes and at each start;
              meanwhile EDEXO looks systems up on Spansh and EDSM. Your choice here is kept.
            </p>
          ) : comingSoon ? (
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
          <strong>EDEXO-API on this PC.</strong> Your local service answers; look-ups go to it as chosen below.
        </p>
      ) : null}
      <div className="options-notify-grid" role="radiogroup" aria-label="Where EDEXO looks systems up" data-testid="lookup-mode">
        {MODES.map((m) => (
          <label
            key={m.key}
            className={`options-toggle${comingSoon ? " options-toggle--soon" : ""}`}
            title={
              down
                ? "No effect while EDEXO-API is not answering: Spansh and EDSM answer now"
                : comingSoon
                  ? "No effect until EDEXO-API is online: Spansh and EDSM answer now"
                  : m.hint
            }
          >
            <input
              type="radio"
              name="lookup-mode"
              checked={mode === m.key}
              disabled={busy || comingSoon}
              data-testid={`lookup-mode-${m.key}`}
              onChange={() => {
                setBusy(true);
                setMsg(null);
                void postSetting("/api/settings/lookup-mode", { mode: m.key })
                  .then((r) => {
                    if (!r.ok) setMsg(r.error ?? "Could not change the setting.");
                  })
                  .finally(() => setBusy(false));
              }}
            />
            <span>{m.label}</span>
          </label>
        ))}
        {comingSoon ? <span className="options-soon-tag">{down ? "Not answering" : "Coming soon"}</span> : null}
      </div>
      {!comingSoon && mode !== "others-only" && (thin.length || off.length) ? (
        <p className="dim tiny" data-testid="lookup-fronts">
          {thin.length ? <>Still filling on EDEXO-API: {thin.join(", ")}{mode === "api-then-others" ? " (Spansh asked beside it)" : ""}. </> : null}
          {off.length ? <>Not served yet: {off.join(", ")} (Spansh / EDSM).</> : null}
        </p>
      ) : null}
      {msg ? <p className="warn tiny">{msg}</p> : null}
    </FoldPanel>
  );
}
