/**
 * The EDEXO browser's toolbar (BrowserScreen.tsx): back, forward, reload, start page, the lock, the address, the
 * site's blocking and remember chips, the save-password question, the saved-login key, and the ⋯ menu. Moved out of BrowserScreen unchanged
 * (1.4.4 §4).
 */
import type { FormEvent, RefObject } from "react";
import { Lock, Shield, TriangleAlert } from "lucide-react";
import { IconKey } from "../ui/icons";
import { UnlockLoginsChip } from "../BrowserMasterPassword";
import { Caret } from "../ui/glyphs";
import { BrowserMoreMenu } from "./BrowserMoreMenu";
import { SavePassword } from "./SavePassword";
import type { BrowserBridge, BrowserState, BrowserTab } from "./browserTypes";

export function BrowserToolbar({
  st,
  api,
  setSt,
  tab,
  address,
  setAddress,
  setEditing,
  addressRef,
  go,
  keyMenu,
  setKeyMenu,
  fill,
  answer,
  menuOpen,
  setMenuOpen,
  menuView,
  setMenuView,
  customSearch,
  setCustomSearch,
}: {
  st: BrowserState;
  api: BrowserBridge;
  setSt: (st: BrowserState) => void;
  tab: BrowserTab | null;
  address: string;
  setAddress: (text: string) => void;
  setEditing: (editing: boolean) => void;
  addressRef: RefObject<HTMLInputElement | null>;
  go: (ev: FormEvent) => void;
  keyMenu: boolean;
  setKeyMenu: (open: boolean) => void;
  fill: (username?: string) => void;
  answer: (a: "save" | "never" | "later") => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  menuView: "main" | "privacy";
  setMenuView: (view: "main" | "privacy") => void;
  customSearch: string | null;
  setCustomSearch: (text: string) => void;
}) {
  // The row itself, `<div className="ebr-bar">`, stays in BrowserScreen.tsx: its test reads it there.
  return (
    <>
      <button
        type="button"
        aria-label="Back"
        disabled={!tab?.canBack}
        onClick={() => tab && void api.back(tab.id)}
      >
        ‹
      </button>
      <button
        type="button"
        aria-label="Forward"
        disabled={!tab?.canForward}
        onClick={() => tab && void api.forward(tab.id)}
      >
        ›
      </button>
      <button
        type="button"
        aria-label={tab?.loading ? "Stop" : "Reload"}
        disabled={!tab || tab.startPage}
        onClick={() => tab && void (tab.loading ? api.halt(tab.id) : api.reload(tab.id))}
      >
        {tab?.loading ? "×" : "⟳"}
      </button>
      <button type="button" aria-label="Start page" onClick={() => tab && void api.home(tab.id)}>
        ⌂
      </button>
      <span
        className={`ebr-lock${tab?.secure ? " is-secure" : ""}`}
        title={tab && !tab.startPage ? (tab.secure ? "HTTPS" : "Not encrypted (plain HTTP)") : ""}
        aria-hidden="true"
      >
        {tab && !tab.startPage ? (
          tab.secure ? (
            <Lock className="ebr-ico" />
          ) : (
            <TriangleAlert className="ebr-ico" />
          )
        ) : null}
      </span>
      <form className="ebr-address-form" onSubmit={go}>
        <input
          ref={addressRef}
          className="ebr-address"
          value={address}
          spellCheck={false}
          placeholder="Search or type an address"
          aria-label="Address"
          onFocus={(e) => {
            setEditing(true);
            e.currentTarget.select();
          }}
          onBlur={() => setEditing(false)}
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setEditing(false);
              e.currentTarget.blur();
            }
          }}
        />
      </form>
      {tab && tab.domain && !tab.startPage ? (
        <>
          <button
            type="button"
            className={`ebr-chip${tab.blocking ? " is-on" : " is-off"}`}
            title={
              tab.blocking
                ? `Blocking ads and trackers on ${tab.domain}: ${tab.blocked} blocked on this page. Click to stop blocking on this site.`
                : `Blocking is off on ${tab.domain}. Click to block ads and trackers here again.`
            }
            onClick={() => void api.siteBlocking(tab.id, !tab.blocking)}
          >
            <Shield className="ebr-ico" aria-hidden="true" /> {tab.blocking ? tab.blocked : "off"}
          </button>
          <button
            type="button"
            className={`ebr-chip${tab.remembered ? " is-on" : ""}`}
            title={
              tab.remembered
                ? `${tab.domain} is remembered: its cookies and logins are kept. Click to forget them when the app closes.`
                : `Private: what ${tab.domain} stores goes when the app closes. Click to remember this site (keep its logins).`
            }
            onClick={() => void api.siteRemember(tab.id, !tab.remembered)}
          >
            {tab.remembered ? "★ Remembered" : "☆ Remember"}
          </button>
        </>
      ) : null}
      {tab ? (
        <SavePassword
          tab={tab}
          answer={answer}
          manage={() => {
            setMenuView("privacy");
            setMenuOpen(true);
          }}
        />
      ) : null}
      {/* Not while the question about the login just used stands: a narrow window has no room for both. */}
      {tab && !tab.startPage && tab.logins.length && !tab.passwordPrompt ? (
        <div className="ebr-more">
          <button
            type="button"
            className="ebr-chip is-on"
            aria-label="Fill a saved password"
            aria-expanded={tab.logins.length > 1 ? keyMenu : undefined}
            title={
              tab.logins.length > 1
                ? "Fill a saved password"
                : `Fill the saved password${tab.logins[0] ? ` for ${tab.logins[0]}` : ""}`
            }
            onClick={() => (tab.logins.length > 1 ? setKeyMenu(!keyMenu) : fill(tab.logins[0]))}
          >
            {/* A word beside the key (owner, 2026-10-16: the bare icon went unnoticed). */}
            <IconKey className="ebr-key-icon" /> {tab.logins.length > 1 ? <>Logins <Caret /></> : "Fill login"}
          </button>
          {keyMenu && tab.logins.length > 1 ? (
            <div className="ebr-menu" role="menu" onMouseLeave={() => setKeyMenu(false)}>
              {tab.logins.map((u) => (
                <button key={u} type="button" role="menuitem" onClick={() => fill(u)}>
                  {u || "(no username)"}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {tab && !tab.startPage && !tab.logins.length && tab.loginsLocked > 0 && !tab.passwordPrompt ? (
        <UnlockLoginsChip
          count={tab.loginsLocked}
          unlock={(password) =>
            api.masterUnlock(password).then((r) => {
              setSt(r.state);
              return r;
            })
          }
        />
      ) : null}
      <div className="ebr-more">
        <button
          type="button"
          aria-label="More"
          aria-expanded={menuOpen}
          onClick={() => {
            setMenuView("main");
            setMenuOpen(!menuOpen);
          }}
        >
          ⋯
        </button>
        {menuOpen ? (
          <BrowserMoreMenu
            st={st}
            api={api}
            setSt={setSt}
            tab={tab}
            menuView={menuView}
            setMenuView={setMenuView}
            setMenuOpen={setMenuOpen}
            customSearch={customSearch}
            setCustomSearch={setCustomSearch}
          />
        ) : null}
      </div>
    </>
  );
}
