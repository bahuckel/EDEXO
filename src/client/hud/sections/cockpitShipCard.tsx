/* ============================================================== Cockpit card: Ship ========= */
/*
  EDEXO's Ship card (sections/cockpitCards.tsx says what the cards are): fuel against the tank, the SYS / ENG / WEP
  pips, the fire group and the status lights the game's own panel shows (mass locked, landing gear, cargo scoop ...),
  from Status.json. Its own file: it also reads the live fuel, which the other cards do not.
*/
import { STATUS_FLAG } from "../../../shared/cockpitCards";
import type { HudSnapshot } from "../types";
import { Card, card, cards, maker } from "./cockpitCards";

const PIP_NAMES = ["SYS", "ENG", "WEP"] as const;

function Pips({ halves }: { halves: number }) {
  return (
    <span className="cc-pips">
      {[0, 1, 2, 3].map((i) => {
        const f = Math.max(0, Math.min(2, halves - i * 2));
        return <i key={i} className={f === 2 ? "is-full" : f === 1 ? "is-half" : ""} />;
      })}
    </span>
  );
}

function ShipCard({ d }: { d: HudSnapshot }) {
  const c = cards(d)!;
  const m = maker(c)!;
  const st = c.status;
  const f = st?.flags ?? 0;
  const has = (bit: number) => (f & bit) !== 0;
  const fuel = d.liveShipFuelRange;
  const main = fuel?.fuelMainT ?? null;
  const cap = c.fuelCapT.main;
  const pct = main != null && cap ? Math.max(0, Math.min(1, main / cap)) : null;
  const lights: { label: string; on: boolean; warn?: boolean }[] = [
    { label: "MASS LOCKED", on: has(STATUS_FLAG.massLocked) },
    { label: "LANDING GEAR", on: has(STATUS_FLAG.gear) },
    { label: "CARGO SCOOP", on: has(STATUS_FLAG.cargoScoop) },
    { label: "HARDPOINTS", on: has(STATUS_FLAG.hardpoints) },
    { label: "LIGHTS", on: has(STATUS_FLAG.lights) },
    { label: "SILENT RUNNING", on: has(STATUS_FLAG.silent), warn: true },
    { label: "FLIGHT ASSIST OFF", on: has(STATUS_FLAG.faOff), warn: true },
  ];
  const alerts = [
    has(STATUS_FLAG.overheating) && "OVERHEATING",
    has(STATUS_FLAG.lowFuel) && "LOW FUEL",
    has(STATUS_FLAG.interdicted) && "INTERDICTION",
    has(STATUS_FLAG.inDanger) && "DANGER",
  ].filter(Boolean) as string[];
  const group = st?.fireGroup != null ? String.fromCharCode(65 + st.fireGroup) : "—";
  return (
    <Card m={m} title="SHIP" right={`FIRE GROUP ${group}`} kind="ship">
      <div className="cc-fuel">
        <span className="cc-k">FUEL</span>
        <span className="cc-bar">
          <i style={{ width: `${Math.round((pct ?? 0) * 100)}%` }} className={pct != null && pct < 0.25 ? "is-low" : ""} />
        </span>
        <span className="cc-v">
          {pct != null ? `${Math.round(pct * 100)}%` : main != null ? `${main.toFixed(1)} t` : "—"}
          {main != null && cap ? <small> {main.toFixed(1)} / {cap} t</small> : null}
        </span>
      </div>
      <div className="cc-pipgrid">
        {PIP_NAMES.map((n, i) => (
          <div key={n} className="cc-pipcol">
            <Pips halves={st?.pips?.[i] ?? 0} />
            <span className="cc-k">{n}</span>
          </div>
        ))}
      </div>
      <ul className="cc-lights">
        {lights.map((l) => (
          <li key={l.label} className={(l.on ? "is-on" : "") + (l.on && l.warn ? " is-warn" : "")}>
            {l.label}
          </li>
        ))}
      </ul>
      {alerts.length ? <div className="cc-alert">{alerts.join(" · ")}</div> : null}
    </Card>
  );
}

export const statuscard = card("Ship card", (d) => <ShipCard d={d} />, ["liveShipFuelRange"]);
