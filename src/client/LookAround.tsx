/**
 * Where Carriers & Stations looks (CarriersModal.tsx), one box above its tabs: around the ship, or around any system
 * typed in. Emptied, it is the ship again.
 */
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { useSystemSearch, type FoundStop } from "./neutronDrawer/useSystemSearch";

export interface Place {
  name: string;
  x: number;
  y: number;
  z: number;
}

const SHOWN = 12;

export function LookAround({ place, setPlace }: { place: Place | null; setPlace: (p: Place | null) => void }) {
  const id = useId();
  const [text, setText] = useState(place?.name ?? "");
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<FoundStop[]>([]);
  const [active, setActive] = useState(0);
  useSystemSearch(open ? text : "", setFound);
  useEffect(() => setText(place?.name ?? ""), [place]);
  const rows = found.slice(0, SHOWN);
  const typed = open && text.trim().length >= 2;

  const close = () => {
    setOpen(false);
    setText(place?.name ?? "");
  };
  const pick = (s: FoundStop | undefined) => {
    if (!s) return;
    setOpen(false);
    setText(s.name);
    setPlace({ name: s.name, x: s.x, y: s.y, z: s.z });
  };
  const onKey = (ev: KeyboardEvent<HTMLInputElement>) => {
    if (ev.key === "ArrowDown") setActive((a) => Math.max(0, Math.min(rows.length - 1, a + 1)));
    else if (ev.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (ev.key === "Enter" && open) pick(rows[active]);
    // The list closes first; the window with the next one. Never the search box's own Escape, which empties it: that
    // would go back to the ship.
    else if (ev.key === "Escape") {
      if (open) {
        ev.stopPropagation();
        close();
      }
    } else return;
    ev.preventDefault();
  };

  return (
    <div className="look-around" data-testid="look-around">
      <label htmlFor={`${id}-in`} className="stations-filters__label">
        Look around
      </label>
      <span className="look-around__box">
        <input
          id={`${id}-in`}
          className="stations-find"
          type="search"
          role="combobox"
          aria-expanded={typed}
          aria-controls={`${id}-list`}
          aria-activedescendant={typed && rows[active] ? `${id}-${active}` : undefined}
          placeholder="your ship, or type a system: Sagittarius A*"
          spellCheck={false}
          value={text}
          onChange={(ev) => {
            setText(ev.target.value);
            setActive(0);
            setOpen(ev.target.value !== "");
            if (ev.target.value === "") setPlace(null);
          }}
          onKeyDown={onKey}
          onBlur={close}
        />
        {typed ? (
          <ul id={`${id}-list`} className="look-around__list" role="listbox" aria-label="Systems found">
            {rows.map((s, i) => (
              <li
                key={`${s.name}|${s.label ?? ""}`}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? "is-active" : undefined}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={() => pick(s)}
              >
                {s.label ?? s.name}
              </li>
            ))}
            {rows.length ? null : <li className="dim">Nothing found yet for “{text.trim()}”</li>}
          </ul>
        ) : null}
      </span>
      {place ? (
        <button type="button" className="fdb-chip" onClick={() => setPlace(null)}>
          Back to your ship
        </button>
      ) : null}
    </div>
  );
}
