/**
 * Options: sending to Canonn, to EDDN and to EDEXO-API (moved out of OptionsPanels.tsx, audit 2026-10-22; EDEXO-API
 * owner 2026-12-06).
 */
import { FoldPanel } from "../ui/Fold";
import type { AppSnapshot } from "@shared/types";
import { useState } from "react";
import { postSetting } from "./postSetting";


/** One contribution's consent switch, with this session's tally and what went wrong. */
function UploadSwitch(props: {
  route: string;
  label: string;
  state: { enabled: boolean; sent: number; failed: number; pending?: number };
  /** EDEXO-API while it is not answering: greyed out. */
  down?: boolean;
  testId?: string;
}) {
  const { state, down = false } = props;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const n = (v: number) => v.toLocaleString("en-US");
  const pending = state.pending ?? 0;
  return (
    <>
      <label
        className={`options-toggle${down ? " options-toggle--soon" : ""}`}
        title={down ? "EDEXO-API is not answering right now" : undefined}
        data-testid={props.testId}
      >
        <input
          type="checkbox"
          checked={state.enabled}
          disabled={busy || down}
          onChange={(ev) => {
            const enabled = ev.target.checked;
            setBusy(true);
            setMsg(null);
            void postSetting(props.route, { enabled })
              .then((r) => {
                if (!r.ok) setMsg(r.error ?? "Could not change the setting.");
              })
              .finally(() => setBusy(false));
          }}
        />
        <span>{props.label}</span>
        {down ? <span className="options-soon-tag">Not answering</span> : null}
      </label>

      {state.enabled && state.sent + state.failed + pending > 0 ? (
        <p className="dim options-canonn-tally">
          This session: {n(state.sent)} sent
          {state.failed > 0 ? `, ${n(state.failed)} not accepted` : ""}
          {pending > 0 ? `, ${n(pending)} waiting to be sent` : ""}.
        </p>
      ) : null}

      {msg ? <p className="warn tiny">{msg}</p> : null}
    </>
  );
}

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

      <UploadSwitch route="/api/settings/canonn-upload" label="Send my discoveries to Canonn" state={state} />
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

      <UploadSwitch route="/api/settings/eddn-upload" label="Send my live events to EDDN" state={state} />
    </FoldPanel>
  );
}

/**
 * Sending the same live events to EDEXO-API, EDEXO's own galaxy service (owner 2026-12-06). Unlike EDDN, no
 * commander name goes with them: the service only learns about the galaxy.
 */
export function EdexoApiUploadPanel({ state }: { state: AppSnapshot["edexoApiUpload"] }) {
  // Greyed out while the service is not answering.
  const down = state.down;

  return (
    <FoldPanel
      foldKey="options-edexo-api"
      defaultOpen={false}
      className="options-meta-block"
      title="Send to EDEXO-API"
      summary={down ? "not answering" : state.enabled ? "on" : "off"}
      help={
        <>
          {down ? (
            <p>
              <strong>Not answering right now.</strong> EDEXO asks EDEXO-API again every 2 minutes until it is back.
              With the switch on, what you would send waits and goes when it answers again; EDDN, EDSM and the others
              get theirs as usual.
            </p>
          ) : null}
          <p>
            EDEXO-API is EDEXO&rsquo;s own galaxy service: {down ? "once it is online, " : ""}the systems and bodies
            EDEXO looks up {down ? "will come" : "come"} from it, and what players send keeps it current, so every
            commander&rsquo;s predictions get better.
          </p>
          <p>
            <strong>What is sent</strong> — jumps, body scans, surface and FSS signals, discovery scans, organic scans and
            codex entries, your plotted route, and the market of a station when you open it: the same messages EDDN
            gets, without the ones EDEXO-API does not use.
          </p>
          <p>
            <strong>With the gas giant scanner on</strong> (launcher, Overlay → In the cockpit → Extras) — also each gas giant it has read,
            once: its scan, the seven colours the game paints it in, and whether it is green. That includes the ones read
            before you switched this on. EDDN does not get these.
          </p>
          <p>
            <strong>Otherwise only live events.</strong> Turning this on never uploads your existing journals; it starts
            from the next thing you do in game.
          </p>
        </>
      }
    >
      <p className="dim options-canonn-privacy">
        <strong>Your CMDR name is not sent.</strong> Only what the game says about the galaxy, under a random install
        code.
      </p>

      <UploadSwitch route="/api/settings/edexo-api-upload" label="Send my live events to EDEXO-API" state={state} down={down} testId="edexo-api-toggle" />
    </FoldPanel>
  );
}
