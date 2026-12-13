/**
 * The Engineering tab (1.4.7; owner 2026-12-12: "All of the things that can be engineered, upgraded or created ... a
 * new tab that is well structured and visually pleasing"): Modules (every owned ship from above, its modules'
 * engineering, every blueprint, the technology broker modules), Inventory (materials and encoded), Synthesis (the
 * Laboratory, moved here, and every recipe), On foot, and the shopping list. Data: /api/engineering/data once,
 * /api/engineering again when the snapshot's engineeringRev moves.
 */
import { useEffect, useMemo, useState } from "react";
import { shipTypeName } from "@shared/shipNames";
import { withTransition } from "../motion";
import { ModalHead } from "../ui/ModalHead";
import { useModal, useScreenRole } from "../ui/useModal";
import { usePersistedState } from "../usePersistedState";
import { isThisPc } from "../thisPc";
import { ENG_VIEWS, ENGINEERING_VIEW_EVENT, takeEngineeringView, type EngView } from "../engineeringRequest";
import { useEngData, useEngState, useShoppingList } from "./useEngineering";
import { ModulesView } from "./ModulesView";
import { InventoryView } from "./InventoryView";
import { SynthesisView } from "./SynthesisView";
import { OnFootView } from "./OnFootView";
import { ShoppingListView } from "./ShoppingListView";

const VIEW_NAME: Record<EngView, string> = {
  modules: "Modules",
  inventory: "Inventory",
  synthesis: "Synthesis",
  onfoot: "On foot",
  list: "Shopping list",
};
const isView = (v: unknown): v is EngView => typeof v === "string" && (ENG_VIEWS as readonly string[]).includes(v);
const isShip = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= -1;

export function EngineeringScreen({ rev, onClose }: { rev: number | undefined; onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(true, onClose);
  const screenRole = useScreenRole();
  const { data, error: dataError } = useEngData();
  const { reply, error } = useEngState(rev);
  const canSave = isThisPc();
  const list = useShoppingList(canSave);
  const [view, setView] = usePersistedState<EngView>("engineering.view", "modules", isView);
  // -1: the ship flown.
  const [shipPick, setShipPick] = usePersistedState<number>("engineering.ship", -1, isShip);
  const [material, setMaterial] = useState<string | null>(null);

  useEffect(() => {
    const take = () => {
      const v = takeEngineeringView();
      if (v) setView(v);
    };
    take();
    window.addEventListener(ENGINEERING_VIEW_EVENT, take);
    return () => window.removeEventListener(ENGINEERING_VIEW_EVENT, take);
  }, [setView]);

  const ships = useMemo(() => {
    const all = Object.values(reply?.state.ships ?? {});
    const cur = reply?.state.currentShipId ?? null;
    return all.sort((a, b) => Number(b.id === cur) - Number(a.id === cur) || Number(!!b.modules) - Number(!!a.modules) || a.id - b.id);
  }, [reply]);
  const currentId = reply?.state.currentShipId ?? null;
  const shipId = shipPick === -1 ? currentId : shipPick;
  const ship = ships.find((s) => s.id === shipId) ?? ships.find((s) => s.id === currentId) ?? ships[0] ?? null;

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
                  {v === "list" && list.items.length ? <span className="eng-count">{list.items.length}</span> : null}
                </button>
              ))}
            </div>
            {view === "modules" && ships.length ? (
              <label className="eng-shippick">
                <span className="dim tiny">Ship</span>
                <select value={ship?.id ?? ""} onChange={(e) => setShipPick(Number(e.target.value) === currentId ? -1 : Number(e.target.value))}>
                  {ships.map((s) => (
                    <option key={s.id} value={s.id}>
                      {`${s.name || shipTypeName(s.type)}${s.name ? ` · ${s.typeName ?? shipTypeName(s.type)}` : ""}${s.id === currentId ? " (flying)" : s.inTransit ? " (in transit)" : s.system ? ` · ${s.system}` : ""}${s.modules ? "" : " — not boarded yet"}`}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          <div className="eng-body">
            {dataError || error ? (
              <p className="dim">{dataError ?? error}</p>
            ) : !data || !reply ? (
              <p className="dim">Loading…</p>
            ) : view === "modules" ? (
              <ModulesView data={data} reply={reply} ship={ship} canSave={canSave} onAdd={list.add} onAddMany={list.addMany} onShowList={() => setView("list")} onMaterial={pickMaterial} />
            ) : view === "inventory" ? (
              <InventoryView data={data} reply={reply} picked={material} onPick={setMaterial} />
            ) : view === "synthesis" ? (
              <SynthesisView data={data} reply={reply} canSave={canSave} onAdd={list.add} onMaterial={pickMaterial} />
            ) : view === "onfoot" ? (
              <OnFootView data={data} reply={reply} canSave={canSave} onAdd={list.add} />
            ) : (
              <ShoppingListView data={data} reply={reply} items={list.items} canSave={canSave} onSave={list.save} onMaterial={pickMaterial} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function EngineeringHelp() {
  return (
    <>
      <p>
        <strong>Modules</strong>: pick a ship you own; every module sits where it is on the ship, engineered ones lit with their grade. A module shows its blueprint, grade and modifiers, what the next grades take
        against what you hold, which engineers offer it (unlocked, invited or known, your rank, how far) and its experimental effects. <em>Every module type</em> lists all blueprints;{" "}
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
        <strong>Shopping list</strong>: add anything with “+ List”; the list adds up what it all takes, shows what is short and where to get it (a trade from your own surplus where the trader covers it).
        Kept on this PC.
      </p>
      <p className="dim tiny">
        From your journals: a ship&apos;s modules as of the last time you flew it, materials from your last login and every change since. Game data from EDSY, coriolis-data, EDDI, FDevIDs and EDEngineer; stations from
        Spansh (NOTICE.md). A trader&apos;s or broker&apos;s kind comes from its station&apos;s economy unless you have used it (✓).
      </p>
    </>
  );
}
