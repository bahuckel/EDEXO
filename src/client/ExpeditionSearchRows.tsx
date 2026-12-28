/**
 * The Expedition drawer's rows for "High helium" (from what share, and what comes first), the boxel's name, and "Not
 * fully explored only"; and what a helium or name search says of itself under them.
 */
import { useEffect, useState } from "react";
import type { ExpeditionFieldDTO } from "@shared/dto/expedition";
import { fmtLy } from "@shared/format";
import { HELIUM_FLOORS } from "@shared/heliumFromStars";
import { MenuCheck, MenuRow } from "./galaxy3d/G3dMenu";

export type HeliumFirst = "near" | "high";

export function HeliumRows({
  min,
  setMin,
  first,
  setFirst,
}: {
  min: number;
  setMin: (v: number) => void;
  first: HeliumFirst;
  setFirst: (v: HeliumFirst) => void;
}) {
  return (
    <>
      <MenuRow
        label="Helium from"
        hint="The share of helium in a boxel's gas giants. They all hold about the same, so one reading tells the other systems too; from 29.5 % up some of them are helium-rich"
      >
        <select
          className="g3d-select g3d-row__val"
          value={min}
          onChange={(e) => setMin(Number(e.target.value))}
          aria-label="Helium at least"
          data-testid="g3d-expedition-helium"
        >
          {HELIUM_FLOORS.map((f) => (
            <option key={f.min} value={f.min}>
              {f.label}
            </option>
          ))}
        </select>
      </MenuRow>
      <MenuRow label="First" hint="The nearest boxels first, or the ones with the most helium">
        <select
          className="g3d-select g3d-row__val"
          value={first}
          onChange={(e) => setFirst(e.target.value === "high" ? "high" : "near")}
          aria-label="Listed first"
          data-testid="g3d-expedition-first"
        >
          <option value="near">Nearest</option>
          <option value="high">Most helium</option>
        </select>
      </MenuRow>
    </>
  );
}

/** Typed names are searched once the typing stops for this long. */
const NAME_WAIT_MS = 450;

export function NameAndOpenRows({
  name,
  setName,
  open,
  setOpen,
}: {
  /** The name last searched for; what is being typed stays in the row. */
  name: string;
  setName: (v: string) => void;
  open: boolean;
  setOpen: (v: boolean) => void;
}) {
  const [typed, setTyped] = useState(name);
  useEffect(() => {
    const t = window.setTimeout(() => setName(typed.trim()), NAME_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [typed, setName]);
  return (
    <>
      <MenuRow
        label="Name"
        hint="Only boxels with this in their name: letters (GG-G, or GG- for any third letter), a sector (Gludge: all of it, wherever you are), or both (Gludge GG-)"
      >
        <input
          type="search"
          className="g3d-input g3d-row__val"
          style={{ width: "12em" }}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && setName(typed.trim())}
          placeholder="GG-G or Gludge GG-"
          maxLength={80}
          spellCheck={false}
          aria-label="Boxel name"
          data-testid="g3d-expedition-name"
        />
      </MenuRow>
      <MenuCheck
        label="Not fully explored only"
        hint="Leaves out the boxels where every system is known and fully explored. Only a look-up can tell, and the first ones listed are looked up while you read, so the list may still change."
        on={open}
        set={setOpen}
      />
    </>
  );
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** " named GG-"; "" for a search without a name or by a sector alone, which {@link searchedWhere} says. */
export const namedWords = (field: ExpeditionFieldDTO): string =>
  field.name && field.name.toLowerCase() !== field.sector?.toLowerCase() ? ` named ${field.name}` : "";

/** Where a search looked, in words: " in Gludge", " within 500 ly", " across the galaxy". */
export function searchedWhere(field: ExpeditionFieldDTO, endName: string | null): string {
  // The name with its sector says it already.
  if (field.sector) return namedWords(field) ? "" : ` in ${field.sector}`;
  if (field.helium?.withinLy) return ` within ${field.helium.withinLy.toLocaleString("en-US")} ly`;
  if (field.galaxy) return " across the galaxy";
  if (field.to) {
    const long = Math.hypot(field.to.x - field.from.x, field.to.y - field.from.y, field.to.z - field.from.z);
    return ` along ${fmtLy(long)} to ${endName ?? "the end"}, ${(field.widthLy ?? 0).toLocaleString("en-US")} ly either side`;
  }
  return ` within ${field.radiusLy.toLocaleString("en-US")} ly`;
}

/** The status line of a helium search. */
export function heliumStatus(field: ExpeditionFieldDTO, endName: string | null): string {
  const h = field.helium!;
  const what = h.min ? `${h.min} % helium or more` : "a helium reading";
  const named = namedWords(field);
  // The highest are found from the top down, so how many there are in all is not counted.
  if (h.first === "high" && field.galaxy) return `The boxels${named} with the most helium across the galaxy${h.min ? `, from ${h.min} %` : ""}`;
  return `${count(field.scored, "boxel", "boxels")}${named} with ${what}${searchedWhere(field, endName)}${field.scored > 1 ? `, ${h.first === "high" ? "the most helium" : "nearest"} first` : ""}`;
}

/** What else a search by helium or name has to say: an unknown sector, finished boxels left out, the bigger file. */
export function SearchNotes({ field }: { field: ExpeditionFieldDTO }) {
  return (
    <>
      {field.noSector ? (
        <p className="g3d-panel__note" data-testid="g3d-expedition-nosector">
          No sector is called &ldquo;{field.noSector}&rdquo;. The search knows the game&apos;s own sectors (Gludge, Eol Prou), not the ones
          named by hand (Col 285 Sector).
        </p>
      ) : null}
      {field.finishedOut ? (
        <p className="dim g3d-panel__note" data-testid="g3d-expedition-finished">
          {count(field.finishedOut, "fully explored boxel", "fully explored boxels")} left out.
        </p>
      ) : null}
      {field.helium && !field.helium.full && !field.noSector ? (
        <p className="dim g3d-panel__note" data-testid="g3d-expedition-fullfile">
          With the full metallicity file (Options → Online data) this search finds many more boxels.
        </p>
      ) : null}
    </>
  );
}
