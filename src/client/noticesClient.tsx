/**
 * The client side of "Notify me" (shared/notices.ts): which bodies on screen hold a record, the gold
 * medal that marks them, and the opt-in chime when a new record lands.
 */
import { useEffect, useRef } from "react";
import type { AppSnapshot } from "@shared/types";
import { recordText, type RecordMarkDTO } from "@shared/notices";
import { isThisPc } from "./thisPc";
import { playChimeSound } from "./noticeSoundPlayer";

/** Records broken by bodies of the system on screen, by body id. */
export function recordMarksByBodyId(snap: Pick<AppSnapshot, "notices">): Map<number, RecordMarkDTO[]> {
  const out = new Map<number, RecordMarkDTO[]>();
  for (const m of snap.notices?.recordMarks ?? []) {
    const list = out.get(m.bodyId);
    if (list) list.push(m);
    else out.set(m.bodyId, [m]);
  }
  return out;
}

/** One line per record, for a tooltip. */
export function recordMarksTitle(marks: readonly RecordMarkDTO[]): string {
  return marks.map((m) => `Record: ${recordText(m)}`).join("\n");
}

export const RECORD_GOLD = "#f5b83d";

/** A small gold medal: ribbon and disc. */
export function RecordMedal({ marks, className }: { marks: readonly RecordMarkDTO[]; className?: string }) {
  if (!marks.length) return null;
  return (
    <svg
      className={`record-medal${className ? ` ${className}` : ""}`}
      viewBox="0 0 12 16"
      role="img"
      aria-label={marks.length > 1 ? `${marks.length} personal records` : "Personal record"}
    >
      <title>{recordMarksTitle(marks)}</title>
      <path d="M2.5 0.8 L5.2 6.4 L6.8 6.4 L4.2 0.8 Z" fill="#c2412d" />
      <path d="M9.5 0.8 L6.8 6.4 L5.2 6.4 L7.8 0.8 Z" fill="#e05a3f" />
      <circle cx="6" cy="10.4" r="4.4" fill={RECORD_GOLD} stroke="#8a5a12" strokeWidth="0.8" />
      <circle cx="6" cy="10.4" r="2.6" fill="none" stroke="#fff3c4" strokeWidth="0.7" strokeOpacity="0.8" />
    </svg>
  );
}

/*
  The record chime (owner 2026-12-05, plan §4k: a choice of sounds, client/noticeSoundPlayer.ts). Different from the
  HUD's sample cues (a single 880 Hz beep, and 660 → 990) so the ear can tell them apart. Only on this PC's own window —
  a phone on the LAN following along should not ring too.
*/
export { isThisPc } from "./thisPc";

/** Rings once per record notice that appears while the app is open, when the chime is on. */
export function useRecordChime(snap: Pick<AppSnapshot, "notices" | "journalBoot">): void {
  const known = useRef<Set<string> | null>(null);
  const items = snap.notices?.items;
  const on = snap.notices?.chime === true;
  const sound = snap.notices?.chimeSound;
  useEffect(() => {
    if (!items || snap.journalBoot) return;
    const ids = items.filter((n) => n.kind === "record").map((n) => n.id);
    // The first list seen is what was already there, not news.
    if (known.current == null) {
      known.current = new Set(ids);
      return;
    }
    const fresh = ids.filter((id) => !known.current!.has(id));
    for (const id of fresh) known.current.add(id);
    if (fresh.length && on && isThisPc()) playChimeSound(sound);
  }, [items, on, sound, snap.journalBoot]);
}
