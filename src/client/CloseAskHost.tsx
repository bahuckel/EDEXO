/**
 * The app window's X: "Close the EDEXO Launcher as well?" as an EDEXO dialog (owner 2026-12-05: "The pop-up window is
 * Windows / OS default, not specific to EDEXO and themed like it, this needs to be reworked to look like an EDEXO
 * window"). The main process asks (electron/closeAsk.cjs createPageAsk): this says it is shown at once, then sends the
 * answer. Enter is Close both (it has the focus), Escape and the backdrop Cancel. Outside the desktop app it draws
 * nothing.
 */
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useModal } from "./ui/useModal";

type Ask = {
  id: number;
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  checkboxLabel: string;
};

type CloseAskBridge = {
  onCloseAsk?: (cb: (v: unknown) => void) => () => void;
  closeAskShown?: (r: { id: number }) => void;
  answerCloseAsk?: (r: { id: number; response: number; checkboxChecked: boolean }) => void;
};

const bridge = (): CloseAskBridge | null => (window as unknown as { edexoElectron?: CloseAskBridge }).edexoElectron ?? null;

/** A question from the main process, checked; null for anything else. */
export function askOf(v: unknown): Ask | null {
  const a = v as Partial<Ask> | null;
  if (!a || typeof a.id !== "number" || typeof a.message !== "string" || !Array.isArray(a.buttons) || a.buttons.length < 3) return null;
  return {
    id: a.id,
    title: typeof a.title === "string" ? a.title : "Close EDEXO",
    message: a.message,
    detail: typeof a.detail === "string" ? a.detail : "",
    buttons: a.buttons.map(String),
    defaultId: typeof a.defaultId === "number" ? a.defaultId : 0,
    cancelId: typeof a.cancelId === "number" ? a.cancelId : 2,
    checkboxLabel: typeof a.checkboxLabel === "string" ? a.checkboxLabel : "Don't ask again",
  };
}

export function CloseAskHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => {
    const b = bridge();
    return b?.onCloseAsk?.((v) => {
      const a = askOf(v);
      if (!a) return;
      b.closeAskShown?.({ id: a.id });
      setAsk(a);
    });
  }, []);
  const answer = useCallback(
    (response: number, checkboxChecked: boolean) => {
      if (!ask) return;
      bridge()?.answerCloseAsk?.({ id: ask.id, response, checkboxChecked });
      setAsk(null);
    },
    [ask],
  );
  return ask ? <CloseAskDialog ask={ask} onAnswer={answer} /> : null;
}

export function CloseAskDialog({ ask, onAnswer }: { ask: Ask; onAnswer: (response: number, checkboxChecked: boolean) => void }) {
  const [keep, setKeep] = useState(false);
  const cancel = useCallback(() => onAnswer(ask.cancelId, false), [ask.cancelId, onAnswer]);
  // Close both takes the focus (its autoFocus), not the first control the modal would pick (the checkbox).
  const ref = useModal<HTMLDivElement>(true, cancel, { autoFocus: false });
  const [both, app, no] = ask.buttons;
  return createPortal(
    <div className="modal-backdrop confirm-backdrop" onClick={cancel} role="presentation">
      <div
        ref={ref}
        className="modal confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="close-ask-title"
        aria-describedby="close-ask-body"
        tabIndex={-1}
        onClick={(ev) => ev.stopPropagation()}
        data-testid="close-ask"
      >
        <h3 id="close-ask-title" className="confirm-title">
          {ask.message}
        </h3>
        <p id="close-ask-body" className="confirm-body">
          {ask.detail}
        </p>
        <label className="tw:flex tw:items-center tw:gap-[8px] tw:text-sm tw:m-[4px_0_12px]">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} data-testid="close-ask-keep" />
          {ask.checkboxLabel}
        </label>
        <div className="confirm-actions">
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--md" onClick={cancel} data-testid="close-ask-cancel">
            {no}
          </button>
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--md" onClick={() => onAnswer(1, keep)} data-testid="close-ask-app">
            {app}
          </button>
          <button
            type="button"
            className="ui-btn ui-btn--primary ui-btn--md"
            // Enter closes both (owner 2026-12-04: "enter to close both is fine").
            autoFocus
            onClick={() => onAnswer(0, keep)}
            data-testid="close-ask-both"
          >
            {both}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
