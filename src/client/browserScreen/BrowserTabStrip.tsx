/**
 * The EDEXO browser's own tab strip (BrowserScreen.tsx): one button per page, its close button, and the new tab
 * button. Moved out of BrowserScreen unchanged (1.4.4 §4).
 */
import type { BrowserBridge, BrowserState } from "./browserTypes";

export function BrowserTabStrip({ st, api }: { st: BrowserState; api: BrowserBridge }) {
  return (
    <div className="ebr-tabs" role="tablist" aria-label="Browser tabs">
      {st.tabs.map((t) => (
        <div key={t.id} className={`ebr-tab${t.id === st.active ? " is-active" : ""}`} role="presentation">
          <button
            type="button"
            role="tab"
            aria-selected={t.id === st.active}
            className="ebr-tab__title"
            title={t.url || "New tab"}
            onClick={() => void api.select(t.id)}
            onAuxClick={(ev) => {
              if (ev.button === 1) void api.close(t.id);
            }}
          >
            {t.loading ? <span className="ebr-spin" aria-hidden="true" /> : null}
            {t.startPage ? "New tab" : t.title || t.domain || t.url}
          </button>
          <button
            type="button"
            className="ebr-tab__x"
            aria-label="Close tab"
            onClick={() => void api.close(t.id)}
          >
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        className="ebr-tabs__add"
        aria-label="New tab"
        title="New tab (Ctrl+T)"
        onClick={() => void api.open()}
      >
        +
      </button>
    </div>
  );
}
