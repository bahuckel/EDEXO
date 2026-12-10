/**
 * The System card's gear (plan-1.4.6 §91, owner 2026-12-10: "a small gear icon on the top right corner, it allows the
 * user to choose what is displayed under the system name ... with a custom order for all, including adding them in a
 * second row"): every chip with a tick and ↑ / ↓, the second row's start moved the same way, and back to the card as
 * it always was. Each change is saved at once in the user settings (POST /api/settings/system-card-chips), so every
 * window and browser tab shows the same card.
 *
 * Also the three chips the HUD's dice grid has (age, bodies, birth mass): real values first, other commanders' data,
 * then the dice (server/nextJumpDice.ts, the same answer the HUD grid gets).
 */
import { useEffect, useState } from "react";
import { Settings } from "lucide-react";
import {
  DEFAULT_SYSTEM_CARD_CHIPS,
  SYSTEM_CARD_CHIP_HINT,
  SYSTEM_CARD_CHIP_LABEL,
  SYSTEM_CARD_ROW_BREAK,
  moveSystemCardSlot,
  sanitizeSystemCardChips,
  toggleSystemCardChip,
  type SystemCardChipsPrefs,
} from "@shared/systemCardChips";
import type { NextJumpDiceCell, NextJumpDiceDTO } from "@shared/nextJumpDice";
import { Popover } from "./ui/Popover";
import { postSetting } from "./options/postSetting";
import { keepIfSame, type Kept } from "./SystemMetalChip";

/**
 * The system's age, bodies and birth mass, asked only while one of those chips is on; again when `refresh` changes
 * (a star scanned, the FSS finding more bodies).
 */
export function useSystemFacts(name: string | null, address: number | null, on: boolean, refresh: string): NextJumpDiceDTO | null {
  const sys = `${name ?? ""}|${address ?? ""}`;
  const key = `${sys}|${refresh}`;
  const [got, setGot] = useState<Kept<NextJumpDiceDTO> | null>(null);
  useEffect(() => {
    if (!on || !name) return;
    let live = true;
    const q = new URLSearchParams({ name });
    if (address != null && Number.isSafeInteger(address)) q.set("address", String(address));
    void fetch(`/api/hud/next-dice?${q}`)
      .then((r) => (r.ok ? (r.json() as Promise<NextJumpDiceDTO>) : null))
      .then((j) => {
        // Kept while a newer ask runs; changed only when the answer differs (keepIfSame, owner 2026-12-10).
        if (live) setGot((g) => keepIfSame(g, sys, j && typeof j === "object" ? j : null));
      })
      .catch(() => {
        if (live) setGot((g) => (g?.sys === sys ? g : { sys, value: null, json: "null" }));
      });
    return () => {
      live = false;
    };
  }, [key, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return on && got?.sys === sys ? got.value : null;
}

/** One of the three: its label and value; the dice's own values dimmer, the hover says where it came from. */
export function SystemFactChip({ label, cell }: { label: string; cell: NextJumpDiceCell | null | undefined }) {
  if (!cell) return null;
  return (
    <span
      className={`sys-chip sys-chip--fact${cell.from === "dice" ? " sys-chip--dice" : cell.from === "others" ? " sys-chip--others" : ""}${
        cell.band ? ` sys-chip--band-${cell.band}` : ""
      }`}
      title={cell.title}
      data-from={cell.from}
    >
      {label} <b>{cell.text}</b>
    </span>
  );
}

/** Saved at once; the card shows it before the snapshot that follows the save says the same (SystemCard.tsx). */
export function saveSystemCardChips(next: SystemCardChipsPrefs): Promise<{ ok: boolean; error?: string }> {
  return postSetting("/api/settings/system-card-chips", next);
}

export function SystemCardChooser({
  prefs,
  onChange,
  onFailed,
}: {
  prefs: SystemCardChipsPrefs | undefined;
  onChange: (next: SystemCardChipsPrefs) => void;
  /** The save was refused or never arrived (review 2026-12-10: the card kept showing a choice that was not kept). */
  onFailed?: (error: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const cur = sanitizeSystemCardChips(prefs ?? DEFAULT_SYSTEM_CARD_CHIPS);
  const save = (next: SystemCardChipsPrefs) => {
    onChange(next);
    void saveSystemCardChips(next).then((r) => {
      if (!r.ok) onFailed?.(r.error || "Could not save the card's chips.");
    });
  };
  const off = new Set(cur.off);
  const last = cur.order.length - 1;
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="What the System card shows"
      className="sys-chooser cockpit-card"
      portal
      contained
      align="end"
      trigger={
        <button type="button" className="sys-card__gear" title="Choose what the card shows under the system name" aria-label="Choose what the card shows">
          <Settings size={14} strokeWidth={2.2} aria-hidden />
        </button>
      }
    >
      <h3 className="sys-chooser__head">Under the system name</h3>
      <ol className="sys-chooser__list">
        {cur.order.map((slot, i) => {
          // Each arrow names what it moves: a screen reader heard "Move up" nine times (review 2026-12-10).
          const what = slot === SYSTEM_CARD_ROW_BREAK ? "the second row's start" : SYSTEM_CARD_CHIP_LABEL[slot];
          const arrows = (
            <span className="sys-chooser__arrows">
              <button type="button" className="sys-chooser__btn" disabled={i === 0} onClick={() => save(moveSystemCardSlot(cur, slot, -1))} title="Move up" aria-label={`Move ${what} up`}>
                ▲
              </button>
              <button type="button" className="sys-chooser__btn" disabled={i === last} onClick={() => save(moveSystemCardSlot(cur, slot, 1))} title="Move down" aria-label={`Move ${what} down`}>
                ▼
              </button>
            </span>
          );
          if (slot === SYSTEM_CARD_ROW_BREAK)
            return (
              <li key={slot} className="sys-chooser__row sys-chooser__row--break">
                <span className="sys-chooser__break">Second row from here</span>
                {arrows}
              </li>
            );
          return (
            <li key={slot} className="sys-chooser__row">
              <label title={SYSTEM_CARD_CHIP_HINT[slot]}>
                <input type="checkbox" checked={!off.has(slot)} onChange={(e) => save(toggleSystemCardChip(cur, slot, e.target.checked))} />
                {SYSTEM_CARD_CHIP_LABEL[slot]}
              </label>
              {arrows}
            </li>
          );
        })}
      </ol>
      <p className="sys-chooser__note">Age, bodies and birth mass: your scans first, then other commanders' data, then the system's dice (dimmer).</p>
      <button type="button" className="sys-chooser__btn sys-chooser__reset" onClick={() => save(DEFAULT_SYSTEM_CARD_CHIPS)}>
        As it was
      </button>
    </Popover>
  );
}
