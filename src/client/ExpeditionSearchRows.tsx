/**
 * The Expedition drawer's rows for "High helium" (from what share, and what comes first), the boxel's name, "Not fully
 * explored only", "Known to exist only" with the number of systems; and what a search says of itself under them.
 */
import { useEffect, useState } from "react";
import type { ExpeditionBoxelDTO, ExpeditionFieldDTO } from "@shared/dto/expedition";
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
        hint="Only boxels with this in their name: letters (AA-A, or AA- for any third letter), a sector (Gludge: all of it, wherever you are), or both (Gludge AA-)"
      >
        <input
          type="search"
          className="g3d-input g3d-row__val"
          style={{ width: "12em" }}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && setName(typed.trim())}
          placeholder="AA-A or Gludge AA-"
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

/** Only boxels somebody knows a system of, and with how many systems: as last left on this PC. */
export interface KnownOnly {
  on: boolean;
  from: number | null;
  to: number | null;
}
const KNOWN_KEY = "edexo.hunt.known";

export function readKnownOnly(): KnownOnly {
  const size = (v: unknown): number | null => (typeof v === "number" && v >= 1 ? Math.round(v) : null);
  try {
    const j = JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "null") as Partial<KnownOnly> | null;
    return { on: j?.on === true, from: size(j?.from), to: size(j?.to) };
  } catch {
    return { on: false, from: null, to: null };
  }
}

export function saveKnownOnly(k: KnownOnly): void {
  try {
    localStorage.setItem(KNOWN_KEY, JSON.stringify(k));
  } catch {
    /* storage full or off: the setting lasts this session */
  }
}

/** The search's part of the request. */
export const knownOnlyParams = (k: KnownOnly): Record<string, string> =>
  k.on ? { known: "1", ...(k.from ? { sysFrom: String(k.from) } : {}), ...(k.to ? { sysTo: String(k.to) } : {}) } : {};

export function KnownOnlyRows({ known, setKnown }: { known: KnownOnly; setKnown: (v: KnownOnly) => void }) {
  return (
    <>
      <MenuCheck
        label="Known to exist only"
        hint="Leaves out the boxels nobody has found a system in. The map's grid has boxels everywhere, and near the edge of the galaxy most of them are empty space. It leaves out real ones too that nobody has visited yet."
        on={known.on}
        set={(on) => setKnown({ ...known, on })}
      />
      {known.on ? (
        <MenuRow
          label="Systems"
          hint="How many systems the boxel holds at least, by the highest number known in it: they are numbered from 0 without a gap, so a boxel with a known system 47 has 48 or more. Leave a field empty for any."
        >
          <span className="g3d-row__val tw:whitespace-nowrap">
            <SizeField value={known.from} set={(from) => setKnown({ ...known, from })} label="Systems at least" /> to{" "}
            <SizeField value={known.to} set={(to) => setKnown({ ...known, to })} label="Systems at most" />
          </span>
        </MenuRow>
      ) : null}
    </>
  );
}

/** A number or nothing, taken over on Enter or when the field is left. */
function SizeField({ value, set, label }: { value: number | null; set: (v: number | null) => void; label: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => {
    if (typed === null) return;
    const n = Number(typed);
    setTyped(null);
    const next = typed.trim() === "" ? null : n >= 1 ? Math.min(1_000_000, Math.round(n)) : value;
    if (next !== value) set(next);
  };
  return (
    <input
      type="number"
      min={1}
      className="g3d-input tw:w-[5em]"
      placeholder="any"
      value={typed ?? value ?? ""}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      aria-label={label}
    />
  );
}

/** "at least 48 systems, 12 known"; what is only expected ("57 systems") where nobody has found one. */
export function systemsWords(b: Pick<ExpeditionBoxelDTO, "systems" | "proven" | "spansh">): string {
  if (!b.proven) return count(b.systems, "system", "systems");
  // A look-up says by itself how many are known.
  return `at least ${count(b.proven.systems, "system", "systems")}${b.spansh ? "" : `, ${b.proven.known.toLocaleString("en-US")} known`}`;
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

/** The sizes asked for, in words: "20 to 100", "20 or more", "100 or fewer". */
const sizesWords = ({ systemsFrom: a, systemsTo: b }: ExpeditionFieldDTO): string =>
  a && b ? `${a.toLocaleString("en-US")} to ${b.toLocaleString("en-US")}` : a ? `${a.toLocaleString("en-US")} or more` : `${(b ?? 0).toLocaleString("en-US")} or fewer`;

/** What else a search has to say: an unknown sector, what was left out, the bigger file. */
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
      {field.unknownOut ? (
        <p className="dim g3d-panel__note" data-testid="g3d-expedition-unknown">
          {count(field.unknownOut, "boxel", "boxels")} where nobody has found a system yet left out.
        </p>
      ) : null}
      {field.sizeOut ? (
        <p className="dim g3d-panel__note" data-testid="g3d-expedition-size">
          {count(field.sizeOut, "known boxel", "known boxels")} without {sizesWords(field)} systems left out.
        </p>
      ) : null}
      {field.knownLeft ? (
        <p className="dim g3d-panel__note">{count(field.knownLeft, "boxel", "boxels")} further down were not checked: narrow the search to get to them.</p>
      ) : null}
      {field.known && field.knownAsk ? (
        <p className="g3d-panel__note" data-testid="g3d-expedition-known-ask">
          {field.knownAsk === "asking"
            ? "Still asking EDEXO-API which boxels are known: the list grows while you read."
            : "EDEXO-API cannot be asked right now, so only the boxels known on this PC are listed."}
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
