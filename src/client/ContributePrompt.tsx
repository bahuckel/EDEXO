/**
 * The "share your discoveries?" question (owner 2026-12-06: "If users do not have reporting to EDDN or EDEXO-API
 * enabled in settings, prompt them once, explaining this will benefit both EDEXO and other apps (friendly tone, costs
 * nothing)"; 2026-12-10: "prompt once an update if they have both EDDN and EDEXO disabled, in a nice tone, explaining
 * that while its optional, the benefits to the ED society and sharing the information makes tools like this possible").
 *
 * Shown in the desktop app only (the answer route is local-only), once the journals are read, when the server says
 * it is due (neither sending is on and this version has not asked). Any answer, "Not now" included, closes it until
 * the next update; the switches stay in Options → Online data.
 */
import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import type { AppSnapshot } from "@shared/types";
import { useModal } from "./ui/useModal";
import { postSetting } from "./options/postSetting";

const isDesktopApp = (): boolean => !!(window as unknown as { edexoElectron?: unknown }).edexoElectron;

export function ContributePrompt({ snap }: { snap: AppSnapshot }) {
  const [closed, setClosed] = useState(false);
  if (closed || !snap.contributePromptDue || !isDesktopApp()) return null;
  return (
    <ContributeDialog
      onDone={() => setClosed(true)}
      edexoApiSoon={snap.edexoApiUpload.comingSoon}
      edexoApiLive={!!snap.edexoApiUpload.live}
    />
  );
}

/**
 * `edexoApiSoon`: EDEXO-API can't be used now (owner 2026-12-10): its box is greyed out, unticked. `edexoApiLive`: it is
 * released, so that means "not answering right now" (switch it on later in Options), not "coming soon".
 */
export function ContributeDialog({
  onDone,
  edexoApiSoon = false,
  edexoApiLive = false,
}: {
  onDone: () => void;
  edexoApiSoon?: boolean;
  edexoApiLive?: boolean;
}) {
  const [eddn, setEddn] = useState(true);
  const [edexoApi, setEdexoApi] = useState(!edexoApiSoon);
  const [busy, setBusy] = useState(false);
  const answer = useCallback(
    (share: boolean) => {
      setBusy(true);
      void postSetting("/api/settings/contribute-prompt", {
        eddn: share && eddn,
        edexoApi: share && edexoApi && !edexoApiSoon,
      }).finally(
        () => {
          setBusy(false);
          onDone();
        },
      );
    },
    [eddn, edexoApi, edexoApiSoon, onDone],
  );
  const notNow = useCallback(() => answer(false), [answer]);
  const ref = useModal<HTMLDivElement>(true, notNow, { autoFocus: false });
  return createPortal(
    <div className="modal-backdrop confirm-backdrop" role="presentation">
      <div
        ref={ref}
        className="modal confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="contribute-title"
        aria-describedby="contribute-body"
        tabIndex={-1}
        data-testid="contribute-prompt"
      >
        <h3 id="contribute-title" className="confirm-title">
          Share what you discover?
        </h3>
        <div id="contribute-body" className="confirm-body">
          <p>
            EDEXO, EDSM, Spansh, Inara and the rest exist because commanders share what they find. Every system you jump
            to and every body you scan can help someone plan their next trip, and it costs you nothing: no account, no
            slowdown, nothing to pay.
          </p>
          <p>
            <strong>EDDN</strong> is the network EDSM, Spansh, Inara and most community tools are built from.{" "}
            <strong>EDEXO-API</strong> is EDEXO&rsquo;s own galaxy service
            {edexoApiSoon && edexoApiLive ? (
              <>; it is not answering right now, so its box waits: you can switch it on later in Options.</>
            ) : edexoApiSoon ? (
              <>, coming soon: it is not online yet, and a later EDEXO update lets you switch it on in Options.</>
            ) : (
              <>: the more it hears, the better everyone&rsquo;s predictions get, yours included.</>
            )}
          </p>
          <p className="dim">
            It is optional, and EDEXO works the same either way. Only live events from now on are sent, never your old
            journals. EDEXO-API never gets your CMDR name; EDDN scrambles it before passing anything on. You can change
            this any time in Options → Online data; while both stay off, EDEXO asks again after each update.
          </p>
        </div>
        <label className="tw:flex tw:items-center tw:gap-[8px] tw:text-sm tw:m-[4px_0_4px]">
          <input type="checkbox" checked={eddn} onChange={(e) => setEddn(e.target.checked)} data-testid="contribute-eddn" />
          Share with EDDN (helps every Elite tool)
        </label>
        <label
          className={`tw:flex tw:items-center tw:gap-[8px] tw:text-sm tw:m-[0_0_12px]${edexoApiSoon ? " options-toggle--soon" : ""}`}
          title={
            edexoApiSoon ? (edexoApiLive ? "EDEXO-API is not answering right now" : "Coming soon: EDEXO-API is not online yet") : undefined
          }
        >
          <input
            type="checkbox"
            checked={edexoApi && !edexoApiSoon}
            disabled={edexoApiSoon}
            onChange={(e) => setEdexoApi(e.target.checked)}
            data-testid="contribute-edexo-api"
          />
          Share with EDEXO-API (helps EDEXO)
          {edexoApiSoon ? <span className="options-soon-tag">{edexoApiLive ? "Not answering" : "Coming soon"}</span> : null}
        </label>
        <div className="confirm-actions">
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--md"
            disabled={busy}
            onClick={notNow}
            data-testid="contribute-not-now"
          >
            Skip for now
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--primary ui-btn--md"
            disabled={busy || (!eddn && !edexoApi)}
            onClick={() => answer(true)}
            data-testid="contribute-share"
            /*
              Owner 2026-12-11 (review B5, his call): both boxes ticked, "Next" highlighted and focused, "Skip for now" the
              darker one: "I know its the oldest trick in the book but this is important for the community of Elite Tool
              makers and the people who use them".
            */
            autoFocus
          >
            Next
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
