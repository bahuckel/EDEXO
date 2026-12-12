/**
 * Options: sending to Canonn, to EDDN and to EDEXO-API (moved out of OptionsPanels.tsx, audit 2026-10-22; EDEXO-API
 * owner 2026-12-06).
 */
import { FoldPanel } from "../ui/Fold";
import type { AppSnapshot } from "@shared/types";
import { useState } from "react";
import { postSetting } from "./postSetting";


/**
 * Contributing discoveries back to Canonn Research.
 *
 * The privacy line is the point of this panel, not a footnote on it. Canonn's endpoint takes the
 * journal line verbatim with the commander's name attached — there is no anonymous form and no key
 * to scope it down — so the switch itself is the whole consent and it has to say so **before** it is
 * flipped, not behind the `?`. That is the one difference from the two EDSM boxes: everything else
 * folds away, and "your CMDR name is shared" does not.
 */
export function CanonnUploadPanel({ state }: { state: AppSnapshot["canonnUpload"] }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  return (
    <FoldPanel
      foldKey="options-canonn"
      defaultOpen={false}
      className="options-meta-block"
      title="Send to Canonn"
      summary={state.enabled ? "on" : "off"}
      help={
        <>
          <p>
            Canonn Research is a community science archive of exobiology and other discoveries. Sending yours
            adds them to its research; nothing in this app depends on it.
          </p>
          <p>
            <strong>What is sent</strong> — organic scans, the sales that date them, codex entries, and
            whatever else Canonn is currently asking for, as the game wrote them.
          </p>
          <p>
            <strong>Only live events.</strong> Turning this on never uploads your existing journals; it starts
            from the next thing you scan.
          </p>
          <p>
            <a href="https://canonn.science/" target="_blank" rel="noreferrer noopener">
              canonn.science
            </a>
          </p>
        </>
      }
    >
      <p className="dim options-canonn-privacy">
        <strong>Your CMDR name is shared.</strong> Canonn's archive is keyed on it and there is no anonymous
        form.
      </p>

      <label className="options-toggle">
        <input
          type="checkbox"
          checked={state.enabled}
          disabled={busy}
          onChange={(ev) => {
            const enabled = ev.target.checked;
            setBusy(true);
            setMsg(null);
            void postSetting("/api/settings/canonn-upload", { enabled })
              .then((r) => {
                if (!r.ok) setMsg(r.error ?? "Could not change the setting.");
              })
              .finally(() => setBusy(false));
          }}
        />
        <span>Send my discoveries to Canonn</span>
      </label>

      {state.enabled && state.sent + state.failed > 0 ? (
        <p className="dim options-canonn-tally">
          This session: {state.sent.toLocaleString("en-US")} sent
          {state.failed > 0 ? `, ${state.failed.toLocaleString("en-US")} not accepted` : ""}.
        </p>
      ) : null}

      {msg ? <p className="warn tiny">{msg}</p> : null}
    </FoldPanel>
  );
}

/**
 * Sending live events to EDDN, the relay every other community tool listens to (owner, 2026-09-24).
 *
 * Off by default, and like Canonn the switch is the whole consent — so what leaves the machine is
 * said in the panel, not only behind the `?`. Unlike Canonn, EDDN scrambles the name before anyone
 * downstream sees it, and the panel says that too.
 */
export function EddnUploadPanel({ state }: { state: AppSnapshot["eddnUpload"] }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  return (
    <FoldPanel
      foldKey="options-eddn"
      defaultOpen={false}
      className="options-meta-block"
      title="Send to EDDN"
      summary={state.enabled ? "on" : "off"}
      help={
        <>
          <p>
            EDDN is the Elite Dangerous Data Network: EDSM, Spansh, Inara and the other community tools build
            their galaxy maps from what players' apps send there. This app reports as
            &ldquo;EDEXO-Compare&rdquo;.
          </p>
          <p>
            <strong>What is sent</strong> — jumps, body scans, surface and FSS signals, organic scans (log and
            sample), codex entries, your plotted route, the stations you dock at, and the market of a station when you open
            it (prices, stock, demand). Fuel, fines, reputation
            and anything else about you are removed first, as EDDN requires.
          </p>
          <p>
            <strong>Only live events.</strong> Turning this on never uploads your existing journals; it starts
            from the next thing you do in game.
          </p>
          <p>
            <a href="https://github.com/EDCD/EDDN" target="_blank" rel="noreferrer noopener">
              github.com/EDCD/EDDN
            </a>
          </p>
        </>
      }
    >
      <p className="dim options-canonn-privacy">
        <strong>Your CMDR name is sent to EDDN</strong>, which scrambles it before passing the data on — the
        tools that receive it never see it.
      </p>

      <label className="options-toggle">
        <input
          type="checkbox"
          checked={state.enabled}
          disabled={busy}
          onChange={(ev) => {
            const enabled = ev.target.checked;
            setBusy(true);
            setMsg(null);
            void postSetting("/api/settings/eddn-upload", { enabled })
              .then((r) => {
                if (!r.ok) setMsg(r.error ?? "Could not change the setting.");
              })
              .finally(() => setBusy(false));
          }}
        />
        <span>Send my live events to EDDN</span>
      </label>

      {state.enabled && state.sent + state.failed > 0 ? (
        <p className="dim options-canonn-tally">
          This session: {state.sent.toLocaleString("en-US")} sent
          {state.failed > 0 ? `, ${state.failed.toLocaleString("en-US")} not accepted` : ""}.
        </p>
      ) : null}

      {msg ? <p className="warn tiny">{msg}</p> : null}
    </FoldPanel>
  );
}

/**
 * Sending the same live events to EDEXO-API, EDEXO's own galaxy service (owner 2026-12-06). Unlike EDDN, no
 * commander name goes with them: the service only learns about the galaxy.
 */
export function EdexoApiUploadPanel({ state }: { state: AppSnapshot["edexoApiUpload"] }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  // Owner 2026-12-10: shown as "coming soon", greyed out, until the service is online. Once live (2026-12-12), the
  // same grey state means it is not answering right now.
  const soon = state.comingSoon;
  const down = soon && !!state.live;

  return (
    <FoldPanel
      foldKey="options-edexo-api"
      defaultOpen={false}
      className="options-meta-block"
      title="Send to EDEXO-API"
      summary={down ? "not answering" : soon ? "coming soon" : state.enabled ? "on" : "off"}
      help={
        <>
          {down ? (
            <p>
              <strong>Not answering right now.</strong> EDEXO asks EDEXO-API again every 2 minutes until it is back.
              With the switch on, what you would send waits and goes when it answers again; EDDN, EDSM and the others
              get theirs as usual.
            </p>
          ) : soon ? (
            <p>
              <strong>Coming soon.</strong> EDEXO-API is not online yet; a later EDEXO update opens this switch.
              Until then EDEXO looks systems up on Spansh and EDSM, as before.
            </p>
          ) : null}
          <p>
            EDEXO-API is EDEXO&rsquo;s own galaxy service: {soon ? "once it is online, " : ""}the systems and bodies
            EDEXO looks up {soon ? "will come" : "come"} from it, and what players send keeps it current, so every
            commander&rsquo;s predictions get better.
          </p>
          <p>
            <strong>What is sent</strong> — jumps, body scans, surface and FSS signals, discovery scans, organic scans and
            codex entries, your plotted route, and the market of a station when you open it: the same messages EDDN
            gets, without the ones EDEXO-API does not use.
          </p>
          <p>
            <strong>Only live events.</strong> Turning this on never uploads your existing journals; it starts from the
            next thing you do in game.
          </p>
        </>
      }
    >
      <p className="dim options-canonn-privacy">
        <strong>Your CMDR name is not sent.</strong> Only what the game says about the galaxy, under a random install
        code.
      </p>

      <label
        className={`options-toggle${soon ? " options-toggle--soon" : ""}`}
        title={down ? "EDEXO-API is not answering right now" : soon ? "Coming soon: EDEXO-API is not online yet" : undefined}
        data-testid="edexo-api-toggle"
      >
        <input
          type="checkbox"
          checked={state.enabled}
          disabled={busy || soon}
          onChange={(ev) => {
            const enabled = ev.target.checked;
            setBusy(true);
            setMsg(null);
            void postSetting("/api/settings/edexo-api-upload", { enabled })
              .then((r) => {
                if (!r.ok) setMsg(r.error ?? "Could not change the setting.");
              })
              .finally(() => setBusy(false));
          }}
        />
        <span>Send my live events to EDEXO-API</span>
        {soon ? <span className="options-soon-tag">{down ? "Not answering" : "Coming soon"}</span> : null}
      </label>

      {state.enabled && state.sent + state.failed + state.pending > 0 ? (
        <p className="dim options-canonn-tally">
          This session: {state.sent.toLocaleString("en-US")} sent
          {state.failed > 0 ? `, ${state.failed.toLocaleString("en-US")} not accepted` : ""}
          {state.pending > 0 ? `, ${state.pending.toLocaleString("en-US")} waiting to be sent` : ""}.
        </p>
      ) : null}

      {msg ? <p className="warn tiny">{msg}</p> : null}
    </FoldPanel>
  );
}
