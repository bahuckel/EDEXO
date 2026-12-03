/**
 * Whether this page runs on the PC the app runs on, or on a paired phone or tablet (owner 2026-11-13: the phone is a
 * window or a HUD), and what follows from it for what a page shows.
 */

import { noticeIsPcOnly } from "../shared/notices";

/** The app opened on the PC it runs on (not a paired phone or tablet). */
export function isThisPc(): boolean {
  const h = window.location.hostname;
  return h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h === "::1";
}

/**
 * The notices this device shows: the EDDN watch's stay on the PC (owner, 2026-12-01, docs/plan-01122026-eddn-watch.md
 * §5: "Do not show on phone"). The bell's list and its count, and the phone HUD's.
 */
export function noticesShownHere<T extends { kind: string }>(items: readonly T[], pc: boolean = isThisPc()): T[] {
  return pc ? (items as T[]) : items.filter((n) => !noticeIsPcOnly(n));
}
