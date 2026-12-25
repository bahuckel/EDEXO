/**
 * The Income tab: earnings by source, and the balances of the commander and the carriers.
 *
 * The income chart is logarithmic, base five: the sources lie up to 845 times apart, so on a plain scale
 * the smallest would be one pixel. A source with nothing keeps its row.
 *
 * A balance is a level: a plain scale, drawn in steps, because the journal states it only at login and a slope would
 * claim a value for every moment of the gap.
 */
import { useState, type PointerEvent } from "react";
import { formatWeeks } from "@shared/carrierUpkeep";
import { fmtCrTick } from "@shared/format";
import { INCOME_CATEGORY_LABEL } from "@shared/incomeCategories";
import { buildLogFiveAxis, logFiveFraction } from "@shared/logFiveAxis";
import type { CarrierAccountDTO, StatisticsDTO, StatsSlice } from "@shared/statisticsWindows";
import { oneOf, usePersistedState } from "../usePersistedState";
import { clockOf, dateOf, fmtHours, whole } from "./measures";
import { Fact, Switch } from "./parts";

/** One row per source, the largest first. */
function IncomeChart({ s, perHour }: { s: StatsSlice; perHour: boolean }) {
  // The same hours for every row: "of the hours you played, this source brought in", not what an hour of trading pays.
  const value = (credits: number) => (perHour ? credits / s.playedHours : credits);
  const axis = buildLogFiveAxis(
    s.income.map((c) => value(c.credits)),
    perHour ? 1_000 : 1_000_000,
  );
  return (
    <div className="stats-chart">
      <div className="stats-chart__grid" aria-hidden="true">
        {axis.ticks.map((t) => (
          <div key={t} className="stats-chart__gridline" style={{ left: `${logFiveFraction(t, axis) * 100}%` }}>
            <span>{fmtCrTick(t)}</span>
          </div>
        ))}
      </div>
      {s.income.map((row) => {
        const v = value(row.credits);
        return (
          <div
            key={row.category}
            className={`stats-row${row.credits === 0 ? " stats-row--empty" : ""}`}
            title={row.events ? `${whole(row.credits)} CR in ${whole(row.events)} ${row.events === 1 ? "sale or payment" : "sales or payments"}` : undefined}
          >
            <span className="stats-row__label">{INCOME_CATEGORY_LABEL[row.category]}</span>
            <span className="stats-row__track">
              <span className={`stats-row__bar stats-bar--${row.category}`} style={{ width: `${logFiveFraction(v, axis) * 100}%` }} />
            </span>
            <span className={`stats-row__value${v < 0 ? " stats-negative" : ""}`}>
              {row.credits === 0 ? "none" : `${fmtCrTick(v)}${perHour ? "/h" : ""}${v < 0 ? " spent" : ""}`}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Round steps of 1, 2 or 5 around the values: three to six lines. */
function levels(lo: number, hi: number): number[] {
  const raw = Math.max(hi - lo, Math.abs(hi) * 0.02, 1) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = p * [1, 2, 5, 10].find((m) => m * p >= raw)!;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; ; v += step) {
    out.push(v);
    if (v >= hi) return out.length > 1 ? out : [...out, v + step];
  }
}

function BalanceChart({ name, points, from, to, none }: { name: string; points: { at: string; credits: number }[]; from: number; to: number; none: string }) {
  const [at, setAt] = useState<number | null>(null);
  const all = points.map((p) => ({ t: Date.parse(p.at), v: p.credits })).filter((p) => p.t <= to);
  const inside = all.filter((p) => p.t >= from);
  if (!inside.length) {
    const last = all.at(-1);
    return (
      <p className="dim stats-note">
        {none}
        {last ? ` The last one before it: ${whole(last.v)} CR on ${dateOf(last.t, { day: "numeric", month: "long", year: "numeric" })}.` : ""}
      </p>
    );
  }
  // The level the period began with holds until its first reading.
  const before = all.filter((p) => p.t < from).at(-1);
  const pts = before ? [{ t: from, v: before.v }, ...inside] : inside;
  const t0 = pts[0]!.t;
  const span = Math.max(1, to - t0);
  const ticks = levels(Math.min(...pts.map((p) => p.v)), Math.max(...pts.map((p) => p.v)));
  const lo = ticks[0]!;
  const range = ticks.at(-1)! - lo;
  const x = (t: number) => ((t - t0) / span) * 100;
  const y = (v: number) => 100 - ((v - lo) / range) * 100;
  const line = pts.map((p, i) => (i === 0 ? `M ${x(p.t)} ${y(p.v)}` : `H ${x(p.t)} V ${y(p.v)}`)).join(" ") + " H 100";
  const here = at != null ? pts[at] : undefined;
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = t0 + ((e.clientX - r.left) / r.width) * span;
    const after = pts.findIndex((p) => p.t > t);
    setAt(Math.max(0, (after < 0 ? pts.length : after) - 1));
  };
  return (
    <div className="stats-balance">
      <div className="stats-balance__plot" onPointerMove={move} onPointerLeave={() => setAt(null)}>
        {ticks.map((t) => (
          <div key={t} className="stats-cols__line" style={{ bottom: `${100 - y(t)}%` }}>
            <span>{fmtCrTick(t)}</span>
          </div>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`${name}: ${fmtCrTick(pts[0]!.v)} to ${fmtCrTick(pts.at(-1)!.v)}`}>
          <path d={line} className="stats-balance__line" vectorEffect="non-scaling-stroke" />
        </svg>
        {here ? (
          <>
            <i className="stats-balance__dot" style={{ left: `${x(here.t)}%`, top: `${y(here.v)}%` }} />
            <div className="stats-tip" style={{ left: `clamp(6rem, ${x(here.t)}%, calc(100% - 6rem))` }}>
              <strong>{whole(here.v)} CR</strong>
              <span>
                {dateOf(here.t, { day: "numeric", month: "short", year: "numeric" })}, {clockOf(here.t)}
              </span>
            </div>
          </>
        ) : null}
      </div>
      <div className="stats-balance__ends dim">
        <span>{dateOf(t0, { day: "numeric", month: "short", year: "numeric" })}</span>
        <span>{dateOf(to, { day: "numeric", month: "short", year: "numeric" })}</span>
      </div>
    </div>
  );
}

/** How a raw `CarrierType` reads to a commander: `FleetCarrier` becomes `Fleet carrier`. */
function carrierTypeLabel(type: string): string {
  const spaced = type.replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
  if (!spaced) return "Carrier";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

/** One carrier: what it holds and how long that lasts. A fleet and a squadron carrier are separate accounts, so a block each. */
function CarrierBlock({ c, from, to }: { c: CarrierAccountDTO; from: number; to: number }) {
  const latest = c.latest;
  const upkeep = c.upkeep;
  if (!latest) return null;
  return (
    <section className="stats-carrier">
      <h4 className="stats-carrier__name">
        {c.name || carrierTypeLabel(c.type)}
        {c.callsign ? <span className="stats-carrier__callsign">{c.callsign}</span> : null}
        {c.type ? <span className="stats-carrier__type">{carrierTypeLabel(c.type)}</span> : null}
      </h4>
      <div className="stats-tiles">
        <span>
          <strong>{fmtCrTick(latest.balance)}</strong> in the carrier
        </span>
        {latest.reserve != null ? (
          <span>
            <strong>{fmtCrTick(latest.reserve)}</strong> reserve target
          </span>
        ) : null}
        <span>
          <strong>{upkeep.perWeek != null ? fmtCrTick(upkeep.perWeek) : "—"}</strong> per week upkeep
        </span>
        <span
          className={upkeep.weeksOfRunway != null && upkeep.weeksOfRunway < 4 ? "stats-negative" : undefined}
        >
          <strong>{upkeep.weeksOfRunway != null ? formatWeeks(upkeep.weeksOfRunway) : "—"}</strong> of runway
        </span>
      </div>
      <BalanceChart
        name={`${c.name || "Carrier"} balance`}
        points={c.balance.map((b) => ({ at: b.at, credits: b.balance }))}
        from={from}
        to={to}
        none="No reading of this carrier in this period."
      />
      <p className="dim stats-note">
        As of <strong>{latest.at.slice(0, 10)}</strong> — the game reports this only when you open the carrier
        management panel.
        {upkeep.perWeek != null ? (
          <>
            {" "}
            Upkeep is measured from this carrier's own balance history — {upkeep.samples}{" "}
            {upkeep.samples === 1 ? "reading pair" : "reading pairs"} over {Math.round(upkeep.daysObserved)}{" "}
            days, with transfers and service changes excluded.
            {upkeep.disagreed ? (
              <>
                {" "}
                <strong>The pairs disagree</strong>, which usually means a service was activated or paused —
                the newest reading is the one to trust.
              </>
            ) : null}
          </>
        ) : (
          <>
            {" "}
            Weekly upkeep needs two readings of this carrier with nothing spent between them. Open its
            management panel now and again and it will appear.
          </>
        )}
        {latest.reserve != null && latest.balance < latest.reserve ? (
          <>
            {" "}
            Its <strong>reserve target</strong> is higher than the balance. That is a savings target set by
            the reserve slider, frozen at whatever the balance was when it was last moved — it is not money
            owed and it is not being spent. The runway above is what matters.
          </>
        ) : null}
      </p>
    </section>
  );
}

export function Income({ d, s, from, to }: { d: StatisticsDTO; s: StatsSlice; from: number; to: number }) {
  const [measure, setMeasure] = usePersistedState<"credits" | "perHour">("statistics.measure", "credits", oneOf("credits", "perHour"));
  const trading = s.income.find((c) => c.category === "trading")!.credits;
  return (
    <>
      <div className="stats-cards">
        <Fact k="Earned" note={trading < 0 ? `and ${fmtCrTick(-trading)} spent on trade goods` : undefined}>
          {fmtCrTick(s.totalCredits)}
        </Fact>
        <Fact k="An hour played" note={`${fmtHours(s.playedHours)} played`}>
          {s.creditsPerHour != null ? fmtCrTick(s.creditsPerHour) : "—"}
        </Fact>
        <Fact k="Sales and payments">{whole(s.income.reduce((t, c) => t + c.events, 0))}</Fact>
      </div>
      <h3 className="stats-h3">
        By source
        <Switch
          label="Show"
          value={s.playedHours >= 0.05 ? measure : "credits"}
          options={[
            ["credits", "Credits"],
            ["perHour", "Per hour played"],
          ]}
          onChange={setMeasure}
        />
      </h3>
      <IncomeChart s={s} perHour={measure === "perHour" && s.playedHours >= 0.05} />
      <p className="dim stats-note">Each line is five times the one before it, so a small source is still a bar you can read.</p>
      <h3 className="stats-h3">Commander balance</h3>
      <BalanceChart name="Commander balance" points={d.commanderBalance} from={from} to={to} none="No balance reading in this period: the journal states it once per login." />
      <h3 className="stats-h3">{d.carriers.length > 1 ? `Carriers (${d.carriers.length})` : "Carrier"}</h3>
      {d.carriers.length === 0 ? (
        <p className="dim stats-note">No carrier reading in your journals. It appears once you open the carrier management panel in game.</p>
      ) : (
        d.carriers.map((c) => <CarrierBlock key={c.carrierId} c={c} from={from} to={to} />)
      )}
    </>
  );
}
