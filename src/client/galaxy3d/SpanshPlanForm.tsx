/**
 * The Spansh drawer's form that has Spansh plan a route (GitHub issue 5, server/spanshPlan.ts): its Neutron plotter or
 * its Galaxy plotter, from where the ship is, with the ship's own numbers filled in. Nothing is sent until the button.
 */
import { useEffect, useState } from "react";
import type { SpanshPlanAsk, SpanshPlanner, SpanshPlanSystem, SpanshShipDTO } from "@shared/dto/spanshRoute";
import { jsonOrNull } from "../http";
import { useSystemSearch, type FoundStop } from "../neutronDrawer/useSystemSearch";
import { MenuCheck, MenuRow } from "./G3dMenu";
import { PickList, type PickOption } from "./PickList";

interface Form {
  planner: SpanshPlanner;
  /** Null: where the ship is. */
  from: SpanshPlanSystem | null;
  to: SpanshPlanSystem | null;
  via: SpanshPlanSystem[];
  /** As typed; empty is the ship's own. */
  range: string;
  boost: 4 | 6 | null;
  cargo: string;
  reserve: string;
  neutrons: boolean;
  injections: "off" | "needed" | "always";
  refuelAll: boolean;
  mainStarsOnly: boolean;
}

/** Kept across openings of the drawer (it unmounts when another opens). The switches start as on Spansh's page. */
let kept: Form = {
  planner: "neutron",
  from: null,
  to: null,
  via: [],
  range: "",
  boost: null,
  cargo: "",
  reserve: "",
  neutrons: true,
  injections: "off",
  refuelAll: true,
  mainStarsOnly: false,
};

const PLANNERS = [
  ["neutron", "Neutron plotter", "Hops from neutron star to neutron star; plot the jumps between them in the game's galaxy map. For trips of 500 ly and more"],
  ["plotter", "Galaxy plotter", "Every single jump, with refuel stops, from your ship's drive, mass, tank and cargo"],
] as const;

const INJECTIONS = [
  ["off", "Off"],
  ["needed", "When needed"],
  ["always", "Always"],
] as const;

/** "62,5" or "62.5" as a number; null for an empty field, NaN for anything else. */
const typed = (text: string): number | null => (text.trim() ? Number(text.trim().replace(",", ".")) : null);

function SystemPick({
  label,
  hint,
  value,
  valueLabel,
  first,
  onPick,
}: {
  label: string;
  hint: string;
  value: string;
  valueLabel?: string;
  /** A row before the search's (the ship); picking it gives null. */
  first?: PickOption;
  onPick: (s: SpanshPlanSystem | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<FoundStop[]>([]);
  useSystemSearch(query, setFound);
  const options = [
    ...(first && !query.trim() ? [first] : []),
    ...found.map((s) => ({ value: s.name, label: s.label ?? s.name })),
  ];
  return (
    <PickList
      label={label}
      hint={hint}
      value={value}
      valueLabel={valueLabel}
      options={options}
      onQuery={setQuery}
      placeholder="Search a system"
      onChange={(name) => {
        const s = found.find((x) => x.name === name);
        if (s) onPick({ name: s.name, ...(s.address ? { address: s.address } : {}) });
        else if (first && name === first.value) onPick(null);
      }}
    />
  );
}

export function SpanshPlanForm({ busy, onAsk }: { busy: boolean; onAsk: (ask: SpanshPlanAsk) => void }) {
  const [form, setForm] = useState<Form>(kept);
  const [ship, setShip] = useState<SpanshShipDTO | null>(null);
  const set = (part: Partial<Form>) => setForm((f) => ({ ...f, ...part }));

  useEffect(() => {
    kept = form;
  }, [form]);
  useEffect(() => {
    let gone = false;
    void fetch("/api/spansh-route/ship")
      .then(jsonOrNull<{ ship: SpanshShipDTO | null }>)
      .then((j) => {
        if (!gone) setShip(j?.ship ?? null);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, []);

  const neutron = form.planner === "neutron";
  const range = typed(form.range);
  const cargo = typed(form.cargo);
  const reserve = typed(form.reserve);
  const boost = form.boost ?? ship?.boost ?? 4;
  // What still keeps the button off, in the order of the form.
  const missing =
    !form.from && !ship?.system
      ? "Your ship's system is not known yet: pick where the route starts."
      : !form.to
        ? "Pick where the route goes."
        : neutron
          ? range == null
            ? ship?.rangeLy
              ? null
              : "Your ship's jump range is not known yet: type it in."
            : range > 0
              ? null
              : "The jump range is a number of light years."
          : !ship?.plotter
            ? "Your ship's drive is not known yet: board it in the game once. The Neutron plotter only needs a jump range."
            : [cargo, reserve].every((v) => v == null || v >= 0)
              ? null
              : "Cargo and fuel to keep are tonnes, 0 or more.";

  const send = () => {
    if (missing || !form.to) return;
    onAsk({
      planner: form.planner,
      from: form.from,
      to: form.to,
      ...(neutron
        ? { via: form.via, rangeLy: range, boost }
        : {
            cargoT: cargo,
            reserveT: reserve,
            neutrons: form.neutrons,
            injections: form.injections,
            refuelAll: form.refuelAll,
            mainStarsOnly: form.mainStarsOnly,
          }),
    });
  };

  return (
    <div data-testid="spansh-plan">
      <div className="g3d-spansh-read" role="group" aria-label="Spansh's planner">
        {PLANNERS.map(([key, label, hint]) => (
          <button
            key={key}
            type="button"
            className={`fdb-chip${form.planner === key ? " fdb-chip--on" : ""}`}
            aria-pressed={form.planner === key}
            title={hint}
            onClick={() => set({ planner: key })}
          >
            {label}
          </button>
        ))}
      </div>
      <SystemPick
        label="From"
        hint="Where the route starts: your ship, or any system by name"
        value={form.from?.name ?? ""}
        valueLabel={form.from?.name ?? "Pick a system"}
        first={ship?.system ? { value: "", label: `Your ship · ${ship.system}` } : undefined}
        onPick={(from) => set({ from })}
      />
      {neutron ? (
        <>
          {form.via.length ? (
            <ol className="g3d-neutron-stops">
              {form.via.map((s, i) => (
                <li key={`${s.name}-${i}`}>
                  <span>{s.name}</span>
                  <span className="g3d-neutron-stops__btns">
                    <button type="button" aria-label={`Remove ${s.name}`} onClick={() => set({ via: form.via.filter((_, k) => k !== i) })}>
                      ×
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          ) : null}
          <SystemPick
            label="Via"
            hint="A system to pass on the way; add as many as you like, in order"
            value=""
            valueLabel="Add a system"
            onPick={(s) => {
              if (s) set({ via: [...form.via, s] });
            }}
          />
        </>
      ) : null}
      <SystemPick label="To" hint="Where the route goes" value={form.to?.name ?? ""} valueLabel={form.to?.name ?? "Pick a system"} onPick={(to) => set({ to })} />
      {neutron ? (
        <>
          <MenuRow label="Jump range (ly)" hint="Without a supercharge. Left empty: your ship's with a full tank and the cargo aboard">
            <input
              className="g3d-input g3d-input--wide g3d-row__val"
              inputMode="decimal"
              value={form.range}
              placeholder={ship?.rangeLy ? `${ship.rangeLy} (your ship)` : "e.g. 62.5"}
              aria-label="Jump range (ly)"
              onChange={(e) => set({ range: e.target.value })}
            />
          </MenuRow>
          <MenuRow label="Supercharge" hint="What a neutron star multiplies the jump range by: ×6 with the Mk II SCO drive, ×4 with every other">
            <select className="g3d-input g3d-input--wide g3d-row__val" value={String(boost)} aria-label="Supercharge" onChange={(e) => set({ boost: e.target.value === "6" ? 6 : 4 })}>
              <option value="4">×4</option>
              <option value="6">×6 (Mk II SCO drive)</option>
            </select>
          </MenuRow>
        </>
      ) : (
        <>
          <MenuRow label="Cargo (t)" hint="Left empty: what is in the hold now. The drive, mass and tank are your ship's, starting with a full tank">
            <input
              className="g3d-input g3d-input--wide g3d-row__val"
              inputMode="decimal"
              value={form.cargo}
              placeholder={ship ? `${ship.cargoT} (aboard)` : "0"}
              aria-label="Cargo (t)"
              onChange={(e) => set({ cargo: e.target.value })}
            />
          </MenuRow>
          <MenuRow label="Fuel to keep (t)" hint="Fuel the route never jumps with">
            <input
              className="g3d-input g3d-input--wide g3d-row__val"
              inputMode="decimal"
              value={form.reserve}
              placeholder="0"
              aria-label="Fuel to keep (t)"
              onChange={(e) => set({ reserve: e.target.value })}
            />
          </MenuRow>
          <MenuRow label="FSD injections" hint="Synthesised jumps: never, only where there is no other way on, or whenever no neutron star is at hand">
            <span className="g3d-row__val">
              {INJECTIONS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`fdb-chip${form.injections === key ? " fdb-chip--on" : ""}`}
                  aria-pressed={form.injections === key}
                  onClick={() => set({ injections: key })}
                >
                  {label}
                </button>
              ))}
            </span>
          </MenuRow>
          <MenuCheck label="Use neutron stars" hint="Supercharge at neutron stars on the way" on={form.neutrons} set={(neutrons) => set({ neutrons })} />
          <MenuCheck
            label="Refuel at every scoopable star"
            hint="Off: only where the tank needs it"
            on={form.refuelAll}
            set={(refuelAll) => set({ refuelAll })}
          />
          <MenuCheck
            label="Main stars only"
            hint="Leaves out neutron and scoopable stars that are not the one you arrive at"
            on={form.mainStarsOnly}
            set={(mainStarsOnly) => set({ mainStarsOnly })}
          />
        </>
      )}
      <button
        type="button"
        className="btn-top-toggle"
        disabled={busy || !!missing}
        title={
          neutron
            ? "Sends the start, the stops, the end and the jump range to Spansh"
            : "Sends the start, the end, and your ship's drive, mass, tank and cargo to Spansh"
        }
        onClick={send}
      >
        Plan on Spansh
      </button>
      {missing ? <p className="g3d-panel__note">{missing}</p> : null}
    </div>
  );
}
