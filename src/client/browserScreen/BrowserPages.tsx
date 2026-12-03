/**
 * The pages the EDEXO browser draws itself in the page box (BrowserScreen.tsx): the error page and the start page
 * with its search, its link cards and the card that adds one. Moved out of BrowserScreen unchanged (1.4.4 §4).
 */
import type { FormEvent, RefObject } from "react";
import type { BrowserBridge, BrowserState, BrowserTab } from "./browserTypes";

export function BrowserErrorPage({
  tab,
  error,
  api,
}: {
  tab: BrowserTab;
  error: NonNullable<BrowserTab["error"]>;
  api: BrowserBridge;
}) {
  return (
    <div className="ebr-page ebr-page--error">
      <h2>This page could not be loaded</h2>
      <p>{error.text}</p>
      <p className="dim">{error.url}</p>
      <div className="ebr-page__row">
        <button type="button" className="btn-top-toggle" onClick={() => void api.reload(tab.id)}>
          Try again
        </button>
        {error.httpFallback ? (
          <button type="button" className="btn-top-toggle" onClick={() => void api.plainHttp(tab.id)}>
            Open it over plain HTTP (not encrypted)
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function BrowserStartPage({
  st,
  api,
  setSt,
  tab,
  searchRef,
  searchFromStart,
  linkName,
  setLinkName,
  linkUrl,
  setLinkUrl,
}: {
  st: BrowserState;
  api: BrowserBridge;
  setSt: (st: BrowserState) => void;
  tab: BrowserTab | null;
  searchRef: RefObject<HTMLInputElement | null>;
  searchFromStart: (ev: FormEvent) => void;
  linkName: string;
  setLinkName: (text: string) => void;
  linkUrl: string;
  setLinkUrl: (text: string) => void;
}) {
  return (
    <div className="ebr-page ebr-page--start">
      <form className="ebr-search" onSubmit={searchFromStart}>
        <input
          ref={searchRef}
          autoFocus
          placeholder={`Search with ${st.engines.find((e) => e.key === st.engine)?.label ?? "your search engine"}, or type an address`}
          aria-label="Search"
        />
      </form>
      <div className="ebr-cards">
        {st.links.map((l) => (
          <div key={l.url} className="ebr-card">
            <button
              type="button"
              className="ebr-card__go"
              onClick={() => tab && void api.go(tab.id, l.url)}
            >
              <span className="ebr-card__name">{l.name}</span>
              <span className="ebr-card__host">{new URL(l.url).host}</span>
            </button>
            {!l.builtIn ? (
              <button
                type="button"
                className="ebr-card__x"
                aria-label={`Remove ${l.name}`}
                onClick={() => void api.removeLink(l.url).then((r) => setSt(r.state))}
              >
                ×
              </button>
            ) : null}
          </div>
        ))}
        <form
          className="ebr-card ebr-card--add"
          onSubmit={(ev) => {
            ev.preventDefault();
            void api.addLink(linkName, linkUrl).then((r) => {
              setSt(r.state);
              if (r.ok) {
                setLinkName("");
                setLinkUrl("");
              }
            });
          }}
        >
          <span className="ebr-card__name">Add new</span>
          <input
            value={linkName}
            onChange={(e) => setLinkName(e.target.value)}
            placeholder="Name"
            aria-label="Name"
          />
          <input
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="https://…"
            aria-label="Address"
          />
          <button type="submit" disabled={!linkName.trim() || !/^https?:\/\//i.test(linkUrl.trim())}>
            Add
          </button>
        </form>
      </div>
      <p className="ebr-note dim">
        Private by default: what a site stores goes when the app closes, unless you remember the site.
        Ads and trackers are blocked on every site unless you switch it off for one. No history, no
        telemetry, nothing collected. Downloads ask where to save, every time.{" "}
        <a href="/legal/privacy.html#browser" target="_blank" rel="noreferrer">
          Privacy policy
        </a>
      </p>
    </div>
  );
}
