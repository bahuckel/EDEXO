/**
 * The Engineering tab (1.4.7; owner 2026-12-12: "All of the things that can be engineered, upgraded or created ... a
 * new tab that is well structured and visually pleasing"): Modules (every owned ship from above, its modules'
 * engineering, every blueprint, the technology broker modules), Inventory (materials and encoded), Synthesis (the
 * Laboratory, moved here, and every recipe), On foot, and the shopping list. Data: /api/engineering/data once,
 * /api/engineering again when the snapshot's engineeringRev moves.
 */
import { useMemo, useState } from "react";
import { withTransition } from "../motion";
import { ModalHead } from "../ui/ModalHead";
import { useModal, useScreenRole } from "../ui/useModal";
import { usePersistedState } from "../usePersistedState";
import { isThisPc } from "../thisPc";
import { ListContext, listNoSaveWhy, useEngData, useEngState, useShoppingList } from "./useEngineering";
import { buildAsShip, useSavedBuilds } from "./shipBuilds";
import { useShipStatsData, withValues } from "./buildValues";
import { ModulesView, type ModulesMode } from "./ModulesView";
import { InventoryView } from "./InventoryView";
import { SynthesisView } from "./SynthesisView";
import { OnFootView } from "./OnFootView";
import { EngineersView } from "./EngineersView";
import { ShoppingListView } from "./ShoppingListView";
import { liveLine, usePruneDone } from "./listLines";

type EngView = "modules" | "inventory" | "synthesis" | "onfoot" | "engineers" | "list";
const ENG_VIEWS: readonly EngView[] = ["modules", "inventory", "synthesis", "onfoot", "engineers", "list"];
const VIEW_NAME: Record<EngView, string> = {
  modules: "Modules",
  inventory: "Inventory",
  synthesis: "Synthesis",
  onfoot: "On foot",
  engineers: "Engineers",
  list: "Shopping list",
};
const isView = (v: unknown): v is EngView => typeof v === "string" && (ENG_VIEWS as readonly string[]).includes(v);
const isShip = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= -1;
const isMode = (v: unknown): v is ModulesMode => v === "ship" || v === "types" || v === "broker" || v === "plan" || v === "compare" || v === "edit";
const isBuildPick = (v: unknown): v is string | null => v === null || typeof v === "string";
const isBool = (v: unknown): v is boolean => typeof v === "boolean";

export function EngineeringScreen({ rev, onClose }: { rev: number | undefined; onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const { data, error: dataError } = useEngData();
  const { reply, error } = useEngState(rev);
  const thisPc = isThisPc();
  const list = useShoppingList(thisPc);
  // Changed only on this PC, and only once the list there was read (Fable review R3): adds kept in memory looked saved.
  const canSave = thisPc && list.loaded;
  const noSaveWhy = listNoSaveWhy(thisPc, list);
  const [view, setView] = usePersistedState<EngView>("engineering.view", "modules", isView);
  // -1: the ship flown.
  const [shipPick, setShipPick] = usePersistedState<number>("engineering.ship", -1, isShip);
  const [material, setMaterial] = useState<string | null>(null);
  // The module picked in Modules, kept here so that a material's trip to Inventory and back keeps it open.
  const [pickedSlot, setPickedSlot] = useState<string | null>(null);
  const [modulesMode, setModulesMode] = usePersistedState<ModulesMode>("engineering.modulesMode", "ship", isMode);
  const [picture, setPicture] = usePersistedState<boolean>("engineering.picture", true, isBool);
  const listApi = useMemo(() => ({ items: list.items, canSave, why: noSaveWhy, add: list.add, remove: list.remove }), [list.items, canSave, noSaveWhy, list.add, list.remove]);
  // A module's line goes once the module reached it (owner 2026-12-15); the tab's count leaves done ones out (the phone
  // cannot take them off the saved list).
  usePruneDone(list.items, list.save, data, reply, canSave);
  const openCount = useMemo(() => (data && reply ? list.items.filter((it) => !liveLine(data, reply, it).done).length : list.items.length), [data, reply, list.items]);

  const ships = useMemo(() => {
    const all = Object.values(reply?.state.ships ?? {});
    const cur = reply?.state.currentShipId ?? null;
    return all.sort((a, b) => Number(b.id === cur) - Number(a.id === cur) || Number(!!b.modules) - Number(!!a.modules) || a.id - b.id);
  }, [reply]);
  const currentId = reply?.state.currentShipId ?? null;
  const shipId = shipPick === -1 ? currentId : shipPick;
  const ship = ships.find((s) => s.id === shipId) ?? ships.find((s) => s.id === currentId) ?? ships[0] ?? null;
  // A saved build picked in the drop-down instead of a ship (owner 2026-12-20), shown as one.
  const [buildPick, setBuildPick] = usePersistedState<string | null>("engineering.buildPick", null, isBuildPick);
  const library = useSavedBuilds();
  const savedPick = buildPick ? (library.find((b) => b.id === buildPick) ?? null) : null;
  const statsData = useShipStatsData(!!savedPick);
  const shown = useMemo(() => {
    if (!savedPick) return ship;
    const b = buildAsShip(savedPick);
    return data ? { ...b, modules: withValues(data, statsData, b.modules ?? [], false) } : b;
  }, [savedPick, ship, data, statsData]);

  const pickMaterial = (sym: string) => {
    setMaterial(sym);
    setView("inventory");
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={() => withTransition(onClose)}>
      <div ref={dialogRef} className="modal-panel modal-panel--session modal-panel--eng" {...screenRole} aria-labelledby="eng-title" onClick={(e) => e.stopPropagation()}>
        <ModalHead title="Engineering" titleId="eng-title" onClose={onClose} helpTitle="What the Engineering tab shows" help={<EngineeringHelp />} />
        <div className="modal-body modal-body--session modal-body--eng">
          <div className="eng-toolbar">
            <div className="jlog-bar" role="tablist" aria-label="Engineering">
              {ENG_VIEWS.map((v) => (
                <button key={v} type="button" role="tab" aria-selected={view === v} className={`disc-tab${view === v ? " disc-tab--on" : ""}`} onClick={() => setView(v)}>
                  {VIEW_NAME[v]}
                  {v === "list" && openCount ? <span className="eng-count">{openCount}</span> : null}
                </button>
              ))}
            </div>
          </div>
          {/* On every view: each of them can change the list. */}
          {list.saveFailed ? (
            <p className="eng-savefailed" role="alert">
              Your last change to the shopping list was not saved on the PC: it is gone when this window closes.{" "}
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={list.saveAgain}>
                Save again
              </button>
            </p>
          ) : null}
          <ListContext.Provider value={listApi}>
          <div className="eng-body">
            {dataError || (error && !reply) ? (
              <p className="dim">{dataError ?? error}</p>
            ) : !data || !reply ? (
              <p className="dim">Loading…</p>
            ) : view === "modules" ? (
              <ModulesView
                data={data}
                reply={reply}
                ships={ships}
                currentId={currentId}
                ship={shown}
                onShip={(id) => {
                  setBuildPick(null);
                  setShipPick(id === currentId ? -1 : id);
                }}
                savedPick={savedPick}
                onPickBuild={(id) => {
                  setBuildPick(id);
                  setPickedSlot(null);
                }}
                mode={modulesMode}
                onMode={setModulesMode}
                picture={picture}
                onPicture={setPicture}
                canSave={canSave}
                onAddMany={list.addMany}
                onShowList={() => setView("list")}
                onMaterial={pickMaterial}
                picked={pickedSlot}
                onPicked={setPickedSlot}
              />
            ) : view === "inventory" ? (
              <InventoryView data={data} reply={reply} picked={material} onPick={setMaterial} />
            ) : view === "synthesis" ? (
              <SynthesisView data={data} reply={reply} onMaterial={pickMaterial} />
            ) : view === "onfoot" ? (
              <OnFootView data={data} reply={reply} />
            ) : view === "engineers" ? (
              <EngineersView data={data} reply={reply} />
            ) : (
              <ShoppingListView
                data={data}
                reply={reply}
                items={list.items}
                canSave={canSave}
                notice={thisPc && list.failed ? noSaveWhy : null}
                onSave={list.save}
                onMaterial={pickMaterial}
                onPlan={() => {
                  setModulesMode("plan");
                  setView("modules");
                }}
              />
            )}
          </div>
          </ListContext.Provider>
        </div>
      </div>
    </div>
  );
}

function EngineeringHelp() {
  return (
    <>
      <p>
        <strong>Modules</strong>: pick a ship you own; the line on top says how far it is and what is ready now, and every module says where it stands (top grade, ready: you hold
        what its next step takes, or short; materials two modules share count for the one higher in the list, so “ready now” is what you can roll together). A module shows its blueprint and grade, what taking it further takes against what you hold, the engineer to fly to (★) and its experimental
        effects. <em>Paste an EDSY build</em> reads a build from EDSY and lists what is left to do. <em>Every module type</em> lists all blueprints;{" "}
        <em>Technology broker modules</em> the Guardian and human unlocks with the nearest broker of each kind.
      </p>
      <p>
        <strong>Inventory</strong>: your materials by grade against the storage cap, raw and manufactured, and encoded. A material shows what uses it and the nearest trader of its kind.
      </p>
      <p>
        <strong>Synthesis</strong>: the Laboratory (jumponium, AFM refill, Guardian: what you can make and the nearest bodies and sites; a body opens the galaxy map on it) and every synthesis recipe.
      </p>
      <p>
        <strong>On foot</strong>: your suits and weapons, the next grade's materials, the engineers' mods, and your items and data.
      </p>
      <p>
        <strong>Engineers</strong>: <em>By module</em> lists each ship engineer with the modules they work on and the top grade, filtered by kind of module; <em>Unlocks</em> says how
        each one is found, invited and unlocked, in the order the game reveals them, with your standing and the distance.
      </p>
      <p>
        <strong>Shopping list</strong>: add anything with “Add to shopping list”; the list adds up what it all takes, shows what is short and where to get it (a trade from your own surplus, the
        nearest trader, a farm site, bodies near you) and the engineers to fly to. A line added from a fitted module is that module&apos;s: one line a module, it
        follows the rolls that land and goes when the module gets there. Kept on this PC.
      </p>
      <p className="dim tiny">
        From your journals: a ship&apos;s modules as of the last time you flew it, materials from your last login and every change since. Game data from EDSY, coriolis-data, EDDI, FDevIDs and EDEngineer; stations from
        Spansh (NOTICE.md). A trader&apos;s or broker&apos;s kind comes from its station&apos;s economy unless you have used it (✓).
      </p>
    </>
  );
}
