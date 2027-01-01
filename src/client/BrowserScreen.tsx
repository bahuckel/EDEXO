/**
 * The EDEXO browser's tab (plan 9, owner 2026-10-13): "as light and barebones as possible, no data collection,
 * all of the adblocking functions (with option to stop for a specific page), all tracker blockers", incognito by
 * default unless a site is remembered, DuckDuckGo by default, downloads asked each time.
 *
 * This is the toolbar and the start page only. The pages themselves are native views the main process owns
 * (electron/browserTabs.cjs) and lays over the box below the toolbar: this side says where that box is, or that
 * nothing should show (another tab in front, a menu or dialog over it, the start page, an error). Page titles
 * and addresses are shown as text, never as markup, so nothing from a page reaches the app's own page.
 *
 * 1.4.4 §4: the types, the blocklists' gate, the tab strip, the toolbar with its ⋯ menu, and the start and error
 * pages are files of their own under browserScreen/; this component keeps its state, refs and effects in the order
 * they always ran, and lays the parts out.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { onBrowserUrlRequest, takePendingBrowserUrl } from "./tabs/browserOpen";
import "./styles/browser.css";
import type { BrowserBridge, BrowserState } from "./browserScreen/browserTypes";
import { BrowserGate } from "./browserScreen/BrowserGate";
import { BrowserTabStrip } from "./browserScreen/BrowserTabStrip";
import { BrowserToolbar } from "./browserScreen/BrowserToolbar";
import { BrowserErrorPage, BrowserStartPage } from "./browserScreen/BrowserPages";
export type { BrowserState, WithState, BrowserBridge } from "./browserScreen/browserTypes";

const bridge = (): BrowserBridge | null =>
  (window as unknown as { edexoElectron?: { browser?: BrowserBridge } }).edexoElectron?.browser ?? null;

/** Anything drawn over the page box (menus, dialogs, pop-overs): the native page would cover it, so it hides. */
const OVERLAYS =
  '[role="dialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], .tab-strip__menu, .ebr-menu';

export function BrowserScreen() {
  const api = bridge();
  const [st, setSt] = useState<BrowserState | null>(null);
  const [address, setAddress] = useState("");
  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // The ⋯ menu shows its main list or the Privacy & Security view (owner, 2026-10-17).
  const [menuView, setMenuView] = useState<"main" | "privacy">("main");
  const [linkName, setLinkName] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  // null until typed in: the box shows the saved address, and Use sends what the box shows.
  const [customSearch, setCustomSearch] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [keyMenu, setKeyMenu] = useState(false);
  const [pwNote, setPwNote] = useState<string | null>(null);
  // The other app's window took the browser (Compare and Colonize can both have a Browser tab).
  const [elsewhere, setElsewhere] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  /*
    While a menu covers the page: a still of it in its place (owner, 2026-10-17: the page vanished behind every menu).
    `still` is shown; the ref holds it for place(), "" while one is being taken, "none" when there is no picture.
  */
  const [still, setStill] = useState<string | null>(null);
  const stillRef = useRef<string | null>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const sentRef = useRef<string>("");

  const tab = st?.tabs.find((t) => t.id === st.active) ?? null;
  const pageShown = !!tab && !tab.startPage && !tab.error;

  /*
    An address another screen asked for (EDEXO's links to Inara, tabs/browserOpen.ts): opened once the browser is
    ready, so a first run still waiting for its blocklists opens it when they are in. A refusal is said, not left as
    an empty page.
  */
  const ready = !!st?.blocker.ready;
  const readyRef = useRef(false);
  readyRef.current = ready;
  const openPending = useCallback(() => {
    if (!api || !readyRef.current) return;
    const url = takePendingBrowserUrl();
    if (!url) return;
    void (api.openInara ? api.openInara(url) : api.open(url))
      .then((r) => {
        if (r?.error) setPwNote(r.error);
      })
      .catch(() => {});
  }, [api]);
  useEffect(() => {
    if (ready) openPending();
  }, [ready, openPending]);
  useEffect(() => onBrowserUrlRequest(openPending), [openPending]);


  useEffect(() => {
    if (!api) return;
    const off = api.on((m) => {
      if (m.type === "state") setSt(m.state);
      else if (m.event === "focusAddress") addressRef.current?.focus();
      else if (m.event === "elsewhere") setElsewhere(true);
      // The window that had the pages let them go: this one, still showing its Browser tab, takes them back.
      else if (m.event === "free") bringHereRef.current();
      else if (m.event === "inaraRead" && m.data) {
        // An Inara pop-up's "EDEXO — Read": the sellers saved, and the answer in the pop-up and on the note bar.
        // The reader is Colonize code, loaded on the first Read only (audit 2026-10-22), not with the Browser tab.
        const { id, read } = m.data;
        void import("./colonize/inaraBrowser")
          .then((ib) => ib.importInaraRead(read))
          .catch((e: unknown) => ({ ok: false, text: e instanceof Error ? e.message : String(e) }))
          .then((r) => {
            setPwNote(r.text);
            void api.inaraResult?.(id, r.ok, r.text);
          });
      }
    });
    sentRef.current = "";
    void api
      .start()
      .then(setSt)
      .catch((e: unknown) => setFailure(String(e)));
    return () => {
      off();
      void api.stop();
    };
  }, [api]);

  // The address bar follows the page unless he is typing in it.
  const shownUrl = tab && !tab.startPage ? tab.url : "";
  useEffect(() => {
    if (!editing) setAddress(shownUrl);
  }, [shownUrl, tab?.id, editing]);

  /*
    Where the page goes: the box under the toolbar, in this window's CSS pixels (the main process scales them by
    the window's zoom). Hidden while the box is not on screen (another tab in front), on the start page and error
    page, and while anything is drawn over it.
  */
  const place = useCallback(() => {
    if (!api) return;
    const el = boxRef.current;
    const r = el?.getBoundingClientRect();
    const visible = !!r && r.width > 0 && r.height > 0 && !document.hidden;
    // Only what is on screen and over the box: the app bar's menu is a role="menu" that is always there.
    const covered =
      visible &&
      [...document.querySelectorAll(OVERLAYS)].some((o) => {
        const q = o.getBoundingClientRect();
        return (
          q.width > 0 &&
          q.height > 0 &&
          q.right > r.left &&
          q.left < r.right &&
          q.bottom > r.top &&
          q.top < r.bottom
        );
      });
    const box =
      pageShown && visible
        ? {
            x: Math.round(r.left),
            y: Math.round(r.top),
            width: Math.round(r.width),
            height: Math.round(r.height),
          }
        : null;
    if (box && covered && stillRef.current == null) {
      // A menu just opened over the page: the page stays until its picture is ready, then the picture takes its place.
      stillRef.current = "";
      void api
        .snapshot()
        .catch(() => ({ dataUrl: null }))
        .then((s) => {
          if (stillRef.current !== "") return;
          stillRef.current = s.dataUrl ?? "none";
          setStill(s.dataUrl);
          place();
        });
      return;
    }
    if (box && covered && stillRef.current === "") return;
    const rect = box && !covered ? box : null;
    // The app's page changes many times a second in flight: only a different box goes to the main process.
    const key = JSON.stringify(rect);
    if (key !== sentRef.current) {
      sentRef.current = key;
      void api.bounds(rect);
    }
    // The menu closed (or the page went): the live page is back, the picture goes.
    if (!covered && stillRef.current != null) {
      stillRef.current = null;
      setStill(null);
    }
  }, [api, pageShown]);

  /** "Bring it here", and the same when the other window lets the pages go (a "free" event) while this one waits. */
  const elsewhereRef = useRef(elsewhere);
  elsewhereRef.current = elsewhere;
  const bringHereRef = useRef(() => {});
  bringHereRef.current = () => {
    if (!api || !elsewhereRef.current) return;
    void api.start().then((s) => {
      setSt(s);
      setElsewhere(false);
      sentRef.current = "";
      place();
    });
  };
  useLayoutEffect(() => {
    place();
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(place);
    ro.observe(el);
    let raf = 0;
    const mo = new MutationObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(place);
    });
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden"],
    });
    window.addEventListener("resize", place);
    document.addEventListener("visibilitychange", place);
    return () => {
      ro.disconnect();
      mo.disconnect();
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
      document.removeEventListener("visibilitychange", place);
    };
    // Once more when the toolbar replaces the blocklists' gate: the box exists from then on.
  }, [place, menuOpen, keyMenu, st?.blocker.ready]);

  // Ctrl+T / Ctrl+W / Ctrl+L on the toolbar: this browser's tabs, not the app's (TabHost closes app tabs on Ctrl+W).
  useEffect(() => {
    if (!api || !st) return;
    const onKey = (ev: KeyboardEvent) => {
      if (!(ev.ctrlKey || ev.metaKey) || !boxRef.current?.offsetParent) return;
      const k = ev.key.toLowerCase();
      if (k === "w" && st.active != null) void api.close(st.active);
      else if (k === "t") void api.open();
      else if (k === "l") addressRef.current?.focus();
      else return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [api, st]);

  // Escape closes the ⋯ menu and the key button's list, like any menu (owner, 2026-10-18).
  useEffect(() => {
    if (!menuOpen && !keyMenu) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      setMenuOpen(false);
      setKeyMenu(false);
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [menuOpen, keyMenu]);

  if (!api)
    return (
      <div className="ebr ebr--gate">
        <p>The EDEXO browser is in the desktop app only: here you have a browser already.</p>
      </div>
    );
  if (failure) return <div className="ebr ebr--gate">{failure}</div>;
  if (!st) return <div className="ebr ebr--gate">Starting the browser…</div>;

  const b = st.blocker;
  if (!b.ready) return <BrowserGate b={b} api={api} setSt={setSt} />;

  const go = (ev: FormEvent) => {
    ev.preventDefault();
    const text = address.trim();
    if (!text || st.active == null) return;
    setEditing(false);
    addressRef.current?.blur();
    void api.go(st.active, text);
  };
  const searchFromStart = (ev: FormEvent) => {
    ev.preventDefault();
    const text = searchRef.current?.value.trim() ?? "";
    if (text && st.active != null) void api.go(st.active, text);
  };
  const lastDownload = st.downloads[0];
  const stopped = st.downloads.find((d) => d.state === "interrupted");
  const fill = (username?: string) => {
    setKeyMenu(false);
    if (!tab) return;
    void api.passwordFill(tab.id, username).then((r) => setPwNote(r.error ?? null));
  };
  const answer = (a: "save" | "never" | "later") => {
    if (!tab) return;
    void api.passwordAnswer(tab.id, a).then((r) => {
      setSt(r.state);
      setPwNote(r.error ?? null);
    });
  };

  return (
    <div className="ebr">
      <BrowserTabStrip st={st} api={api} />
      {/* Only the address is a form (1.2.19): a toolbar-wide form made Enter anywhere in its menus navigate. */}
      <div className="ebr-bar">
        <BrowserToolbar
          st={st}
          api={api}
          setSt={setSt}
          tab={tab}
          address={address}
          setAddress={setAddress}
          setEditing={setEditing}
          addressRef={addressRef}
          go={go}
          keyMenu={keyMenu}
          setKeyMenu={setKeyMenu}
          fill={fill}
          answer={answer}
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
          menuView={menuView}
          setMenuView={setMenuView}
          customSearch={customSearch}
          setCustomSearch={setCustomSearch}
        />
      </div>
      {pwNote ? (
        <div className="ebr-note" role="status">
          <span>{pwNote}</span>
          <button type="button" onClick={() => setPwNote(null)}>
            OK
          </button>
        </div>
      ) : null}
      {stopped ? (
        <div className="ebr-note" role="status">
          <span>
            Downloading {stopped.name} stopped{stopped.total ? ` at ${Math.round((stopped.received / stopped.total) * 100)} %` : ""}.
            {stopped.canResume ? "" : " It cannot go on: start it again from its page."}
          </span>
          {stopped.canResume ? (
            <button type="button" onClick={() => void api.downloadResume(stopped.id)}>
              Go on
            </button>
          ) : null}
          <button type="button" onClick={() => void api.downloadCancel(stopped.id)}>
            {stopped.canResume ? "Cancel" : "OK"}
          </button>
        </div>
      ) : null}
      <div className="ebr-box" ref={boxRef}>
        {elsewhere ? (
          <div className="ebr-page ebr-page--elsewhere">
            <h2>The browser is open in the other EDEXO window</h2>
            <p className="dim">One browser serves Compare and Colonize; its pages show in one window at a time.</p>
            <button
              type="button"
              className="btn-confirm-go ui-btn ui-btn--primary ui-btn--md"
              onClick={() => bringHereRef.current()}
            >
              Bring it here
            </button>
          </div>
        ) : null}
        {still ? <img className="ebr-still" src={still} alt="" aria-hidden="true" /> : null}
        {tab?.error ? (
          <BrowserErrorPage tab={tab} error={tab.error} api={api} />
        ) : tab?.startPage ? (
          <BrowserStartPage
            st={st}
            api={api}
            setSt={setSt}
            tab={tab}
            searchRef={searchRef}
            searchFromStart={searchFromStart}
            linkName={linkName}
            setLinkName={setLinkName}
            linkUrl={linkUrl}
            setLinkUrl={setLinkUrl}
          />
        ) : null}
      </div>
      {lastDownload && lastDownload.state === "progressing" ? (
        <div className="ebr-download">
          Downloading {lastDownload.name}
          {lastDownload.total ? ` · ${Math.round((lastDownload.received / lastDownload.total) * 100)} %` : ""}
        </div>
      ) : null}
    </div>
  );
}
