/**
 * One trade route as a card in Compare's language: the money first (fact tiles), then the way (A, the hop, B), then
 * the cargo each way. Opening it shows the arithmetic: the time at his own pace, the market ages, the per-ton figures,
 * and Copy for each system (for the galaxy map).
 */
import { useState, type KeyboardEvent } from "react";
import { ArrowLeftRight, ArrowRight, Copy, Check, TriangleAlert } from "lucide-react";
import { fmtCrExact, fmtCrShort, fmtLs, fmtLy } from "../../shared/format";
import { supercruiseSeconds } from "../../shared/tradeTime";
import { copyText } from "../copyText";
import { commodityName, duration, largestPad, marketAge, profitPerTon, stationKind } from "./traderFormat";
import type { TradeLeg, TradeRoute, TradeStation, TraderPace } from "./traderTypes";

const UNUSUAL =
  "Over three times the galactic average (or under a third of it): may be a real spike, may be gone, may be a bad report. Check before you buy.";

function CopySystem({ name }: { name: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={`tr-copy${done ? " tr-copy--done" : ""}`}
      title={`Copy "${name}" for the galaxy map`}
      onClick={(e) => {
        e.stopPropagation();
        void copyText(name)
          .catch(() => undefined)
          .then(() => {
            setDone(true);
            window.setTimeout(() => setDone(false), 1400);
          });
      }}
    >
      {done ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
      <span className="sr-only">Copy {name}</span>
    </button>
  );
}

function StationBlock({ s, role }: { s: TradeStation; role: "A" | "B" }) {
  const kind = stationKind(s);
  const age = marketAge(s.updated);
  return (
    <div className="tr-st">
      <span className="tr-st__role" aria-hidden="true">
        {role}
      </span>
      <div className="tr-st__body">
        <div className="tr-st__system">
          <span className="tr-st__sysname">{s.system}</span>
          <CopySystem name={s.system} />
        </div>
        <div className="tr-st__name">{s.name}</div>
        <div className="tr-chiprow">
          <span className="sys-chip" title={s.type ?? undefined}>
            {kind.label}
          </span>
          <span className="sys-chip" title="Largest landing pad">
            {largestPad(s.pads)} pad
          </span>
          <span className="sys-chip" title="From the arrival star">
            {s.distLs != null ? fmtLs(s.distLs) : "? Ls"}
          </span>
          <span className={`sys-chip tr-age tr-age--${age.tone}`} title={`Its market as of ${s.updated.slice(0, 16).replace("T", " ")} UTC`}>
            {age.text}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * One way's cargo as a row he can read at a glance beside the game (owner 2026-12-18: the goods were hard to see): the
 * goods big, then where to buy and sell and for how much, each figure under its own label.
 */
function LegLine({ leg, dir }: { leg: TradeLeg | null | undefined; dir: "out" | "back" }) {
  const [buyAt, sellAt] = dir === "out" ? ["A", "B"] : ["B", "A"];
  const label = `${buyAt} → ${sellAt}`;
  if (!leg)
    return (
      <div className="tr-leg tr-leg--empty">
        <span className="tr-leg__dir">{label}</span>
        <span className="tr-dim">{dir === "out" ? "Fly empty" : `Fly back empty: nothing at B sells for more at A`}</span>
      </div>
    );
  return (
    <div className={`tr-leg${leg.unusual ? " tr-leg--unusual" : ""}`}>
      <span className="tr-leg__dir" title={`Buy at ${buyAt}, sell at ${sellAt}`}>
        {label}
      </span>
      <div className="tr-leg__what">
        <span className="tr-leg__k">Cargo</span>
        <span className="tr-leg__goods">
          <span className="tr-leg__tons">{leg.qty.toLocaleString("en-US")} t</span>
          <span className="tr-leg__name">{commodityName(leg.commodity)}</span>
          {leg.unusual ? (
            <span className="sys-chip tr-chip--danger" title={UNUSUAL}>
              <TriangleAlert size={11} aria-hidden="true" /> unusual
            </span>
          ) : null}
        </span>
      </div>
      <div className="tr-leg__cell tr-leg__cell--buy">
        <span className="tr-leg__k">Buy at {buyAt}</span>
        <span className="tr-leg__v">{fmtCrExact(leg.buy)}</span>
      </div>
      <div className="tr-leg__cell tr-leg__cell--sell">
        <span className="tr-leg__k">Sell at {sellAt}</span>
        <span className="tr-leg__v">{fmtCrExact(leg.sell)}</span>
      </div>
      <div className="tr-leg__cell tr-leg__cell--unit" title={`${fmtCrExact(leg.unitProfit)} a ton`}>
        <span className="tr-leg__k">A ton</span>
        <span className="tr-leg__v">+{fmtCrShort(leg.unitProfit)}</span>
      </div>
      <div className="tr-leg__cell tr-leg__cell--sum" title={fmtCrExact(leg.profit)}>
        <span className="tr-leg__k">Profit</span>
        <span className="tr-leg__v">+{fmtCrShort(leg.profit)}</span>
      </div>
    </div>
  );
}

/** How the time was reached: his pace, leg by leg. */
function TimeBreakdown({ r, pace, round, rangeLy }: { r: TradeRoute; pace: TraderPace | null; round: boolean; rangeLy: number | null }) {
  if (!pace)
    return (
      <p className="tr-dim tr-small">
        No pace yet: fly one round trip (buy at A, sell at B, dock at A again) and every route gets its time and profit per
        hour at your speed.
      </p>
    );
  const leg = (to: TradeStation, label: string) => (
    <li>
      <span>{label}</span>
      <span className="tr-num">
        {r.jumps != null && pace.secondsPerJump != null ? `${r.jumps} × ${Math.round(pace.secondsPerJump)} s jumps + ` : ""}
        {duration(supercruiseSeconds(to.distLs))} supercruise + {duration(pace.stopSeconds)} at the station
      </span>
    </li>
  );
  return (
    <ul className="tr-breakdown">
      {leg(r.to, "A → B")}
      {round ? leg(r.from, "B → A") : null}
      <li className="tr-breakdown__sum">
        <span>{rangeLy ? `Jumps at ${fmtLy(rangeLy)} laden` : "Jumps"}</span>
        <span className="tr-num">{r.seconds != null ? `≈ ${duration(r.seconds)}` : "—"}</span>
      </li>
    </ul>
  );
}

export function RouteCard({
  r,
  rank,
  round,
  pace,
  rangeLy,
  open,
  onToggle,
}: {
  r: TradeRoute;
  rank: number;
  round: boolean;
  pace: TraderPace | null;
  rangeLy: number | null;
  open: boolean;
  onToggle: () => void;
}) {
  const unusual = !!(r.out?.unusual || r.back?.unusual);
  const oldest = marketAge(Date.parse(r.from.updated) < Date.parse(r.to.updated) ? r.from.updated : r.to.updated);
  const tons = (r.out?.qty ?? 0) + (r.back?.qty ?? 0);
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onToggle();
    }
  };
  return (
    <article
      className={`tr-card${open ? " tr-card--open" : ""}${unusual ? " tr-card--unusual" : ""}`}
      aria-label={`Route ${rank}: ${r.from.system} to ${r.to.system}, ${fmtCrExact(r.profit)} a trip`}
    >
      <div className="tr-card__head" role="button" tabIndex={0} aria-expanded={open} onClick={onToggle} onKeyDown={onKey}>
        <span className="tr-rank">{rank}</span>
        <div className="facts tr-facts">
          <div className="fact tr-fact--money" title={fmtCrExact(r.profit)}>
            <span className="fact-k">
              Profit<span className="tr-k-more">{round ? " a round trip" : " a trip"}</span>
            </span>
            <span className="fact-v">{fmtCrShort(r.profit)}</span>
          </div>
          {/* With his pace: the hour and the time; before his first round trip, what a ton makes and the jumps. */}
          {pace ? (
            <>
              <div className="fact" title={r.perHour != null ? `At your pace: ${fmtCrExact(r.perHour)} an hour` : undefined}>
                <span className="fact-k">Per hour</span>
                <span className="fact-v">{r.perHour != null ? fmtCrShort(r.perHour) : <span className="tr-dim">—</span>}</span>
              </div>
              <div className="fact" title="At your pace">
                <span className="fact-k">Time</span>
                <span className="fact-v">{r.seconds != null ? duration(r.seconds) : <span className="tr-dim">—</span>}</span>
              </div>
            </>
          ) : (
            <>
              <div className="fact" title={fmtCrExact(profitPerTon(r))}>
                <span className="fact-k">A ton</span>
                <span className="fact-v">{fmtCrShort(profitPerTon(r))}</span>
              </div>
              <div className={`fact tr-age--${oldest.tone}`} title="The older of the two markets: prices move when commanders trade">
                <span className="fact-k">Prices</span>
                <span className="fact-v">{oldest.text}</span>
              </div>
            </>
          )}
          <div className="fact" title={r.jumps != null ? `${r.jumps} jump${r.jumps === 1 ? "" : "s"} each way at your laden range` : "Jump range not known yet"}>
            <span className="fact-k">A to B</span>
            <span className="fact-v">
              {fmtLy(r.ly)}
              {r.jumps != null ? <small> · {r.jumps} j</small> : null}
            </span>
          </div>
        </div>
        {unusual ? (
          <span className="sys-chip tr-chip--danger tr-card__flag" title={UNUSUAL}>
            <TriangleAlert size={11} aria-hidden="true" /> unusual price
          </span>
        ) : null}
      </div>

      <div className="tr-path">
        <StationBlock s={r.from} role="A" />
        <div className="tr-hop" aria-label={`${fmtLy(r.ly)} between them`}>
          <span className="tr-hop__line" aria-hidden="true" />
          <span className="tr-hop__icon" aria-hidden="true">
            {round ? <ArrowLeftRight size={16} /> : <ArrowRight size={16} />}
          </span>
          <span className="tr-hop__ly">{fmtLy(r.ly)}</span>
        </div>
        <StationBlock s={r.to} role="B" />
      </div>

      <div className="tr-legs">
        <LegLine leg={r.out} dir="out" />
        {round ? <LegLine leg={r.back} dir="back" /> : null}
      </div>

      {open ? (
        <div className="tr-card__more">
          <div className="tr-more__col">
            <span className="tr-group__title">Time at your pace</span>
            <TimeBreakdown r={r} pace={pace} round={round} rangeLy={rangeLy} />
          </div>
          <div className="tr-more__col">
            <span className="tr-group__title">The money</span>
            <ul className="tr-breakdown">
              <li>
                <span>Cargo carried</span>
                <span className="tr-num">{tons.toLocaleString("en-US")} t</span>
              </li>
              <li>
                <span>Profit a ton, on average</span>
                <span className="tr-num">{fmtCrExact(profitPerTon(r))}</span>
              </li>
              <li>
                <span>Bought for</span>
                <span className="tr-num">{fmtCrExact((r.out ? r.out.buy * r.out.qty : 0) + (r.back ? r.back.buy * r.back.qty : 0))}</span>
              </li>
              <li className="tr-breakdown__sum">
                <span>Profit</span>
                <span className="tr-num">{fmtCrExact(r.profit)}</span>
              </li>
            </ul>
            <p className="tr-dim tr-small">
              The hold, the seller's stock and the buyer's demand, whichever is smallest. Prices move when commanders trade:
              the older the market, the less sure.
            </p>
          </div>
        </div>
      ) : null}
    </article>
  );
}
