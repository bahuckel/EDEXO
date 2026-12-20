/**
 * The build editor (owner 2026-12-20: "edit it live somewhere and see how things would change ... then save it as a
 * target build"; scope: engineering and swaps). Starts from the ship or saved build picked above; per module the
 * blueprint, grade and experimental, or another module of the same kind that fits the slot (a 5D shield generator for
 * a 5A or a Bi-Weave, a smaller one in an optional slot). Every change is worked out at once with EDSY's rules
 * (engineeringMath.ts) and shown against where it started (BuildCompare). Saved as a build, or as an owned ship's
 * target (its page then counts what is left for it).
 */
import { useMemo, useState } from "react";
import type { EngShip } from "@shared/engineeringState";
import { engineeredModifiers } from "@shared/engineeringMath";
import { shipTypeName } from "@shared/shipNames";
import type { ShipStatsData } from "@shared/shipStats";
import { BuildCompare, useShipStatsData } from "./BuildCompare";
import { slotTitle } from "./compareBuilds";
import { itemName, moduleGroup, moduleRank, type EngData } from "./engData";
import { planKey, type PlanBuild, type PlanModule } from "./planImport";
import { saveBuild, setTarget, shipAsBuild, sideNote, type SavedBuild } from "./shipBuilds";
import { shipWords } from "./listLines";

const HARDPOINT_SIZE: Record<string, number> = { small: 1, medium: 2, large: 3, huge: 4 };
/** Module types that swap for one another in a slot (an FSD for a supercruise overcharge one). */
const FAMILY: Record<string, string> = { cfsd: "fsd", cfsdo: "fsd" };
const fam = (mtype: string) => FAMILY[mtype] ?? mtype;

/** The modules that can go where `m` is: the same kind, a size the slot takes; bulkheads: the hull's own. */
export function swapOptions(data: EngData, stats: ShipStatsData | null, shipType: string, m: PlanModule): string[] {
  const item = m.item.toLowerCase();
  if (m.slot === "Armour") {
    const own = Object.keys(stats?.armour ?? {}).filter((k) => k.startsWith(`${shipType}_armour_`) && !k.endsWith("_default"));
    return own.includes(item) ? own : [item, ...own];
  }
  const cur = data.modules[item];
  if (!cur) return [item];
  const hp = /^(Small|Medium|Large|Huge)Hardpoint/i.exec(m.slot);
  const opt = /_Size(\d+)$/i.exec(m.slot);
  const fits = (c: number) => (moduleGroup(m) === "core" ? c === cur.class : hp ? c <= HARDPOINT_SIZE[hp[1]!.toLowerCase()]! : opt ? c <= Number(opt[1]) : c === cur.class);
  const out = Object.entries(data.modules)
    .filter(([, x]) => fam(x.mtype) === fam(cur.mtype) && fits(x.class ?? 0))
    .sort((a, b) => (b[1].class ?? 0) - (a[1].class ?? 0) || a[1].rating.localeCompare(b[1].rating) || a[1].name.localeCompare(b[1].name))
    .map(([k]) => k);
  return out.includes(item) ? out : [item, ...out];
}

const mtypeOf = (data: EngData, item: string): string | null => {
  const key = item.toLowerCase();
  return data.modules[key]?.mtype ?? (/_armour_/.test(key) ? data.armourType : null);
};

type Eng = NonNullable<PlanModule["engineering"]>;

/** A module with a choice made: the values worked out, unless it is just as it started (its own rolls kept). */
export function withChoice(data: EngData, stats: ShipStatsData | null, start: PlanModule | undefined, next: PlanModule): PlanModule {
  const e = next.engineering;
  if (!e) return { ...next, engineering: null };
  const s = start?.engineering;
  const unchanged = !!s && start!.item.toLowerCase() === next.item.toLowerCase() && s.blueprint === e.blueprint && s.level === e.level && (s.effect ?? null) === (e.effect ?? null);
  if (unchanged) return { ...next, engineering: s };
  const quality = 1;
  const modifiers = stats ? engineeredModifiers(stats, data, next.item, { blueprint: e.blueprint, level: e.level, quality, effect: e.effect }) : [];
  return { ...next, engineering: { blueprint: e.blueprint, level: e.level, quality, effect: e.effect, modifiers } };
}

export function BuildEditor({
  data,
  ships,
  ship,
  saved,
  onSaved,
}: {
  data: EngData;
  /** The owned ships (a target is for one of the same type). */
  ships: EngShip[];
  /** What the editor starts from: the owned ship, or the saved build shown as a ship. */
  ship: EngShip;
  /** The saved build when that is what is edited. */
  saved: SavedBuild | null;
  /** A build was saved: show it in the drop-down. */
  onSaved: (id: string) => void;
}) {
  const stats = useShipStatsData();
  const start = useMemo<PlanBuild>(() => (saved ? saved.build : shipAsBuild(ship)), [saved, ship]);
  const [draft, setDraft] = useState<PlanBuild>(start);
  const [name, setName] = useState(() => (saved ? saved.build.name : `${shipWords(ship)} target`));
  const owned = ships.filter((s) => s.modules && s.type.toLowerCase() === start.ship);
  const [targetFor, setTargetFor] = useState<number | null>(() => (!saved && ship.id >= 0 ? ship.id : (owned[0]?.id ?? null)));
  const [note, setNote] = useState<string | null>(null);

  const startBySlot = useMemo(() => new Map(start.modules.map((m) => [m.slot, m])), [start]);
  const rows = draft.modules.map((m, i) => ({ m, i })).sort((a, b) => moduleRank(a.m) - moduleRank(b.m) || a.i - b.i).filter(({ m }) => moduleGroup(m) || m.slot === "Armour");
  // The slots edited, worked out once per edit (each row and the count read it).
  const changedSlots = useMemo(
    () => new Set(draft.modules.filter((m) => JSON.stringify(m) !== JSON.stringify(startBySlot.get(m.slot))).map((m) => m.slot)),
    [draft, startBySlot],
  );
  const changed = changedSlots.size;
  // The swaps a slot offers (a pass over every module): kept per slot and item while the data and the ship type stay.
  const swapsOf = useMemo(() => {
    const cache = new Map<string, string[]>();
    return (m: PlanModule) => {
      const k = `${m.slot}|${m.item.toLowerCase()}`;
      let v = cache.get(k);
      if (!v) cache.set(k, (v = swapOptions(data, stats, start.ship, m)));
      return v;
    };
  }, [data, stats, start.ship]);
  // The edited build as compared below: its modules only (a name typed changes nothing there).
  const edited = useMemo<PlanBuild>(() => ({ ...draft, from: "edited", stats: null, value: null }), [draft]);

  const edit = (i: number, next: PlanModule) => {
    setNote(null);
    setDraft((d) => ({ ...d, modules: d.modules.map((m, j) => (j === i ? withChoice(data, stats, startBySlot.get(next.slot), next) : m)) }));
  };

  const save = (asTarget: boolean, replace: boolean) => {
    const b: PlanBuild = { ...edited, name: name.trim() || draft.name };
    const id = saveBuild({ build: b, source: "edited", text: "", pick: 0, planKey: planKey(b) }, replace && saved ? saved.id : undefined);
    if (asTarget && targetFor != null) setTarget(targetFor, id);
    const tgt = asTarget ? owned.find((s) => s.id === targetFor) : null;
    setNote(tgt ? `Saved, and the target for ${shipWords(tgt)}: its page counts what is left for it.` : "Saved: it is in the drop-down under Saved builds.");
    onSaved(id);
  };

  return (
    <div className="eng-editor">
      <p className="dim tiny">
        Change a module&apos;s blueprint, grade or experimental, or swap it for another of its kind that fits the slot; the numbers below follow at once. A grade you set counts as
        fully rolled; values are worked out from EDSY&apos;s data and the game&apos;s own rules, the game&apos;s own figures once you roll it.
      </p>
      {!stats ? <p className="dim tiny">Reading the modules&apos; values…</p> : null}
      <div className="eng-cmp__scroll">
        <table className="eng-engs eng-editor__table">
          <thead>
            <tr>
              <th>Slot</th>
              <th>Module</th>
              <th>Blueprint</th>
              <th>Grade</th>
              <th>Experimental</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ m, i }) => {
              const mtype = mtypeOf(data, m.item);
              const t = mtype ? data.moduleTypes[mtype] : undefined;
              const bps = t?.blueprints ?? [];
              const fxs = t?.effects ?? [];
              const e = m.engineering;
              const grades = e ? (data.blueprints[e.blueprint]?.grades.length ?? 5) : 0;
              const swaps = swapsOf(m);
              const was = startBySlot.get(m.slot);
              const isChanged = changedSlots.has(m.slot);
              const setEng = (x: Eng | null) => edit(i, { ...m, engineering: x });
              return (
                <tr key={m.slot} className={isChanged ? "is-changed" : undefined}>
                  <td>{slotTitle(m.slot)}</td>
                  <td>
                    {swaps.length > 1 ? (
                      <select
                        value={m.item.toLowerCase()}
                        aria-label={`Module in ${slotTitle(m.slot)}`}
                        onChange={(ev) => {
                          const item = ev.target.value;
                          const nt = mtypeOf(data, item);
                          const keep = e && nt && data.moduleTypes[nt]?.blueprints.includes(e.blueprint) ? e : null;
                          edit(i, { ...m, item, engineering: keep ? { ...keep, effect: keep.effect && data.moduleTypes[nt!]?.effects?.includes(keep.effect) ? keep.effect : null } : null });
                        }}
                      >
                        {swaps.map((x) => (
                          <option key={x} value={x}>
                            {itemName(data, x).replace(/^Bulkheads: /, "")}
                          </option>
                        ))}
                      </select>
                    ) : (
                      itemName(data, m.item)
                    )}
                  </td>
                  <td>
                    {bps.length ? (
                      <select
                        value={e?.blueprint ?? ""}
                        aria-label={`Blueprint in ${slotTitle(m.slot)}`}
                        onChange={(ev) => {
                          const bp = ev.target.value;
                          if (!bp) return setEng(null);
                          const max = data.blueprints[bp]?.grades.length ?? 5;
                          setEng({ blueprint: bp, level: e ? Math.min(e.level, max) : max, quality: 1, effect: e?.effect ?? null, modifiers: [] });
                        }}
                      >
                        <option value="">not engineered</option>
                        {bps.map((b) => (
                          <option key={b} value={b}>
                            {data.blueprints[b]?.name ?? b}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="dim">cannot be engineered</span>
                    )}
                  </td>
                  <td>
                    {e ? (
                      <select value={e.level} aria-label={`Grade in ${slotTitle(m.slot)}`} onChange={(ev) => setEng({ ...e, level: Number(ev.target.value) })}>
                        {Array.from({ length: grades }, (_, g) => g + 1).map((g) => (
                          <option key={g} value={g}>
                            G{g}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </td>
                  <td>
                    {e && fxs.length ? (
                      <select value={e.effect ?? ""} aria-label={`Experimental in ${slotTitle(m.slot)}`} onChange={(ev) => setEng({ ...e, effect: ev.target.value || null })}>
                        <option value="">none</option>
                        {fxs.map((f) => (
                          <option key={f} value={f}>
                            {data.effects[f]?.name ?? f}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </td>
                  <td>
                    {isChanged && was ? (
                      <button type="button" className="eng-link" title="Back to how it was" onClick={() => setDraft((d) => ({ ...d, modules: d.modules.map((x, j) => (j === i ? was : x)) }))}>
                        ↺
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="eng-editor__save">
        <label>
          <span className="dim tiny">Name</span> <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} aria-label="Build name" />
        </label>
        {saved ? (
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => save(false, true)}>
            Update this build
          </button>
        ) : null}
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => save(false, false)}>
          Save as a new build
        </button>
        {owned.length ? (
          <span className="eng-editor__target">
            <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" disabled={targetFor == null} onClick={() => save(true, !!saved)}>
              Save as target for
            </button>{" "}
            <select value={targetFor ?? ""} onChange={(e) => setTargetFor(Number(e.target.value))} aria-label="Target for which ship">
              {owned.map((s) => (
                <option key={s.id} value={s.id}>
                  {shipWords(s)}
                </option>
              ))}
            </select>
          </span>
        ) : (
          <span className="dim tiny">You own no {shipTypeName(start.ship)} to make it the target of.</span>
        )}
        <span className="dim tiny" role="status">
          {note ?? (changed ? `${changed} module${changed === 1 ? "" : "s"} changed.` : "Nothing changed yet.")}
        </span>
      </div>
      <h4 className="eng-h4">How it changes</h4>
      <BuildCompare
        data={data}
        ship={ship}
        build={edited}
        labels={{ left: "Now", right: "Edited", leftNote: sideNote(saved), rightNote: "in the editor" }}
      />
    </div>
  );
}
