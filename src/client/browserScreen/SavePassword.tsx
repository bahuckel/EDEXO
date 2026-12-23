/**
 * "Save password?" as other browsers ask it: a key button beside the site's Remember button, and a small window that
 * drops from it. It opens by itself once the page the login leads to has settled, because the page is a still picture
 * while anything lies over it. A click on the page or Escape folds it back into the button, where the question waits.
 */
import { useEffect, useRef, useState } from "react";
import { IconKey } from "../ui/icons";
import type { BrowserTab } from "./browserTypes";

/** After a login the next page starts to load within this. */
const SETTLED_MS = 700;
/** A page that never stops loading is not waited for longer than this. */
const LOADING_MS = 5_000;

export function SavePassword({
  tab,
  answer,
  manage,
}: {
  tab: BrowserTab;
  answer: (a: "save" | "never" | "later") => void;
  /** Opens the list of saved passwords. */
  manage: () => void;
}) {
  const ask = tab.passwordPrompt;
  const question = ask ? `${tab.id} ${ask.origin} ${ask.username} ${ask.update}` : null;
  const [open, setOpen] = useState(false);
  /** Opened or folded by the commander: from then on it does not move by itself. */
  const byHand = useRef(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    byHand.current = false;
    setOpen(false);
  }, [question]);
  useEffect(() => {
    if (!question || byHand.current) return;
    if (tab.loading) setOpen(false);
    const t = setTimeout(() => setOpen(true), tab.loading ? LOADING_MS : SETTLED_MS);
    return () => clearTimeout(t);
  }, [question, tab.loading]);

  useEffect(() => {
    if (!open) return;
    const fold = () => {
      byHand.current = true;
      setOpen(false);
    };
    const onDown = (ev: PointerEvent) => {
      if (!box.current?.contains(ev.target as Node)) fold();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      fold();
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  if (!ask) return null;
  const title = ask.update ? "Update password?" : "Save password?";
  return (
    <div className="ebr-more" ref={box}>
      <button
        type="button"
        className="ebr-chip is-on ebr-chip--ask"
        aria-expanded={open}
        onClick={() => {
          byHand.current = true;
          setOpen(!open);
        }}
      >
        <IconKey className="ebr-key-icon" /> {title}
      </button>
      {open ? (
        <div className="ebr-menu ebr-save" role="dialog" aria-label={title}>
          <strong className="ebr-save__title">{title}</strong>
          <span className="dim">{new URL(ask.origin).host}</span>
          <dl className="ebr-save__login">
            <dt>Username</dt>
            <dd>{ask.username || "(none)"}</dd>
            <dt>Password</dt>
            <dd aria-label="hidden">••••••••</dd>
          </dl>
          <span className="ebr-menu__help">Kept encrypted on this PC, and filled in the next time you log in here.</span>
          <div className="ebr-save__buttons">
            <button type="button" className="btn-confirm-go ui-btn ui-btn--primary ui-btn--md" onClick={() => answer("save")}>
              {ask.update ? "Update" : "Save"}
            </button>
            <button type="button" className="btn-top-neutral ui-btn ui-btn--secondary ui-btn--md" onClick={() => answer("later")}>
              Not now
            </button>
            <button type="button" className="btn-top-neutral ui-btn ui-btn--secondary ui-btn--md" onClick={() => answer("never")}>
              Never for this site
            </button>
          </div>
          <button
            type="button"
            className="ebr-save__manage"
            onClick={() => {
              byHand.current = true;
              setOpen(false);
              manage();
            }}
          >
            Saved passwords ›
          </button>
        </div>
      ) : null}
    </div>
  );
}
