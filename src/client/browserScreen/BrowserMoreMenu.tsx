/**
 * The EDEXO browser's ⋯ menu (BrowserScreen.tsx): forget this site, clear everything, update the blocklists,
 * the search engine, and the Privacy & Security view. Moved out of BrowserScreen unchanged (1.4.4 §4).
 */
import { BrowserPrivacyPanel } from "../BrowserPrivacyPanel";
import type { BrowserBridge, BrowserState, BrowserTab } from "./browserTypes";

export function BrowserMoreMenu({
  st,
  api,
  setSt,
  tab,
  menuView,
  setMenuView,
  setMenuOpen,
  customSearch,
  setCustomSearch,
}: {
  st: BrowserState;
  api: BrowserBridge;
  setSt: (st: BrowserState) => void;
  tab: BrowserTab | null;
  menuView: "main" | "privacy";
  setMenuView: (view: "main" | "privacy") => void;
  setMenuOpen: (open: boolean) => void;
  customSearch: string | null;
  setCustomSearch: (text: string) => void;
}) {
  const b = st.blocker;
  return (
    <div
      className="ebr-menu"
      role="menu"
      onMouseLeave={() => {
        if (menuView === "main") setMenuOpen(false);
      }}
    >
      {menuView === "privacy" ? (
        <BrowserPrivacyPanel st={st} api={api} setSt={setSt} onBack={() => setMenuView("main")} />
      ) : (
        <>
          {tab?.domain && !tab.startPage ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                void api.forgetSite(tab.id);
              }}
            >
              Forget {tab.domain} (its cookies, storage and settings)
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              void api.clearAll();
            }}
          >
            Clear everything now (every site, remembered ones too)
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={b.busy != null}
            onClick={() => {
              setMenuOpen(false);
              void api.downloadLists().then(setSt);
            }}
          >
            Update the blocklists{b.fetchedAt ? ` (from ${b.fetchedAt.slice(0, 10)})` : ""}
          </button>
          <div className="ebr-menu__sub">Search with</div>
          {st.engines.map((e) => (
            <button
              key={e.key}
              type="button"
              role="menuitemradio"
              aria-checked={st.engine === e.key}
              onClick={() => void api.setEngine(e.key).then((r) => setSt(r.state))}
            >
              {st.engine === e.key ? "● " : "○ "}
              {e.label}
            </button>
          ))}
          <form
            className="ebr-menu__custom"
            onSubmit={(e) => {
              e.preventDefault();
              void api.setEngine("custom", customSearch ?? st.customSearch ?? "").then((r) => setSt(r.state));
            }}
          >
            <input
              value={customSearch ?? st.customSearch ?? ""}
              onChange={(e) => setCustomSearch(e.target.value)}
              placeholder="Custom: https://…?q=%s"
              aria-label="Custom search address, %s for the words"
            />
            <button type="submit">{st.engine === "custom" ? "● Use" : "Use"}</button>
          </form>
          <button type="button" role="menuitem" onClick={() => setMenuView("privacy")}>
            Privacy &amp; Security ›
          </button>
        </>
      )}
    </div>
  );
}
