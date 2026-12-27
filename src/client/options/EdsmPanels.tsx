/**
 * EDSM's own settings, under its row in Options › Online data: the commander name and API key, looking systems up as
 * the commander jumps, sending while they play, and the catch-up over the old journals.
 */
import { useState } from "react";
import type { AppSnapshot } from "@shared/types";
import { Select } from "../ui/Select";
import { postSetting } from "./postSetting";

type Scope = "day" | "week" | "month" | "year" | "all";
const SCOPES: { value: Scope; label: string }[] = [
  { value: "day", label: "last day" },
  { value: "week", label: "last week" },
  { value: "month", label: "last month" },
  { value: "year", label: "last year" },
  { value: "all", label: "everything" },
];

export function EdsmSettings({
  receive,
  fetching,
  upload,
}: {
  /** EDSM or EDEXO-API may be asked: it is one of them that looks a system up on a jump. */
  receive: boolean;
  fetching: AppSnapshot["edsmAutoFetch"];
  upload: AppSnapshot["edsmUpload"];
}) {
  const [commanderName, setCommanderName] = useState("");
  const [apiKey, setApiKey] = useState("");
  /** The form open over a stored key, for a new one in its place. */
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  /** A week, not everything: a four-year run should be chosen, not the default. */
  const [scope, setScope] = useState<Scope>("week");
  const progress = upload.progress;
  const running = progress?.running === true;

  const send = async (path: string, body: unknown, failed: string, method?: "DELETE") => {
    setBusy(true);
    setMsg(null);
    const r = await postSetting(path, body, method);
    if (!r.ok) setMsg({ ok: false, text: r.error ?? failed });
    setBusy(false);
    return r.ok;
  };

  return (
    <div className="opt-edsm">
      {fetching.hasKey && !changing ? (
        <p className="options-oneline">
          <span>
            <strong>{fetching.commanderName}</strong> · key ending <code>{fetching.keyHint}</code>
          </span>
          <button
            type="button"
            className="btn secondary ui-btn ui-btn--secondary ui-btn--sm"
            disabled={busy}
            onClick={() => {
              setCommanderName(fetching.commanderName ?? "");
              setChanging(true);
              setMsg(null);
            }}
          >
            Change key
          </button>
          <button
            type="button"
            className="btn secondary ui-btn ui-btn--secondary ui-btn--sm"
            disabled={busy}
            onClick={() =>
              void send("/api/settings/edsm-credentials", null, "The key could not be deleted.", "DELETE").then((ok) => {
                if (ok) setMsg({ ok: true, text: "Key deleted." });
              })
            }
          >
            Forget key
          </button>
        </p>
      ) : (
        <form
          className="options-field-rows"
          onSubmit={(ev) => {
            ev.preventDefault();
            void send("/api/settings/edsm-credentials", { commanderName, apiKey }, "Could not store the key.").then((ok) => {
              if (!ok) return;
              // Never keep the secret in component state once the server has it.
              setApiKey("");
              setChanging(false);
              setMsg({ ok: true, text: changing ? "New key stored on this PC." : "Key stored on this PC. Tick Send above to share your journal." });
            });
          }}
        >
          <label htmlFor="edsm-cmdr">Commander</label>
          <input
            id="edsm-cmdr"
            type="text"
            autoComplete="off"
            value={commanderName}
            placeholder="CMDR name on EDSM"
            onChange={(ev) => setCommanderName(ev.target.value)}
          />
          <label htmlFor="edsm-key">API key</label>
          <input
            id="edsm-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            placeholder="from edsm.net/en/settings/api"
            onChange={(ev) => setApiKey(ev.target.value)}
          />
          <span />
          <span className="opt-edsm__save">
            <button
              type="submit"
              className="btn secondary ui-btn ui-btn--secondary ui-btn--md"
              disabled={busy || !commanderName.trim() || !apiKey.trim()}
            >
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

      <label className="options-toggle" title={!receive ? "Tick Receive of EDEXO-API or EDSM first" : fetching.hasKey ? undefined : "Store your key first"}>
        <input
          type="checkbox"
          checked={fetching.enabled && receive}
          disabled={busy || !receive || !fetching.hasKey}
          onChange={(ev) => void send("/api/settings/edsm-auto-fetch", { enabled: ev.target.checked }, "Could not change the setting.")}
        />
        <span>Look systems up as I jump, ready before I arrive</span>
      </label>
      <label className="options-toggle" title={upload.enabled ? undefined : "Tick Send first"}>
        <input
          type="checkbox"
          checked={upload.live}
          disabled={busy || !upload.enabled}
          onChange={(ev) => void send("/api/settings/edsm-live-upload", { enabled: ev.target.checked }, "Could not change the setting.")}
        />
        <span>Keep sending while I play</span>
      </label>

      <div className="options-oneline">
        <span>Send old journals:</span>
        <Select
          ariaLabel="How far back to upload"
          className="options-inline-select"
          value={scope}
          disabled={busy || !upload.enabled || running}
          options={SCOPES}
          onChange={(v) => setScope(v as Scope)}
        />
        <button
          type="button"
          className="btn secondary ui-btn ui-btn--secondary ui-btn--sm"
          disabled={busy || !upload.enabled || running}
          onClick={() => void send("/api/settings/edsm-catch-up", { scope }, "Could not start.")}
        >
          {running ? "Catching up…" : "Catch up"}
        </button>
        {running ? (
          <button
            type="button"
            className="btn secondary ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() => void postSetting("/api/settings/edsm-catch-up-cancel", {})}
          >
            Stop
          </button>
        ) : null}
        {running && progress ? (
          <span className="dim tiny" role="status">
            {progress.filesDone} / {progress.filesTotal} journals · {progress.eventsSent.toLocaleString("en-US")} sent
          </span>
        ) : upload.ledger.eventsAccepted > 0 ? (
          <span className="dim tiny">
            {upload.ledger.eventsAccepted.toLocaleString("en-US")} events sent
            {upload.ledger.lastRunAt ? `, last ${new Date(upload.ledger.lastRunAt).toLocaleDateString()}` : ""}
          </span>
        ) : null}
      </div>

      {progress?.error ? (
        <p className="msg err">
          {progress.error}
          {progress.fatal ? " — check the commander name and key." : ""}
        </p>
      ) : null}
      {msg ? <p className={msg.ok ? "msg ok" : "msg err"}>{msg.text}</p> : null}
    </div>
  );
}
