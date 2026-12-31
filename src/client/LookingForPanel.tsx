/**
 * Looking for: a good, a ship or a module, and the nearest stations that sell it (server/lookingFor.ts). A tab of
 * Carriers & Stations and of the galaxy map's drawer. Pick a name in the list, or type: "7A power distributor" finds
 * the module and its size and class, "steel, titanium" stations that sell both. Asked again when anything is changed,
 * and after a jump.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fmtLyAway } from "@shared/format";
import { COMMODITY_CATEGORY_DISPLAY_ORDER } from "@shared/colonize/commodityCategoryLookup.gen";
import { SHIPS } from "@shared/lookingForCatalog.gen";
import {
  ARMOUR,
  findInCatalogue,
  fits,
  GOODS_AT_ONCE,
  goodsInList,
  isArmour,
  isKnownName,
  MOUNTS,
  variantsOf,
  type Found,
  type LookingForDTO,
  type LookingForKind,
  type LookingForRow,
  type ModuleVariant,
} from "@shared/lookingFor";
import { CopySystemButton } from "./CopySystemButton";
import { ShowOnMapButton } from "./ShowOnMapButton";
import { lyFrom, useAfterJump, useCommanderPosition } from "./commanderPosition";
import { useTabInFront } from "./tabs/TabHost";
import { EmptyState } from "./ui/EmptyState";
import { LoadingNote } from "./ui/Loading";
import { pickRow } from "./ui/pickRow";
import { Select } from "./ui/Select";
import { isBool, isNum, isStr, usePersistedState } from "./usePersistedState";

type Point = { x: number; y: number; z: number };
type Picked = Record<LookingForKind, string>;

const KIND_WORDS: Record<LookingForKind, { search: string; list: string }> = {
  goods: { search: "Find a commodity; a comma adds another", list: "Commodities" },
  modules: { search: 'Find a module, e.g. "7A power distributor"', list: "Modules" },
  ships: { search: "Find a ship", list: "Ships" },
};
const MODULE_GROUPS = ["Core internal", "Optional internal", "Hardpoint", "Utility mount", "Pre-engineered", ARMOUR];
const GOODS_GROUPS = [...COMMODITY_CATEGORY_DISPLAY_ORDER, "Rare goods"];
const PADS = [
  ["", "Any pad"],
  ["M", "M pad+"],
  ["L", "L pad"],
] as const;
const MAX_LS = [0, 1000, 5000, 20_000];
const MIN_STOCK = [0, 100, 1000, 10_000];
const SEEN = [
  [7, "Last week"],
  [30, "Last 30 days"],
  [365, "Last year"],
  [0, "Ever"],
] as const;
const ANY: ModuleVariant = { size: "", rating: "", mount: "" };

const n0 = (n: number) => n.toLocaleString("en-US");
const isNames = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);
const isPicked = (v: unknown): v is Picked => !!v && typeof v === "object" && (["goods", "ships", "modules"] as const).every((k) => isStr((v as Picked)[k]));
const isVariant = (v: unknown): v is ModuleVariant => !!v && typeof v === "object" && (["size", "rating", "mount"] as const).every((k) => isStr((v as ModuleVariant)[k]));
const isKind = (v: unknown): v is LookingForKind => v === "goods" || v === "ships" || v === "modules";

function seen(iso: string | null): string {
  const days = iso ? Math.floor((Date.now() - Date.parse(iso)) / 86_400_000) : NaN;
  if (!Number.isFinite(days)) return "—";
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${n0(days)} days ago`;
}

const variantWords = (v: ModuleVariant) => [`${v.size}${v.rating}`, v.mount ? MOUNTS[v.mount] : ""].filter(Boolean).join(" ");

/** One of a few, as chips. */
function Chips<T extends string | number>({ label, value, options, onPick, children }: { label: string; value: T; options: readonly (readonly [T, string])[]; onPick: (v: T) => void; children?: ReactNode }) {
  return (
    <div className="lookfor-row" role="group" aria-label={label}>
      <span className="stations-filters__label">{label}</span>
      <div className="stations-filters__group">
        {options.map(([v, words]) => (
          <button key={String(v)} type="button" className={`fdb-chip${value === v ? " fdb-chip--on" : ""}`} aria-pressed={value === v} onClick={() => onPick(v)}>
            {words}
          </button>
        ))}
        {children}
      </div>
    </div>
  );
}

/** The names to pick from, in their groups. */
function NameList({
  kind,
  found,
  picked,
  onPick,
  onAlso,
}: {
  kind: LookingForKind;
  found: Found[];
  picked: readonly string[];
  onPick: (f: Found) => void;
  /** Goods: one more that the same station has to sell, or no longer. */
  onAlso?: (name: string) => void;
}) {
  const groups = useMemo(() => {
    const order = kind === "modules" ? MODULE_GROUPS : kind === "goods" ? GOODS_GROUPS : [""];
    const by = new Map<string, Found[]>();
    for (const f of found) by.set(f.group, [...(by.get(f.group) ?? []), f]);
    const at = (g: string) => (order.includes(g) ? order.indexOf(g) : order.length);
    return [...by].sort(([a], [b]) => at(a) - at(b));
  }, [kind, found]);
  if (!found.length) return <EmptyState>Nothing by that name.</EmptyState>;
  return (
    <div className="lookfor-list" role="group" aria-label={KIND_WORDS[kind].list}>
      {groups.map(([group, rows]) => (
        <div key={group} className="lookfor-list__group">
          {group ? <h4 className="lookfor-list__head">{group}</h4> : null}
          {rows.map((f) => {
            const on = picked.includes(f.name);
            return (
              <div key={f.name} className="lookfor-list__row">
                <button type="button" className={`lookfor-list__item${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => onPick(f)}>
                  {f.variant && variantWords(f.variant) ? <span className="lookfor-list__variant">{variantWords(f.variant)}</span> : null}
                  {f.name}
                </button>
                {onAlso && picked.length && (on ? picked.length > 1 : picked.length < GOODS_AT_ONCE) ? (
                  <button
                    type="button"
                    className="lookfor-list__also"
                    title={on ? `Stations need not sell ${f.name}` : `Only stations that sell ${f.name} as well`}
                    aria-label={on ? `Leave out ${f.name}` : `And ${f.name}`}
                    onClick={() => onAlso(f.name)}
                  >
                    {on ? "−" : "+"}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** What was typed is no name of this list but one of another's: "tritium" under Ship outfitting. */
function Elsewhere({ kind, text, onPick }: { kind: LookingForKind; text: string; onPick: (kind: LookingForKind, f: Found) => void }) {
  const others = (Object.keys(KIND_WORDS) as LookingForKind[]).filter((k) => k !== kind).flatMap((k) => findInCatalogue(k, text).slice(0, 3).map((f) => ({ k, f })));
  if (!others.length) return null;
  return (
    <div className="lookfor-list">
      {others.map(({ k, f }) => (
        <button key={`${k}|${f.name}`} type="button" className="lookfor-list__item" onClick={() => onPick(k, f)}>
          <span className="lookfor-list__variant">{KIND_WORDS[k].list}:</span>
          {f.variant && variantWords(f.variant) ? `${variantWords(f.variant)} ` : ""}
          {f.name}
        </button>
      ))}
    </div>
  );
}

/** What a module comes in: its classes (the size), ratings and mounts. */
function VariantPicks({ name, variant, ship, onVariant, onShip }: { name: string; variant: ModuleVariant; ship: string; onVariant: (v: ModuleVariant) => void; onShip: (s: string) => void }) {
  if (isArmour(name))
    return (
      <div className="lookfor-row">
        <span className="stations-filters__label">For</span>
        <div className="stations-filters__group">
          <Select ariaLabel="The ship it is for" value={ship} options={[{ value: "", label: "Any ship" }, ...SHIPS.map((s) => ({ value: s, label: s }))]} onChange={onShip} />
          <span className="dim tiny">Few stations report their armour: a nearer one may sell it too.</span>
        </div>
      </div>
    );
  const all = variantsOf(name);
  const of = (key: keyof ModuleVariant) => [...new Set(all.map((v) => v[key]))].filter(Boolean).sort();
  /** The new choice stands; what it does not come with goes back to any. */
  const choose = (key: keyof ModuleVariant, value: string) => {
    let next = { ...ANY, [key]: value };
    for (const k of Object.keys(ANY) as (keyof ModuleVariant)[]) {
      const kept = { ...next, [k]: next[k] || variant[k] };
      if (k !== key && all.some((v) => fits(v, kept))) next = kept;
    }
    onVariant(next);
  };
  const row = (key: keyof ModuleVariant, label: string, words: (v: string) => string = (v) => v) => {
    const values = of(key);
    if (values.length < 2) return null;
    return <Chips label={label} value={variant[key]} options={[["", "Any"] as const, ...values.map((v) => [v, words(v)] as const)]} onPick={(v) => choose(key, v)} />;
  };
  return (
    <>
      {row("size", "Class")}
      {row("rating", "Rating")}
      {row("mount", "Mount", (v) => MOUNTS[v] ?? v)}
    </>
  );
}

export function LookingForPanel({
  compact = false,
  from = null,
  onPick,
  closePopup,
}: {
  compact?: boolean;
  closePopup?: () => void;
  /** The point to measure from (the map's picked system, or the one looked around), else the ship. */
  from?: (Point & { name?: string }) | null;
  onPick?: (at: Point) => void;
}) {
  const [kind, setKind] = usePersistedState<LookingForKind>("lookfor.kind", "goods", isKind);
  const [outfitting, setOutfitting] = usePersistedState<LookingForKind>("lookfor.outfitting", "modules", isKind);
  const [picked, setPicked] = usePersistedState<Picked>("lookfor.picked", { goods: "", ships: "", modules: "" }, isPicked);
  const [also, setAlso] = usePersistedState<string[]>("lookfor.also", [], isNames);
  const [variant, setVariant] = usePersistedState<ModuleVariant>("lookfor.variant", ANY, isVariant);
  const [ship, setShip] = usePersistedState<string>("lookfor.ship", "", isStr);
  const [pad, setPad] = usePersistedState<string>("lookfor.pad", "", isStr);
  const [maxLs, setMaxLs] = usePersistedState<number>("lookfor.maxLs", 0, isNum);
  const [minStock, setMinStock] = usePersistedState<number>("lookfor.minStock", 0, isNum);
  const [maxDays, setMaxDays] = usePersistedState<number>("lookfor.maxDays", 30, isNum);
  const [carriers, setCarriers] = usePersistedState<boolean>("lookfor.carriers", false, isBool);
  const [text, setText] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [answer, setAnswer] = useState<{ query: string; dto: LookingForDTO } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A name an older version kept may be gone from the catalogue.
  const name = isKnownName(kind, picked[kind]) ? picked[kind] : "";
  /** What is looked for: of goods it may be several, all to be sold by one station. */
  const names = useMemo(
    () => (!name ? [] : kind === "goods" ? [name, ...also.filter((g) => g !== name && isKnownName("goods", g))].slice(0, GOODS_AT_ONCE) : [name]),
    [kind, name, also],
  );
  // "steel, tita": the list is what the part after the last comma is in.
  const typing = kind === "goods" ? text.slice(text.lastIndexOf(",") + 1) : text;
  const found = useMemo(() => findInCatalogue(kind, typing), [kind, typing]);
  const fromKey = from ? [from.x, from.y, from.z].map((v) => v.toFixed(1)).join(",") : "";
  const armour = kind === "modules" && isArmour(name);

  const query = useMemo(() => {
    if (!name) return null;
    const p = new URLSearchParams({ kind, name });
    for (const g of names.slice(1)) p.append("also", g);
    if (kind === "modules" && !armour) for (const k of ["size", "rating", "mount"] as const) if (variant[k]) p.set(k, variant[k]);
    if (armour && ship) p.set("ship", ship);
    if (kind === "goods" && minStock) p.set("minStock", String(minStock));
    if (pad) p.set("pad", pad);
    if (maxLs) p.set("maxLs", String(maxLs));
    if (maxDays) p.set("maxDays", String(maxDays));
    if (carriers) p.set("carriers", "1");
    if (fromKey) fromKey.split(",").forEach((v, i) => p.set("xyz"[i]!, v));
    return p.toString();
  }, [kind, name, names, armour, variant, ship, minStock, pad, maxLs, maxDays, carriers, fromKey]);

  const seq = useRef(0);
  const search = useCallback(async () => {
    const n = (seq.current += 1);
    if (!query) return setBusy(false);
    setBusy(true);
    try {
      const r = await fetch(`/api/looking-for?${query}`);
      const j = (await r.json()) as LookingForDTO & { error?: string };
      if (n !== seq.current) return;
      if (!r.ok) throw new Error(j.error ?? `Search failed (${r.status})`);
      setAnswer({ query, dto: j });
      setError(null);
    } catch (e) {
      if (n === seq.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (n === seq.current) setBusy(false);
    }
  }, [query]);
  // A moment after the last change: three filters in a row are one question.
  useEffect(() => {
    const t = window.setTimeout(() => void search(), 300);
    return () => window.clearTimeout(t);
  }, [search]);
  const inFront = useTabInFront();
  useAfterJump(() => void search(), inFront && !fromKey);
  const here = useCommanderPosition(inFront);

  const setGoods = (list: string[]) => {
    setPicked({ ...picked, goods: list[0] ?? "" });
    setAlso(list.slice(1));
  };
  const pick = (f: Found, of = kind) => {
    // With others typed before it, one more; on its own, that one.
    if (of === "goods") return setGoods([...new Set([...(kind === "goods" ? goodsInList(text.slice(0, -typing.length || undefined)) : []), f.name])].slice(0, GOODS_AT_ONCE));
    setPicked({ ...picked, [of]: f.name });
    if (of === "modules") {
      // Another module: what was typed for it, else any; a size or class it does not come in would find nothing.
      const same = f.name === picked.modules;
      setVariant(f.variant ?? (same ? variant : ANY));
      if (!same) setShip("");
    }
  };
  const show = (k: LookingForKind) => {
    setKind(k);
    if (k !== "goods") setOutfitting(k);
    setText("");
    setError(null);
  };

  // The title says which one it is: each row need not.
  const told = names.length > 1 ? false : armour ? !!ship : kind !== "modules" || new Set(variantsOf(name).filter((v) => fits(v, variant)).map(variantWords)).size === 1;
  const rows = answer && name && answer.query === query ? answer.dto.rows : null;
  const withinLy = answer?.dto.withinLy ?? null;
  const title = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : `${kind === "modules" && !armour ? `${variantWords(variant)} ` : ""}${name}${armour && ship ? ` for the ${ship}` : ""}`.trim();
  /** What the filters are set to, for the button they are behind where it is narrow. */
  const inShort = [
    kind === "goods" && minStock ? `≥ ${n0(minStock)} t` : "",
    PADS.find(([v]) => v === pad)?.[1] ?? "",
    carriers ? "carriers too" : "",
    maxLs ? `≤ ${n0(maxLs)} ls` : "",
    (SEEN.find(([v]) => v === maxDays)?.[1] ?? "").toLowerCase(),
  ]
    .filter(Boolean)
    .join(" · ");
  const away = (r: LookingForRow) => fmtLyAway(fromKey ? r.distanceLy : lyFrom(here, r, r.distanceLy));
  const at = (r: LookingForRow): Point | null => (r.x != null && r.y != null && r.z != null ? { x: r.x, y: r.y, z: r.z } : null);

  return (
    <div className={`lookfor${compact ? " lookfor--compact" : ""}`} data-testid="looking-for">
      <div className="fdb-filters" role="group" aria-label="What to look for">
        <button type="button" className={`fdb-chip${kind === "goods" ? " fdb-chip--on" : ""}`} aria-pressed={kind === "goods"} onClick={() => show("goods")}>
          Commodities
        </button>
        <button type="button" className={`fdb-chip${kind !== "goods" ? " fdb-chip--on" : ""}`} aria-pressed={kind !== "goods"} onClick={() => show(outfitting === "goods" ? "modules" : outfitting)}>
          Ship outfitting
        </button>
        {kind !== "goods" ? (
          <>
            <span className="lookfor-sep" aria-hidden="true" />
            <button type="button" className={`fdb-chip${kind === "modules" ? " fdb-chip--on" : ""}`} aria-pressed={kind === "modules"} onClick={() => show("modules")}>
              Outfitting
            </button>
            <button type="button" className={`fdb-chip${kind === "ships" ? " fdb-chip--on" : ""}`} aria-pressed={kind === "ships"} onClick={() => show("ships")}>
              Ships
            </button>
          </>
        ) : null}
      </div>
      <div className="lookfor__cols">
        <div className="lookfor__pick">
          <input
            className="stations-find"
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !text.trim()) return;
              if (kind === "goods" && !typing.trim()) setGoods(goodsInList(text));
              else if (found[0]) pick(found[0]);
            }}
            placeholder={KIND_WORDS[kind].search}
            aria-label={KIND_WORDS[kind].search}
            spellCheck={false}
          />
          <NameList
            kind={kind}
            found={found}
            picked={names}
            onPick={pick}
            onAlso={kind === "goods" ? (g) => setGoods(names.includes(g) ? names.filter((x) => x !== g) : [...names, g]) : undefined}
          />
          {found.length ? null : <Elsewhere kind={kind} text={typing} onPick={(k, f) => (setKind(k), k === "goods" || setOutfitting(k), pick(f, k))} />}
        </div>
        <div className="lookfor__found">
          {!name ? (
            <EmptyState>Pick something in the list to see the nearest stations that sell it.</EmptyState>
          ) : (
            <>
              <h3 className="lookfor__title">{title}</h3>
              {names.length > 1 ? (
                <div className="lookfor-goods" role="group" aria-label="All at one station">
                  <span className="dim tiny">All at one station:</span>
                  {names.map((g) => (
                    <button key={g} type="button" className="fdb-chip fdb-chip--on" title={`Leave out ${g}`} onClick={() => setGoods(names.filter((x) => x !== g))}>
                      {g} ×
                    </button>
                  ))}
                </div>
              ) : null}
              {kind === "modules" ? (
                <div className="stations-filters">
                  <VariantPicks name={name} variant={variant} ship={ship} onVariant={setVariant} onShip={setShip} />
                </div>
              ) : null}
              <div className="lookfor-filters-toggle">
                <button type="button" className="fdb-chip" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
                  Filters: {inShort}
                </button>
              </div>
              <div className={`stations-filters lookfor-filters${filtersOpen ? " is-open" : ""}`}>
                {kind === "goods" ? <Chips label="In stock" value={minStock} options={MIN_STOCK.map((n) => [n, n ? `≥ ${n0(n)} t` : "Any"] as const)} onPick={setMinStock} /> : null}
                <Chips label="Docking" value={pad} options={PADS} onPick={setPad}>
                  <button
                    type="button"
                    className={`fdb-chip lookfor-carriers${carriers ? " fdb-chip--on" : ""}`}
                    aria-pressed={carriers}
                    onClick={() => setCarriers(!carriers)}
                    title="They jump away and set their own prices; with them, only what was seen in the last 30 days is listed"
                  >
                    Fleet carriers too
                  </button>
                </Chips>
                <Chips label="From arrival" value={maxLs} options={MAX_LS.map((n) => [n, n ? `≤ ${n0(n)} ls` : "Any"] as const)} onPick={setMaxLs} />
                <Chips label="Seen" value={maxDays} options={SEEN} onPick={setMaxDays} />
              </div>
              {error ? <EmptyState tone="error">{error}</EmptyState> : null}
              {rows && answer?.dto.errors.length ? <EmptyState tone="error">{answer.dto.errors.join(" · ")}</EmptyState> : null}
              {!rows && busy ? <LoadingNote className="fdb-empty" label="Asking who sells it…" /> : null}
              {rows && !rows.length && !answer?.dto.errors.length ? (
                <EmptyState>
                  No{names.length > 1 ? " single" : ""} station{withinLy ? ` within ${n0(withinLy)} ly` : ""} is known to sell {title} like that.
                  {withinLy ? " EDEXO-API looks no further; Spansh does, if you tick it in Options › Online data." : ""}
                  {maxDays ? " One seen longer ago may: Seen › Ever." : ""}
                  {carriers ? "" : " So may a fleet carrier: they are left out until you ask for them."}
                </EmptyState>
              ) : null}
              {rows?.length ? (
                <div className="fdb-scroll">
                  <table className="fdb-table carriers-table">
                    <caption className="lookfor__caption dim">
                      The nearest {rows.length}
                      {withinLy ? ` within ${n0(withinLy)} ly` : ""}, from {from ? (from.name ?? "the system picked on the map") : "your ship"} · {answer!.dto.sources.join(" + ")}
                    </caption>
                    <thead>
                      <tr>
                        <th>Distance</th>
                        <th>Station</th>
                        <th>System</th>
                        <th>{names.length > 1 ? "Price and stock" : "Price"}</th>
                        {kind === "goods" && names.length < 2 ? <th>Stock</th> : null}
                        <th>Pad</th>
                        {compact ? null : (
                          <>
                            <th>From arrival</th>
                            <th>Type</th>
                          </>
                        )}
                        <th title="When somebody last docked there and passed on what it sells">Seen</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => {
                        const point = onPick ? at(r) : null;
                        return (
                          <tr key={`${r.system}|${r.station}`} {...(point ? { ...pickRow(() => onPick!(point)), title: "Click to show it on the map" } : {})}>
                            <td>{away(r)}</td>
                            <td>
                              {r.station}
                              {r.carrier ? <span className="carriers-network-badge">Carrier</span> : null}
                            </td>
                            <td>
                              {r.system} <CopySystemButton system={r.system} />
                              {onPick ? null : <ShowOnMapButton system={r.system} x={r.x} y={r.y} z={r.z} body={r.station} source={`Sells ${title}`} closePopup={closePopup} />}
                            </td>
                            <td>
                              <Offers offers={r.offers} named={!told} all={names.length > 1} />
                            </td>
                            {kind === "goods" && names.length < 2 ? <td>{r.stock != null ? `${n0(r.stock)} t` : "—"}</td> : null}
                            <td>{r.pad || "—"}</td>
                            {compact ? null : (
                              <>
                                <td>{r.distanceLs == null ? "—" : `${n0(Math.round(r.distanceLs))} ls`}</td>
                                <td>{r.type || "—"}</td>
                              </>
                            )}
                            <td className="dim">{seen(r.updatedAt)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const OFFERS_SHOWN = 3;
const cr = (p: number | null) => (p == null ? "price not known" : `${n0(p)} CR`);

/**
 * The price; of a module that comes in several, each one's (`named`), the cheapest three in view and the rest behind the
 * pointer; of several goods every one with its stock (`all`).
 */
function Offers({ offers, named, all }: { offers: LookingForRow["offers"]; named: boolean; all: boolean }) {
  if (!named) return <>{cr(offers[0]!.price)}</>;
  const shown = all ? offers.length : OFFERS_SHOWN;
  const rest = offers.length - shown;
  return (
    <span className={`lookfor-offers${all ? " lookfor-offers--all" : ""}`} title={offers.map((o) => `${o.label}: ${cr(o.price)}`).join("\n")}>
      {offers.slice(0, shown).map((o) => (
        <span key={o.label}>
          <strong>{o.label}</strong> {cr(o.price)}
          {o.stock != null ? <span className="dim"> · {n0(o.stock)} t</span> : null}
        </span>
      ))}
      {rest > 0 ? <span className="dim">and {rest} more</span> : null}
    </span>
  );
}
