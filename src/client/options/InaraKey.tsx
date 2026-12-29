/** The commander's Inara key, under Inara's row in Options › Online data: store it, change it, forget it. */
import { useState } from "react";
import type { InaraUploadDTO } from "@shared/dto/inara";
import { postSetting } from "./postSetting";

export function InaraKey({ inara }: { inara: InaraUploadDTO }) {
  const [apiKey, setApiKey] = useState("");
  /** The form open over a stored key, for a new one in its place. */
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async (body: unknown, done: string, failed: string, method?: "DELETE") => {
    setBusy(true);
    setMsg(null);
    const r = await postSetting("/api/settings/inara-key", body, method);
    setMsg(r.ok ? { ok: true, text: done } : { ok: false, text: r.error ?? failed });
    if (r.ok) {
      // Never keep the secret in component state once the server has it.
      setApiKey("");
      setChanging(false);
    }
    setBusy(false);
  };

  return (
    <div className="opt-edsm">
      {inara.hasKey && !changing ? (
        <p className="options-oneline">
          <span>
            <strong>{inara.commanderName}</strong> · key ending <code>{inara.keyHint}</code>
          </span>
          <button
            type="button"
            className="btn secondary ui-btn ui-btn--secondary ui-btn--sm"
            disabled={busy}
            onClick={() => {
              setChanging(true);
              setMsg(null);
            }}
          >
            Change key
          </button>
          <button type="button" className="btn secondary ui-btn ui-btn--secondary ui-btn--sm" disabled={busy} onClick={() => void send(null, "Key deleted.", "The key could not be deleted.", "DELETE")}>
            Forget key
          </button>
        </p>
      ) : (
        <form
          className="options-field-rows"
          onSubmit={(ev) => {
            ev.preventDefault();
            void send({ apiKey }, changing ? "New key stored on this PC." : "Key stored on this PC. Tick Send above to start.", "Could not store the key.");
          }}
        >
          <label htmlFor="inara-key">API key</label>
          <input
            id="inara-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            placeholder="from your settings on inara.cz"
            onChange={(ev) => setApiKey(ev.target.value)}
          />
          <span />
          <span className="opt-edsm__save">
            <button type="submit" className="btn secondary ui-btn ui-btn--secondary ui-btn--md" disabled={busy || !apiKey.trim()}>
              Save key
            </button>
            {changing ? (
              <button
                type="button"
                className="btn secondary ui-btn ui-btn--secondary ui-btn--md"
                onClick={() => {
                  setApiKey("");
                  setChanging(false);
                }}
              >
                Keep the old one
              </button>
            ) : null}
          </span>
        </form>
      )}
      {msg ? <p className={msg.ok ? "msg ok" : "msg err"}>{msg.text}</p> : null}
    </div>
  );
}
