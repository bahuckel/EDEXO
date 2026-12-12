/**
 * A date field with the app's own calendar (owner 2026-12-12: "theme-specific calendar look"): the browser's date
 * picker draws its own grey calendar whatever the theme. A button in the theme's field look opens a month grid in a
 * Popover (ui/Popover.tsx): the theme's colours and cut corners, Monday first, today ringed, the chosen day filled,
 * days outside `min` / `max` greyed. Arrow keys move a day or a week, Page Up / Down a month, Enter picks.
 *
 * Values are local dates as "YYYY-MM-DD", like <input type="date">.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Popover } from "./Popover";

const pad = (v: number): string => String(v).padStart(2, "0");
export const ymdOf = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (v: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const addMonths = (d: Date, n: number): Date => {
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  return new Date(t.getFullYear(), t.getMonth(), Math.min(d.getDate(), last));
};

/** Monday-first weekday letters in the window's language. */
function weekdayNames(): string[] {
  const monday = new Date(2024, 0, 1); // a Monday
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i).toLocaleDateString([], { weekday: "short" }));
}

export function DatePicker({
  value,
  onChange,
  min,
  max,
  label,
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
  /** The field's accessible name ("From", "To"). */
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const chosen = parse(value);
  const [focus, setFocus] = useState<Date>(() => chosen ?? new Date());
  const grid = useRef<HTMLDivElement | null>(null);
  const days = useMemo(weekdayNames, []);
  const today = ymdOf(new Date());

  useEffect(() => {
    if (open) setFocus(parse(value) ?? new Date());
  }, [open, value]);

  // The focused day keeps the keyboard focus as it moves.
  useEffect(() => {
    if (!open) return;
    const el = grid.current?.querySelector<HTMLButtonElement>(`[data-day="${ymdOf(focus)}"]`);
    el?.focus({ preventScroll: true });
  }, [open, focus]);

  const allowed = (v: string): boolean => (!min || v >= min) && (!max || v <= max);
  const pick = (d: Date) => {
    const v = ymdOf(d);
    if (!allowed(v)) return;
    onChange(v);
    setOpen(false);
  };

  // Six weeks from the Monday on or before the 1st of the focused month.
  const first = new Date(focus.getFullYear(), focus.getMonth(), 1);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const monthTitle = first.toLocaleDateString([], { month: "long", year: "numeric" });
  const shown = chosen ? chosen.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "Pick a date";

  const onKey = (e: React.KeyboardEvent) => {
    const move: Record<string, () => Date> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonths(focus, -1),
      PageDown: () => addMonths(focus, 1),
      Home: () => addDays(focus, -((focus.getDay() + 6) % 7)),
      End: () => addDays(focus, 6 - ((focus.getDay() + 6) % 7)),
    };
    const next = move[e.key];
    if (next) {
      e.preventDefault();
      setFocus(next());
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(focus);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label={`${label}: choose a date`}
      className="dpick"
      portal
      contained
      trigger={
        <button type="button" className={`dpick-field${className ? ` ${className}` : ""}`} aria-label={`${label}: ${shown}`}>
          <span className="dpick-field__v">{shown}</span>
          <svg className="dpick-field__ico" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
            <rect x="3.5" y="5" width="17" height="15" rx="1.5" />
            <path d="M3.5 9.5h17M8 3v4M16 3v4" />
          </svg>
        </button>
      }
    >
      <div className="dpick-head">
        <button type="button" className="dpick-nav" aria-label="Previous month" onClick={() => setFocus(addMonths(focus, -1))}>
          ‹
        </button>
        <span className="dpick-title" aria-live="polite">
          {monthTitle}
        </span>
        <button type="button" className="dpick-nav" aria-label="Next month" onClick={() => setFocus(addMonths(focus, 1))}>
          ›
        </button>
      </div>
      <div className="dpick-grid" role="grid" aria-label={monthTitle} ref={grid} onKeyDown={onKey}>
        {days.map((d) => (
          <span key={d} className="dpick-wd" role="columnheader">
            {d}
          </span>
        ))}
        {cells.map((d) => {
          const v = ymdOf(d);
          const out = d.getMonth() !== focus.getMonth();
          const ok = allowed(v);
          const isFocus = v === ymdOf(focus);
          return (
            <button
              key={v}
              type="button"
              role="gridcell"
              data-day={v}
              tabIndex={isFocus ? 0 : -1}
              aria-selected={v === value}
              aria-current={v === today ? "date" : undefined}
              disabled={!ok}
              className={`dpick-day${out ? " dpick-day--out" : ""}${v === value ? " dpick-day--on" : ""}${v === today ? " dpick-day--today" : ""}`}
              onClick={() => pick(d)}
            >
              {d.getDate()}
            </button>
          );
        })}
      </div>
      <div className="dpick-foot">
        <button type="button" className="dpick-link" disabled={!allowed(today)} onClick={() => pick(new Date())}>
          Today
        </button>
      </div>
    </Popover>
  );
}
