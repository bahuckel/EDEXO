/**
 * The EDEXO browser before its blocklists are in (BrowserScreen.tsx): what they are, where they come from, and
 * the button that fetches them. Moved out of BrowserScreen unchanged (1.4.4 §4).
 */
import type { BrowserBridge, BrowserState } from "./browserTypes";

const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`;

export function BrowserGate({
  b,
  api,
  setSt,
}: {
  b: BrowserState["blocker"];
  api: BrowserBridge;
  setSt: (st: BrowserState) => void;
}) {
  const busy = b.busy === "download" || b.busy === "load";
  return (
    <div className="ebr ebr--gate">
      <h2>EDEXO browser</h2>
      {b.haveLists ? (
        <p>{busy ? "Reading the blocklists…" : "The blocklists could not be read."}</p>
      ) : (
        <>
          <p>
            The EDEXO browser needs its blocklists ({mb(b.bytes)}) to start: it never opens a page without
            them. They come from their publishers and are refreshed weekly:
          </p>
          <ul className="ebr-lists">
            {b.lists.map((l) => (
              <li key={l.url}>
                {l.name} <span className="dim">{new URL(l.url).host}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <button
        type="button"
        className="btn-top-toggle"
        disabled={busy}
        onClick={() => void api.downloadLists().then(setSt)}
      >
        {b.busy === "download"
          ? `Downloading… ${b.progress ? `${b.progress.done} / ${b.progress.total}` : ""}`
          : b.haveLists
            ? "Download them again"
            : `Download the blocklists (${mb(b.bytes)})`}
      </button>
      {b.error ? <p className="ebr-error">{b.error}</p> : null}
      <p className="dim">
        Private by default: what a site stores is cleared when the app closes, unless you choose to remember
        that site. No history, no telemetry, nothing collected.{" "}
        <a href="/legal/privacy.html#browser" target="_blank" rel="noreferrer">
          Privacy policy
        </a>
      </p>
    </div>
  );
}
