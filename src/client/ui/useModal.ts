import { useEffect, useRef } from "react";
import { withTransition } from "../motion";
import { useInTab, useTabInFront } from "../tabs/TabHost";

/**
 * Modal behaviour every dialog in the app should have had: Escape to close, focus moved into the
 * dialog, Tab kept inside it, focus restored to whatever opened it, and the page behind it locked
 * from scrolling.
 *
 * Before this hook there were 14 `role="dialog"` surfaces, exactly one `.focus()` call in the whole
 * client, no focus trap, no focus restore and no scroll lock — every dialog was keyboard-hostile —
 * plus 11 hand-rolled Escape listeners that each did a little of the job.
 *
 * Usage:
 *   const dialogRef = useModal(true, onClose);
 *   <div className="modal-backdrop"><div ref={dialogRef} role="dialog" aria-modal="true">…</div></div>
 */

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/**
 * Stack of open dialogs. Every instance listens on `document` in the capture phase, and listeners
 * on the same node cannot stop each other — so without this, one Escape closed a dialog *and* the
 * dialog behind it. Only the top of the stack reacts to keys, and a dialog left open in a tab that is
 * behind another (its pane is hidden) does not count until that tab is back.
 */
const modalStack: { onScreen: () => boolean }[] = [];

/** Nested dialogs each lock the page; only the outermost restores the original overflow. */
let scrollLockDepth = 0;
let scrollLockPrevious = "";

function lockPageScroll(): void {
  if (scrollLockDepth === 0) {
    scrollLockPrevious = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  scrollLockDepth += 1;
}

function unlockPageScroll(): void {
  scrollLockDepth = Math.max(0, scrollLockDepth - 1);
  if (scrollLockDepth === 0) document.body.style.overflow = scrollLockPrevious;
}

const isVisible = (el: HTMLElement) =>
  el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement;

/*
  The first and last focusable element that is visible, scanning in from each end (2026-09-30).

  It used to filter *every* focusable element by its size. Reading an element's size lays it out,
  and inside a card skipped by `content-visibility` that means laying the card out — so opening the
  Encyclopedia laid out all 118 cards and its focus trap alone took ~260 ms. Tab only needs the two
  ends, and opening only the first.
*/
function focusEnds(root: HTMLElement | null): { first: HTMLElement | null; last: HTMLElement | null } {
  if (!root) return { first: null, last: null };
  const all = root.querySelectorAll<HTMLElement>(FOCUSABLE);
  let first: HTMLElement | null = null;
  for (let i = 0; i < all.length && !first; i++) if (isVisible(all[i]!)) first = all[i]!;
  let last: HTMLElement | null = null;
  for (let i = all.length - 1; i >= 0 && !last; i--) if (isVisible(all[i]!)) last = all[i]!;
  return { first, last };
}

/**
 * The role a screen's panel takes (UI ideas 2026-11-16 §4.9): a dialog as a pop-up, a named region as a page in a tab,
 * where Escape does not close it and nothing is trapped, so a screen reader is not told it is in a dialog.
 */
export function useScreenRole(): { role: "dialog"; "aria-modal": true } | { role: "region" } {
  return useInTab() != null ? { role: "region" } : { role: "dialog", "aria-modal": true };
}

export function useModal<T extends HTMLElement = HTMLDivElement>(
  open: boolean,
  onClose: () => void,
  opts?: {
    lockScroll?: boolean;
    autoFocus?: boolean;
    /** A real dialog, modal inside a tab's screen too (ui/Dialog.tsx); a screen itself leaves it off. */
    modalInTab?: boolean;
  },
) {
  const ref = useRef<T | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const lockScroll = opts?.lockScroll !== false;
  const autoFocus = opts?.autoFocus !== false;
  // In a tab (Tab view, tabs/TabHost.tsx) the screen is a page, not a dialog: no trap, no Escape, no lock.
  // A dialog opened over a screen in a tab is still a dialog (modalInTab).
  const inTab = useInTab() != null && opts?.modalInTab !== true;

  // The page is free again while the dialog's tab is behind another one.
  const inFront = useTabInFront();
  useEffect(() => {
    if (!open || inTab || !lockScroll || !inFront) return;
    lockPageScroll();
    return unlockPageScroll;
  }, [open, inTab, lockScroll, inFront]);

  useEffect(() => {
    if (!open || inTab) return;
    const root = ref.current;
    const token = { onScreen: () => !root?.closest("[hidden]") };
    modalStack.push(token);
    const isTopmost = () => modalStack.filter((d) => d.onScreen()).at(-1) === token;
    const restoreFocusTo = document.activeElement as HTMLElement | null;
    if (autoFocus && token.onScreen()) {
      const target = focusEnds(root).first ?? root;
      target?.focus?.({ preventScroll: true });
    }

    const onKeyDown = (ev: KeyboardEvent) => {
      if (!isTopmost()) return;
      // A panel opened from inside the dialog (ui/Popover) handles its own keys: Escape closes it, not
      // the dialog, and Tab moves within it. It is drawn outside the dialog, at the end of <body>.
      if ((ev.target as Element | null)?.closest?.("[data-radix-popper-content-wrapper]")) return;
      // A search with its list of hits open: Escape closes the list first (LookAround.tsx).
      if (ev.key === "Escape" && (ev.target as Element | null)?.closest?.('[role="combobox"][aria-expanded="true"]')) return;
      if (ev.key === "Escape") {
        ev.stopPropagation();
        // A search box in it would empty itself as well, and take that for the commander's doing (LookAround.tsx).
        ev.preventDefault();
        // Fades out like every other close (motion.ts).
        withTransition(() => onCloseRef.current());
        return;
      }
      if (ev.key !== "Tab" || !root) return;
      const { first, last } = focusEnds(root);
      if (!first || !last) {
        ev.preventDefault();
        root.focus?.({ preventScroll: true });
        return;
      }
      const current = document.activeElement as HTMLElement | null;
      const outside = !current || !root.contains(current);
      // Wrap at both ends, and pull focus back in if it escaped the dialog entirely.
      if (ev.shiftKey && (current === first || outside)) {
        ev.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!ev.shiftKey && (current === last || outside)) {
        ev.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      const at = modalStack.lastIndexOf(token);
      if (at >= 0) modalStack.splice(at, 1);
      document.removeEventListener("keydown", onKeyDown, true);
      restoreFocusTo?.focus?.({ preventScroll: true });
    };
  }, [open, inTab, autoFocus]);

  return ref;
}
