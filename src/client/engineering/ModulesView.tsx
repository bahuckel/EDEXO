/**
 * The Engineering tab's Modules view (1.4.7). Laid out by what the commander comes to do (Fable review 2026-12-13,
 * §3.4): the ship picked, how far it is ("7 of 14 engineered · 4 below top grade · 2 ready now") and what to do with it
 * (add what is left to the list, compare with an EDSY build, open it in EDSY) in one line on top; every module with its
 * state in words; the picked module's panel beside the list: the blueprint and the grade to take it to, what that takes
 * against what is held, the engineer to fly to, and the experimental effects one line each. Two more views: every
 * module type's blueprints (not only the fitted ones) and the technology broker modules.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { carrierOf, type EngCarrierKind, type EngModule, type EngShip } from "@shared/engineeringState";
import { partOf } from "@shared/shipDamage";
import { shipTypeName } from "@shared/shipNames";
import { shipPower, type PowerUse } from "@shared/shipPower";
import { CopySystemButton } from "../CopySystemButton";
import {
  MODULE_GROUPS,
  blueprintRolls,
  coverage,
  fmtLy,
  fmtModValue as fmtNum,
  isPreEngineered,
  MERC_WIP,
  itemName,
  modifierWords as words,
  moduleGroup,
  nameOf,
  offersFor,
  shipStates,
  stateText,
  typeOfItem,
  type EngData,
  type EngReply,
  type ModState,
  type ModuleGroup,
} from "./engData";
import { CarrierBadge, Expander, GradePips, Ingredients, ListToggle, UnlockBadge } from "./EngParts";
import { EngShipOutline } from "./EngShipOutline";
import { useConfirm } from "../ui/feedback";
import { BuildExport, ShipExport } from "./ShipExport";
import { PlanFromEdsy } from "./PlanFromEdsy";
import { BrokerList } from "./BrokerList";
import { useListApi, type ListItem } from "./useEngineering";
import { blueprintLabel, shipOption, shipWords, tiedTo } from "./listLines";
import { buildLabel, deleteBuild, removeShipBuild, setTarget, targetShips, useSavedBuilds, useShipBuild, type SavedBuild } from "./shipBuilds";
import { CompareShips } from "./CompareShips";
import { BuildEditor } from "./BuildEditor";
import { PowerPanel, powerModules } from "./PowerPanel";
import { useShipStatsData } from "./buildValues";
import { mercUnpriced, moduleTypeMatches } from "./engSearch";
import { isFlagged, isLeft, templateCounts, templateStates } from "./buildTemplate";
import { planFits, planListItems, planSteps, stepsBySlot, type PlanStep } from "./planImport";

export type ModulesMode = "ship" | "types" | "broker" | "plan" | "compare" | "edit";
/** The modes that sit under "This ship" (the ship line on top stays). */
const SHIP_MODES: readonly ModulesMode[] = ["ship", "plan", "compare", "edit"];

/** The list's groups, in the order "ready now" counts them (engData MODULE_GROUPS). */
const GROUP_TITLE: Record<ModuleGroup, string> = { core: "Core", hardpoint: "Hardpoints", utility: "Utility mounts", optional: "Optional internals" };

/** "Ready now" in words, for the line on top and the filter (one rule: engData shipStates). */
const READY_TITLE =
  "Ready now: you hold everything its next step takes and an engineer you unlocked rolls it. Counted top to bottom: materials two modules share go to the one higher in the list, so the number is what you can roll together.";


const labelOf = (data: EngData, m: EngModule): string => (m.slot === "Armour" ? itemName(data, m.item) : (partOf(m.slot, m.item)?.label ?? itemName(data, m.item)));

/** The list item that takes a module from where it is to its blueprint's top grade (the rest of a half-done grade first). */
export function leftItem(data: EngData, st: ModState): ListItem | null {
  if (st.kind !== "ready" && st.kind !== "locked" && st.kind !== "short") return null;
  const from = st.level;
  const to = st.max;
  return {
    kind: "blueprint",
    ref: st.blueprint,
    mtype: st.mtype,
    from,
    to,
    ...(st.rest ? { quality: st.quality } : {}),
    qty: 1,
    label: blueprintLabel(data, st.blueprint, st.mtype, from, to),
  };
}

export function ModulesView({
  data,
  reply,
  ships,
  currentId,
  ship,
  onShip,
  mode,
  onMode,
  picture,
  onPicture,
  canSave,
  onAddMany,
  onShowList,
  onMaterial,
  picked = null,
  onPicked,
  savedPick = null,
  onPickBuild = () => {},
}: {
  data: EngData;
  reply: EngReply;
  ships: EngShip[];
  currentId: number | null;
  /** The owned ship picked, or the saved build picked shown as a ship (shipBuilds buildAsShip). */
  ship: EngShip | null;
  onShip: (id: number) => void;
  mode: ModulesMode;
  onMode: (m: ModulesMode) => void;
  picture: boolean;
  onPicture: (v: boolean) => void;
  canSave: boolean;
  onAddMany: (its: ListItem[], plan?: string) => void;
  onShowList: () => void;
  onMaterial: (sym: string) => void;
  /**
   * The picked module's slot, kept by the screen: a material opens Inventory and the way back finds the module still
   * open (Fable review 2026-12-15, by the reader: it was forgotten).
   */
  picked?: string | null;
  onPicked: (slot: string | null) => void;
  /** The saved build picked in the drop-down (owner 2026-12-20), shown as `ship`. */
  savedPick?: SavedBuild | null;
  onPickBuild?: (id: string) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  // Counts the picks: picking the same module again after scrolling away brings its panel back too (Fable review R4).
  const [picks, setPicks] = useState(0);
  const setPicked = (slot: string) => {
    onPicked(slot);
    setPicks((n) => n + 1);
  };
  const stored = useCallback((s: EngShip) => (s.id === currentId ? null : carrierOf(reply.state, s)), [reply, currentId]);
  const modules = ship?.modules ?? null;
  const pickedModule = modules?.find((m) => m.slot === picked) ?? null;
  const statsData = useShipStatsData(mode === "ship");
  const pickedPower = useMemo(
    () => (statsData && pickedModule ? (shipPower(statsData, powerModules(data, statsData, [pickedModule], !savedPick)).uses[0] ?? null) : null),
    [data, statsData, pickedModule, savedPick],
  );
  // The EDSY build kept for this ship (shipBuilds.ts): with one, the page counts what is left for it (buildTemplate.ts,
  // Nimblor 2026-12-19); kept only for its own ship type, checked again here.
  const saved = useShipBuild(ship?.id ?? null);
  const template = saved && ship && modules && saved.build.ship === ship.type.toLowerCase() ? saved : null;
  // The build's steps against the ship, worked out once: the states, the ship line's list lines and the module panel read them.
  const steps = useMemo(() => (template && ship ? planSteps(data, template.build, ship) : null), [data, template, ship]);
  // Materials two modules share are counted once, top to bottom (engData shipStates): the line on top, the filter and
  // every row read the same states.
  const states = useMemo(
    () =>
      template && ship && steps ? templateStates(data, reply, modules ?? [], template.build, ship, steps) : shipStates(data, reply, modules ?? []),
    [data, reply, modules, template, ship, steps],
  );
  // The module's panel sits beside the list on a wide window; under it on a narrower one, where a pick brings it into
  // view (Fable review E1: it opened below the window's edge and the screen looked as if nothing happened).
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = detailRef.current;
    if (!picked || !el) return;
    const r = el.getBoundingClientRect();
    if (r.top > window.innerHeight - 120 || r.bottom < 0) el.scrollIntoView({ block: "start", behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on each pick (and on the way back from Inventory), not on a new reply
  }, [picks]);

  return (
    <div className="eng-modules">
      <div className="eng-subbar" role="radiogroup" aria-label="What to show">
        {(
          [
            ["ship", "This ship"],
            ["types", "Every module type"],
            ["broker", "Technology broker modules"],
          ] as const
        ).map(([k, label]) => {
          const on = mode === k || (k === "ship" && SHIP_MODES.includes(mode));
          return (
            <button key={k} type="button" role="radio" aria-checked={on} className={`fdb-chip${on ? " fdb-chip--on" : ""}`} onClick={() => onMode(k)}>
              {label}
            </button>
          );
        })}
      </div>
      {SHIP_MODES.includes(mode) ? (
        <ShipHead
          data={data}
          ships={ships}
          currentId={currentId}
          stored={stored}
          ship={ship}
          onShip={onShip}
          savedPick={savedPick}
          onPickBuild={onPickBuild}
          mode={mode}
          onMode={onMode}
          picture={picture}
          onPicture={onPicture}
          states={states}
          template={template}
          steps={steps}
          canSave={canSave}
          onAddMany={onAddMany}
          onShowList={onShowList}
        />
      ) : null}
      {mode === "plan" ? (
        // Keyed by the ship: another ship picked opens with its target build (shipBuilds.ts).
        <PlanFromEdsy
          key={ship?.id ?? "none"}
          data={data}
          ship={savedPick ? null : ship}
          canSave={canSave}
          onAddMany={onAddMany}
          onShowList={onShowList}
          onPickBuild={onPickBuild}
        />
      ) : (mode === "compare" || mode === "edit") && ship && !modules ? (
        <p className="dim">{shipWords(ship)} has not been flown since your journals begin, so its modules are not known: board it once.</p>
      ) : mode === "compare" && ship ? (
        <CompareShips data={data} ships={ships} stored={stored} left={ship} leftSaved={savedPick} />
      ) : mode === "edit" && ship ? (
        <BuildEditor
          key={savedPick?.id ?? ship.id}
          data={data}
          ships={ships}
          ship={ship}
          saved={savedPick}
          onSaved={(id) => {
            // Saved: the build's own page (its line says which ship it is the target of).
            onPickBuild(id);
            onMode("ship");
          }}
        />
      ) : mode === "broker" ? (
        <BrokerList data={data} reply={reply} onMaterial={onMaterial} />
      ) : mode === "types" ? (
        <TypeBrowser data={data} reply={reply} onMaterial={onMaterial} />
      ) : !ship ? (
        <p className="dim">No ship yet: the journals name one at the next login.</p>
      ) : !modules ? (
        <p className="dim">
          {shipWords(ship)} has not been flown since your journals begin, so its modules are not known: board it once.
        </p>
      ) : (
        <>
          <PowerPanel data={data} stats={statsData} shipType={ship.type} modules={modules} fromGame={!savedPick} />
          <div className={`eng-ship${picture ? "" : " eng-ship--nopic"}`}>
            {picture ? (
              <div className="eng-ship__left">
                <EngShipOutline
                  ship={ship.type}
                  modules={modules}
                  picked={picked}
                  hovered={hovered}
                  onPick={setPicked}
                  onHover={setHovered}
                  titleOf={(m) => `${labelOf(data, m)}: ${itemName(data, m.item)}${m.engineering ? `, ${data.blueprints[m.engineering.blueprint]?.name ?? m.engineering.blueprint} G${m.engineering.level}` : ""}`}
                />
                <p className="dim tiny">
                  PP power plant · TH thrusters · FSD frame shift drive · LS life support · PD power distributor · SN sensors · FT fuel tank; numbers: optional slots by size; squares: weapons
                  (S M L H); small rings: utilities. Filled: engineered (brightest at the top grade). Modules as of{" "}
                  {ship.loadoutAt ? new Date(ship.loadoutAt).toLocaleString(undefined) : "?"}.
                </p>
              </div>
            ) : null}
            {/*
              The list, and the module's panel beside it when this column has room for both, else under it (a container
              query on the column, not the window: Fable review G7); the ship stays in view (sticky) without covering them.
            */}
            <div className="eng-ship__right">
              <div className="eng-ship__cols">
                <ModuleList
                  data={data}
                  modules={modules}
                  states={states}
                  template={template}
                  ship={ship}
                  picked={picked}
                  hovered={hovered}
                  onPick={setPicked}
                  onHover={setHovered}
                />
                <div className="eng-ship__detail" ref={detailRef}>
                  {pickedModule ? (
                    // Keyed (Fable review K3): another module, or the same slot on another ship, starts with its own blueprint.
                    <ModuleDetail
                      key={`${ship.id}:${pickedModule.slot}:${pickedModule.item}`}
                      data={data}
                      reply={reply}
                      ship={savedPick ? null : ship}
                      module={pickedModule}
                      power={pickedPower}
                      onMaterial={onMaterial}
                      target={steps ? (stepsBySlot(steps).get(pickedModule.slot) ?? null) : undefined}
                      onClose={() => onPicked(null)}
                    />
                  ) : (
                    <p className="dim eng-hint">Pick a module in the list{picture ? " or on the ship" : ""} for its engineering: the grade to take it to, what that takes, and where to go.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** The ship line on top: the picker, how far the ship is, and what to do with it (Fable review E2, E10, E12; §3.4). */
function ShipHead({
  data,
  ships,
  currentId,
  stored,
  ship,
  onShip,
  savedPick,
  onPickBuild,
  mode,
  onMode,
  picture,
  onPicture,
  states,
  template,
  steps,
  canSave,
  onAddMany,
  onShowList,
}: {
  data: EngData;
  ships: EngShip[];
  currentId: number | null;
  /** The carrier a ship is stored on; null for the one flown and any elsewhere. */
  stored: (s: EngShip) => EngCarrierKind | null;
  ship: EngShip | null;
  onShip: (id: number) => void;
  savedPick: SavedBuild | null;
  onPickBuild: (id: string) => void;
  mode: ModulesMode;
  onMode: (m: ModulesMode) => void;
  picture: boolean;
  onPicture: (v: boolean) => void;
  states: Map<string, ModState>;
  /** The EDSY build kept for this ship, when the page counts against it. */
  template: SavedBuild | null;
  /** Its steps against the ship (planSteps), with `template`. */
  steps: readonly PlanStep[] | null;
  canSave: boolean;
  onAddMany: (its: ListItem[], plan?: string) => void;
  onShowList: () => void;
}) {
  const [added, setAdded] = useState<number | null>(null);
  useEffect(() => setAdded(null), [ship?.id]);
  const builds = useSavedBuilds();
  const carrier = ship && !savedPick ? stored(ship) : null;
  const modules = ship?.modules ?? null;
  const all = [...states.values()];
  const engineerable = all.filter((s) => s.kind !== "never").length;
  const engineered = all.filter((s) => s.kind !== "never" && s.kind !== "none").length;
  const below = all.filter((s) => s.kind === "ready" || s.kind === "locked" || s.kind === "short").length;
  const ready = all.filter((s) => s.kind === "ready").length;
  // Each module's own line (owner 2026-12-15): pressed again, or beside an EDSY build of this ship, a module is one line.
  // Against a kept build: the build's open steps, the same lines "Paste an EDSY build" adds (its plan key).
  const left = ship && !savedPick
    ? template
      ? planListItems(data, steps ?? [], template.planKey, ship)
      : (modules ?? []).flatMap((m) => {
          const it = leftItem(data, states.get(m.slot) ?? { kind: "never" });
          return it ? [tiedTo(it, ship, m)] : [];
        })
    : [];
  const tc = template ? templateCounts(states, template.build) : null;
  return (
    <div className="eng-shiphead">
      {ships.length || builds.length ? (
        // Your ships, then the saved builds (owner 2026-12-20: "choose it from the drop down saved as shipType (Ship Name) - EDSY").
        <label className="eng-shippick">
          <span className="dim tiny">Ship</span>
          <select
            value={savedPick ? `build:${savedPick.id}` : ship ? `ship:${ship.id}` : ""}
            onChange={(e) => {
              const [kind, id] = [e.target.value.slice(0, e.target.value.indexOf(":")), e.target.value.slice(e.target.value.indexOf(":") + 1)];
              if (kind === "build") onPickBuild(id);
              else onShip(Number(id));
            }}
          >
            <optgroup label="Your ships">
              {ships.map((s) => (
                <option key={s.id} value={`ship:${s.id}`}>
                  {`${shipOption(s, stored(s))}${s.id === currentId ? " (flying)" : s.inTransit ? " (in transit)" : s.system ? ` · ${s.system}` : ""}${s.modules ? "" : " — not boarded yet"}`}
                </option>
              ))}
            </optgroup>
            {builds.length ? (
              <optgroup label="Saved builds">
                {builds.map((b) => (
                  <option key={b.id} value={`build:${b.id}`}>
                    {buildLabel(b)}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
          {carrier ? <CarrierBadge kind={carrier} /> : null}
        </label>
      ) : null}
      {modules && mode === "ship" ? (
        tc && template ? (
          <span
            className="eng-shiphead__sum"
            title={`Counted against the EDSY build kept for this ship: left = below the build's grade, another module to fit, or its experimental effect. ${READY_TITLE}`}
          >
            {tc.asBuild} of {tc.engineered} as the build · {tc.left} left{tc.differ ? <span className="eng-shiphead__flag"> · ⚠ {tc.differ} engineered otherwise</span> : null} ·{" "}
            <strong>{tc.ready} ready now</strong>
          </span>
        ) : (
          <span className="eng-shiphead__sum" title={`Below top grade: an engineered module whose blueprint goes higher, or whose grade is not done. ${READY_TITLE}`}>
            {engineered} of {engineerable} engineered · {below} below top grade · <strong>{ready} ready now</strong>
          </span>
        )
      ) : null}
      {modules && mode === "ship" && !savedPick && left.length ? (
        added != null ? (
          <span className="dim tiny" role="status">
            Added {added}.{" "}
            <button type="button" className="eng-link" onClick={onShowList}>
              Open the shopping list
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            disabled={!canSave}
            title={
              template
                ? "What the build still takes, one line a module: its grades and experimental effects. Pressed again later, it replaces these lines with what is left then; a line also follows the module's rolls by itself and goes when it is done."
                : "Every engineered module below its top grade, to the top of its blueprint, one line a module. Pressed again later, it replaces these lines with what is left then; a line also follows the module's rolls by itself and goes when it is done."
            }
            onClick={() => {
              onAddMany(left, template ? template.planKey : `ship:${ship!.id}`);
              setAdded(left.length);
            }}
          >
            Add what is left to the list ({left.length})
          </button>
        )
      ) : null}
      <span className="eng-shiphead__btns">
        {mode !== "ship" ? (
          <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={() => onMode("ship")}>
            {savedPick ? "Back to the build" : "Back to the ship"}
          </button>
        ) : null}
        {mode !== "compare" && modules ? (
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" title="Beside another ship or saved build of the same type" onClick={() => onMode("compare")}>
            Compare
          </button>
        ) : null}
        {mode !== "edit" && modules ? (
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            title="Change blueprints, grades, experimentals and modules and see the numbers change; save it as a build or a ship's target"
            onClick={() => onMode("edit")}
          >
            Edit
          </button>
        ) : null}
        {mode !== "plan" ? (
          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => onMode("plan")}>
            Paste an EDSY build
          </button>
        ) : null}
        {mode === "ship" && modules ? (
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" aria-pressed={picture} onClick={() => onPicture(!picture)}>
            {picture ? "Hide picture" : "Show picture"}
          </button>
        ) : null}
        {savedPick ? <BuildExport key={savedPick.id} data={data} saved={savedPick} /> : ship && modules ? <ShipExport shipId={ship.id} /> : null}
      </span>
      {savedPick && mode === "ship" ? <SavedLine saved={savedPick} ships={ships} /> : null}
      {template && ship && mode === "ship" ? (
        <span className="eng-shiphead__build dim tiny">
          Against its target build “{template.build.name || shipTypeName(template.build.ship)}” ({template.source}), on this device ·{" "}
          <button type="button" className="eng-link" title="Open the target build in the drop-down" onClick={() => onPickBuild(template.id)}>
            show it
          </button>{" "}
          ·{" "}
          <button type="button" className="eng-link" onClick={() => onMode("plan")}>
            paste another
          </button>{" "}
          ·{" "}
          <button
            type="button"
            className="eng-link"
            title="No target for this ship: the page counts to each blueprint's top grade again (the build stays saved)"
            onClick={() => removeShipBuild(ship.id)}
          >
            no target
          </button>
        </span>
      ) : null}
    </div>
  );
}

/** A saved build's line under the ship line: where it came from, which ship it is the target of, delete. */
function SavedLine({ saved, ships }: { saved: SavedBuild; ships: EngShip[] }) {
  const confirm = useConfirm();
  const same = ships.filter((s) => s.modules && s.type.toLowerCase() === saved.build.ship);
  const targets = targetShips(saved.id);
  const tgt = same.find((s) => targets.includes(s.id)) ?? null;
  return (
    <span className="eng-shiphead__build dim tiny">
      Saved build, from {saved.source}, {new Date(saved.savedAt).toLocaleString(undefined)} ·{" "}
      {same.length ? (
        <label>
          target for{" "}
          <select
            value={tgt?.id ?? ""}
            onChange={(e) => {
              for (const s of targets) setTarget(s, null);
              if (e.target.value !== "") setTarget(Number(e.target.value), saved.id);
            }}
            aria-label="Target for which ship"
          >
            <option value="">no ship</option>
            {same.map((s) => (
              <option key={s.id} value={s.id}>
                {shipWords(s)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        `you own no ${shipTypeName(saved.build.ship)}`
      )}{" "}
      ·{" "}
      <button
        type="button"
        className="eng-link"
        onClick={() => {
          void confirm({
            title: "Delete this saved build?",
            message: `“${buildLabel(saved)}”, from this device.`,
            confirmLabel: "Delete",
            tone: "danger",
          }).then((yes) => {
            if (yes) deleteBuild(saved.id);
          });
        }}
      >
        delete
      </button>
    </span>
  );
}

type Filter = "all" | "ready" | "below";

function ModuleList({
  data,
  modules,
  states,
  template,
  ship,
  picked,
  hovered,
  onPick,
  onHover,
}: {
  data: EngData;
  modules: EngModule[];
  states: Map<string, ModState>;
  template: SavedBuild | null;
  ship: EngShip;
  picked: string | null;
  hovered: string | null;
  onPick: (s: string) => void;
  onHover: (s: string | null) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const kindOf = (m: EngModule) => states.get(m.slot)?.kind ?? "never";
  const below = (m: EngModule) => (template ? isLeft(states.get(m.slot) ?? { kind: "never" }) : kindOf(m) === "ready" || kindOf(m) === "locked" || kindOf(m) === "short");
  const keep = (m: EngModule) => filter === "all" || (filter === "ready" ? kindOf(m) === "ready" : below(m));
  const count = (f: Filter) => modules.filter((m) => f === "all" || (f === "ready" ? kindOf(m) === "ready" : below(m))).length;
  const rows = modules.filter(keep).map((m) => ({ m }));
  return (
    <div className="eng-modlist" onMouseLeave={() => onHover(null)}>
      <div className="eng-subbar eng-subbar--tight" role="radiogroup" aria-label="Show">
        {(
          [
            ["all", "All"],
            ["ready", "Ready now"],
            ["below", template ? "Left for the build" : "Below top grade"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={filter === k}
            className={`fdb-chip${filter === k ? " fdb-chip--on" : ""}`}
            onClick={() => setFilter(k)}
            title={k === "ready" ? READY_TITLE : undefined}
          >
            {label} ({count(k)})
          </button>
        ))}
      </div>
      {!rows.length ? (
        <p className="dim tiny">
          {filter === "ready"
            ? "Nothing to roll now: every next step is short of a material or waits on an engineer."
            : template
              ? "Every module is as the build."
              : "Every engineered module is at its top grade."}
        </p>
      ) : null}
      {MODULE_GROUPS.map((g) => {
        const list = rows.filter((r) => moduleGroup(r.m) === g);
        if (!list.length) return null;
        return (
          <section key={g}>
            <h4 className="eng-h4">{GROUP_TITLE[g]}</h4>
            <ul>
              {list.map(({ m }) => {
                const e = m.engineering;
                const st = states.get(m.slot) ?? ({ kind: "never" } as ModState);
                return (
                  <li key={m.slot}>
                    <button
                      type="button"
                      className={`eng-modrow eng-modrow--ship${picked === m.slot ? " is-picked" : ""}${hovered === m.slot ? " is-hover" : ""}${e ? " is-eng" : ""}`}
                      aria-pressed={picked === m.slot}
                      onClick={() => onPick(m.slot)}
                      onMouseEnter={() => onHover(m.slot)}
                      onFocus={() => onHover(m.slot)}
                    >
                      <span className="eng-modrow__name">{labelOf(data, m)}</span>
                      <span className="eng-modrow__eng">
                        {e ? (
                          <>
                            {data.blueprints[e.blueprint]?.name ?? e.blueprint}
                            <GradePips grade={e.level} />
                            {e.effectName || (e.effect && data.effects[e.effect]?.name) ? <span className="eng-modrow__fx">{e.effectName ?? data.effects[e.effect!]?.name}</span> : null}
                          </>
                        ) : null}
                      </span>
                      <span
                        className={`eng-modrow__state is-${st.kind}${isFlagged(st) ? " is-flag" : ""}`}
                        title={
                          isFlagged(st)
                            ? "Engineered otherwise than the build: another blueprint or another experimental is on it now, and comes off for the build's."
                            : st.kind === "short" && st.shared
                              ? "Held for this one alone, but the ready modules above it use some of the same materials first: “Ready now” counts only what you can roll together."
                              : undefined
                        }
                      >
                        {stateText(st)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {template ? <BuildOnlyFits data={data} template={template} ship={ship} modules={modules} /> : null}
    </div>
  );
}

/** The build's modules for slots that are empty on this ship: no row in the list stands for them. */
function BuildOnlyFits({ data, template, ship, modules }: { data: EngData; template: SavedBuild; ship: EngShip; modules: EngModule[] }) {
  const fitted = new Set(modules.map((m) => m.slot));
  const empty = planFits(data, template.build, ship).filter((f) => !fitted.has(f.slot));
  if (!empty.length) return null;
  return <p className="dim tiny">The build also fits, in slots empty here: {empty.map((f) => f.name).join(", ")}.</p>;
}

export function ModuleDetail({
  data,
  reply,
  ship = null,
  module: m,
  onMaterial,
  target,
  power = null,
  onClose,
}: {
  data: EngData;
  reply: EngReply;
  /** The ship the module is fitted to: its list items are that module's lines (owner 2026-12-15). */
  ship?: EngShip | null;
  module: EngModule;
  onMaterial: (sym: string) => void;
  /** The kept build's step for this slot (buildTemplate.ts): null where the build leaves it plain; undefined: no build. */
  target?: PlanStep | null;
  /** What it draws and its priority; null when it draws nothing. */
  power?: PowerUse | null;
  /** Closes the panel (Nimblor 2026-12-19: "an option to close the Detail window"). */
  onClose?: () => void;
}) {
  const at = ship ? { ship, module: m } : null;
  const mtype = typeOfItem(data, m.item);
  const t = mtype ? data.moduleTypes[mtype] : undefined;
  const e = m.engineering;
  const [bp, setBp] = useState<string | null>(e?.blueprint ?? t?.blueprints[0] ?? null);
  const label = labelOf(data, m);
  const better = e?.modifiers.filter((x) => x.value != null && x.original && (x.lessIsGood ? x.value < x.original : x.value > x.original)).length ?? 0;
  return (
    <section className="eng-detail" aria-label={`${label}: engineering`}>
      <header className="eng-detail__head">
        <h3>{label}</h3>
        <span className="dim">{itemName(data, m.item)}</span>
        {onClose ? (
          <button type="button" className="eng-detail__close" aria-label="Close the module's panel" title="Close" onClick={onClose}>
            ×
          </button>
        ) : null}
      </header>
      {power ? (
        <p className="dim tiny">
          Draws {power.mw.toFixed(2)} MW{power.deployedOnly ? " with the hardpoints out" : ""} · power priority {power.priority}
          {power.on ? "" : " · switched off"}
        </p>
      ) : null}
      {target !== undefined ? (
        <p className="eng-detail__build tiny">
          {target
            ? `The build: ${target.blueprintName} G${target.to}${target.effectName ? ` + ${target.effectName}` : ""}${target.fitFirst ? ` on ${target.name} (fit it first)` : ""}.`
            : "The build leaves this module plain."}
        </p>
      ) : null}
      {e ? (
        <div className="eng-now">
          <p>
            <strong>{data.blueprints[e.blueprint]?.name ?? e.blueprint}</strong> <GradePips grade={e.level} /> grade {e.level}
            {e.quality < 1 ? `, ${Math.round(e.quality * 100)} % done` : ", done"}
            {e.engineer ? ` · by ${e.engineer}` : ""}
            {isPreEngineered(data, m) ? (
              <span className="eng-badge is-mid" title="Bought engineered (technology broker, Powerplay or a reward): no engineer rolled it">
                pre-engineered
              </span>
            ) : null}
            {e.effect ? <> · experimental: {e.effectName ?? data.effects[e.effect]?.name ?? e.effect}</> : null}
          </p>
          {e.modifiers.length ? (
            <details className="eng-modsbox">
              <summary>
                What it changed: {e.modifiers.length} values, {better} better, {e.modifiers.length - better} worse or the same
              </summary>
              <table className="eng-mods">
                <thead>
                  <tr>
                    <th>Value</th>
                    <th>Now</th>
                    <th>Original</th>
                    <th>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {e.modifiers.map((x) => {
                    const ch = x.value != null && x.original ? (x.value - x.original) / Math.abs(x.original) : null;
                    const good = ch == null ? null : x.lessIsGood ? ch < 0 : ch > 0;
                    return (
                      <tr key={x.label}>
                        <td>{words(x.label)}</td>
                        <td>{x.text ?? fmtNum(x.value)}</td>
                        <td>{fmtNum(x.original)}</td>
                        <td className={good == null ? "" : good ? "is-good" : "is-bad"}>{ch == null ? "" : `${ch > 0 ? "+" : ""}${(ch * 100).toFixed(1)} %`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </details>
          ) : null}
        </div>
      ) : (
        <p className="dim">Not engineered.</p>
      )}
      {!t || !t.blueprints.length ? (
        <p className="dim">This module takes no engineering.</p>
      ) : (
        <>
          <div className="eng-bpline">
            <label>
              <span className="dim tiny">Blueprint</span>{" "}
              <select value={bp ?? ""} onChange={(ev) => setBp(ev.target.value)}>
                {t.blueprints.map((b) => (
                  <option key={b} value={b}>
                    {data.blueprints[b]?.name ?? b}
                    {e?.blueprint === b ? " ● fitted" : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {bp ? (
            <BlueprintPanel
              key={bp}
              data={data}
              reply={reply}
              mtype={mtype!}
              blueprint={bp}
              fromGrade={e?.blueprint === bp ? e.level : 0}
              quality={e?.blueprint === bp ? e.quality : 1}
              at={at}
              onMaterial={onMaterial}
            />
          ) : null}
          <Effects data={data} reply={reply} mtype={mtype!} fitted={e?.effect ?? null} at={at} onMaterial={onMaterial} />
        </>
      )}
    </section>
  );
}

/** The fitted module a panel is for: its list items are that module's lines (listLines.ts tiedTo). */
type ModuleAt = { ship: EngShip; module: EngModule } | null;

/** Experimental effects one line each, the fitted one first and marked; materials when a line is opened (Fable review E8). */
function Effects({
  data,
  reply,
  mtype,
  fitted,
  at = null,
  onMaterial,
}: {
  data: EngData;
  reply: EngReply;
  mtype: string;
  fitted: string | null;
  at?: ModuleAt;
  onMaterial: (sym: string) => void;
}) {
  const t = data.moduleTypes[mtype];
  if (!t?.effects.length) return null;
  const list = [...t.effects].sort((a, b) => Number(b === fitted) - Number(a === fitted));
  return (
    <>
      <h4 className="eng-h4">Experimental effects</h4>
      <ul className="eng-fx">
        {list.map((f) => {
          const fx = data.effects[f]!;
          const cov = coverage(reply, fx.mats);
          const shortN = Object.keys(cov.short).length;
          const fxItem: ListItem = { kind: "effect", ref: f, mtype, qty: 1, label: `${fx.name} (${t.name})` };
          return (
            <li key={f} className={f === fitted ? "is-fitted" : ""}>
              <Expander
                head={
                  <>
                    <strong title={fx.note}>{fx.name}</strong>
                    {f === fitted ? <span className="eng-badge is-ok">fitted ✓</span> : null}
                    <span className="eng-fx__can" title={cov.times ? `What you hold covers ${cov.times} applications` : "Materials short for one application"}>
                      {cov.times ? `you can apply it ${cov.times}×` : `short ${shortN} material${shortN === 1 ? "" : "s"}`}
                    </span>
                    <ListToggle item={at ? tiedTo(fxItem, at.ship, at.module) : fxItem} />
                  </>
                }
              >
                {fx.note ? <p className="dim tiny">{fx.note}</p> : null}
                <Ingredients data={data} reply={reply} need={fx.mats} onPick={onMaterial} />
              </Expander>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function BlueprintPanel({
  data,
  reply,
  mtype,
  blueprint,
  fromGrade,
  quality = 1,
  at = null,
  onMaterial,
}: {
  data: EngData;
  reply: EngReply;
  mtype: string;
  blueprint: string;
  fromGrade: number;
  /** How far the fitted grade is done (0–1): the rest of it is counted first. */
  quality?: number;
  /** The fitted module the panel is for, if any: "Add to shopping list" makes that module's line. */
  at?: ModuleAt;
  onMaterial: (sym: string) => void;
}) {
  const b = data.blueprints[blueprint];
  const max = b?.grades.length ?? 0;
  const list = useListApi();
  // A module whose line is on the list for this blueprint opens at that line's grade, so the panel says "On the list ✓"
  // for what the list holds (owner 2026-12-15).
  const [to, setTo] = useState(() => {
    const line = at ? list?.items.find((x) => x.kind === "blueprint" && x.ship === at.ship.id && x.slot === at.module.slot && x.ref === blueprint) : undefined;
    return Math.min(max, Math.max(line?.to ?? fromGrade + 1, 1));
  });
  const offers = useMemo(() => offersFor(data, reply, mtype, blueprint), [data, reply, mtype, blueprint]);
  if (!b) return null;
  // A fitted grade not yet done (G5 at 40 %) still takes rolls: it can be picked to finish it (Fable review K5).
  const rest = fromGrade > 0 && quality < 1;
  // Never a grade already done: after a roll lands the panel moves on with it (it stayed on a disabled "G4 (done)";
  // Fable review 2026-12-15, by the reader).
  const target = Math.min(max, Math.max(to, rest ? fromGrade : fromGrade + 1));
  const open = target > fromGrade || (rest && target === fromGrade);
  const plan = blueprintRolls(data, reply, mtype, blueprint, fromGrade, target, quality);
  const note = data.moduleTypes[mtype]?.notes?.[blueprint];
  // The ★ is the engineer the rolls above are counted at (Fable review G2).
  const go = plan.engineer;
  if (note?.kind === "pre")
    return (
      <div className="eng-bp">
        <p className="eng-bpnote">{note.note}</p>
      </div>
    );
  const base: ListItem = {
    kind: "blueprint",
    ref: blueprint,
    mtype,
    from: fromGrade,
    to: target,
    ...(rest ? { quality } : {}),
    qty: 1,
    label: blueprintLabel(data, blueprint, mtype, fromGrade, target),
  };
  const item = at ? tiedTo(base, at.ship, at.module) : base;
  const unknown = plan.rolls.filter((r) => !r.known).map((r) => `G${r.grade}`);
  return (
    <div className="eng-bp">
      {note ? (
        <p className={`eng-bpnote is-${note.kind}`}>
          {note.note}
          {note.inferred ? " Engineers inferred from the module type's usual ones." : ""}
          {mercUnpriced(data, mtype, blueprint) ? ` ${MERC_WIP}: how many coins this one takes is not published yet. They are not counted below; the engineer's screen shows them.` : ""}
        </p>
      ) : null}
      {/* One sentence (Fable review E6): the grade picked is what the list gets. */}
      <div className="eng-take">
        {fromGrade >= max && !rest ? (
          <span className="dim">At its top grade, done.</span>
        ) : (
          <>
            <label>
              Take it to{" "}
              <select value={target} onChange={(ev) => setTo(Number(ev.target.value))} aria-label="Up to grade">
                {b.grades.map((_, i) => {
                  const g = i + 1;
                  const done = g < fromGrade || (g === fromGrade && !rest);
                  return (
                    <option key={g} value={g} disabled={done}>
                      {g === fromGrade && rest ? `G${g} (finish it, ${Math.round(quality * 100)} % done)` : `G${g}${done ? " (done)" : ""}`}
                    </option>
                  );
                })}
              </select>
            </label>
            <ListToggle item={item} disabled={!open} />
          </>
        )}
      </div>
      {open ? (
        <>
          <p className="dim tiny">
            Rolls: {plan.rolls.map((r) => `G${r.grade} × ${r.rolls}${r.known ? "" : "?"}`).join(", ")}
            {unknown.length
              ? ` — ? (${unknown.join(", ")}): no engineer you unlocked rolls it yet, so it is counted at 5, the most a grade takes.`
              : ` — at ${[...new Set(plan.rolls.map((r) => r.engineer))].join(" / ")}'s rank (5 rolls at the grade's own rank, one fewer per rank above).`}
          </p>
          <Ingredients data={data} reply={reply} need={plan.need} onPick={onMaterial} />
        </>
      ) : null}
      <h4 className="eng-h4">Engineers</h4>
      {offers.length ? (
        <>
          <p className="dim tiny">
            {go
              ? `★ The one to fly to for G${target}: ${go.name}, the nearest you unlocked who rolls it.`
              : `None you unlocked rolls G${target} at your rank with them yet: a rank rises by rolling lower grades there; what unlocks the others is under their names.`}
          </p>
          {/* eng-engs--offers: each engineer on two lines on a phone (Fable review G6; engineering.css). */}
          <table className="eng-engs eng-engs--offers">
            <tbody>
              {offers.map((o) => (
                <tr key={o.name} className={`${o.maxGrade < target ? "is-dim" : ""}${go?.name === o.name ? " is-pick" : ""}`}>
                  <td>
                    {go?.name === o.name ? <span className="eng-star" aria-label="Fly here">★ </span> : null}
                    {o.name}
                    {o.progress !== "Unlocked" && unlockText(data, o.name) ? <div className="dim tiny">To unlock: {unlockText(data, o.name)}</div> : null}
                  </td>
                  <td>up to G{o.maxGrade}</td>
                  <td>
                    <UnlockBadge progress={o.progress} rank={o.rank} />
                  </td>
                  <td className="dim">
                    {o.base}, {o.system} {o.system ? <CopySystemButton system={o.system} /> : null}
                  </td>
                  <td className="eng-num">{fmtLy(o.distance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <p className="dim tiny">No engineer known for this one in the data.</p>
      )}
    </div>
  );
}

/** An engineer's unlock steps in words: the items, an "any of" total, and the steps no item covers. */
export function unlockText(data: EngData, name: string): string | null {
  const u = data.engineerUnlocks[name];
  if (!u) return null;
  if (u.note) return u.note;
  const items = Object.entries(u.ingredients).map(([k, n]) => `${n} ${nameOf(data, k)}`);
  return items.length ? items.join(", ") : null;
}

const TYPE_GROUPS: [string, string][] = [
  ["c", "Core"],
  ["i", "Optional internals"],
  ["h", "Hardpoints"],
  ["u", "Utility mounts"],
];

/** Every module type's blueprints: a filter over the types, grouped as a ship's modules are (Fable review E4). */
function TypeBrowser({ data, reply, onMaterial }: { data: EngData; reply: EngReply; onMaterial: (sym: string) => void }) {
  const types = useMemo(
    () =>
      Object.entries(data.moduleTypes)
        .filter(([, t]) => t.blueprints.length)
        .sort((a, b) => a[1].name.localeCompare(b[1].name)),
    [data],
  );
  const [q, setQ] = useState("");
  const [mt, setMt] = useState<string>(types[0]?.[0] ?? "");
  const [bp, setBp] = useState<string | null>(null);
  const t = data.moduleTypes[mt];
  const pick = bp && t?.blueprints.includes(bp) ? bp : (t?.blueprints[0] ?? null);
  const needle = q.trim().toLowerCase();
  // Name, short names (fsd, afmu…) and blueprint names (engSearch): the placeholder's "fsd" matched nothing by name.
  const shown = types.filter(([k]) => moduleTypeMatches(data, k, needle));
  return (
    <div className="eng-types">
      <div className="eng-types__list">
        <input
          type="search"
          className="eng-types__filter"
          placeholder="Filter: fsd, shield, overcharged…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Filter module types by name or blueprint"
        />
        {TYPE_GROUPS.map(([g, title]) => {
          const list = shown.filter(([k]) => k[0] === g);
          if (!list.length) return null;
          return (
            <section key={g}>
              <h4 className="eng-h4">{title}</h4>
              <ul aria-label={title}>
                {list.map(([k, x]) => (
                  <li key={k}>
                    <button type="button" className={`eng-modrow${mt === k ? " is-picked" : ""}`} onClick={() => setMt(k)}>
                      {x.name}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {!shown.length ? <p className="dim tiny">No module type matches.</p> : null}
      </div>
      {t ? (
        <section className="eng-detail">
          <h3>{t.name}</h3>
          <div className="eng-bpline">
            <label>
              <span className="dim tiny">Blueprint</span>{" "}
              <select value={pick ?? ""} onChange={(ev) => setBp(ev.target.value)}>
                {t.blueprints.map((b) => (
                  <option key={b} value={b}>
                    {data.blueprints[b]?.name ?? b}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {pick ? <BlueprintPanel key={`${mt}:${pick}`} data={data} reply={reply} mtype={mt} blueprint={pick} fromGrade={0} onMaterial={onMaterial} /> : null}
          <Effects data={data} reply={reply} mtype={mt} fitted={null} onMaterial={onMaterial} />
        </section>
      ) : null}
    </div>
  );
}
