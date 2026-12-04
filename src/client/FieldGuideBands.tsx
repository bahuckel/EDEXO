/**
 * The field guide's bands (plan 1.8; split out of FieldGuide.tsx, docs/plan-1.4.5.md §3): each condition's measured
 * band per atmosphere with the body's value marked, and the table of where a species' bodies fall within them.
 */
import { GUIDE_PARAMS, guideParam, type GuideBand, type GuideBands, type GuideWithinRow } from "@shared/fieldGuide";
import { fmtPct } from "@shared/format";
import { useState, type ReactNode } from "react";
import { GROUPED, bodyValueFor, guideRange, withUnit, type GuideBody } from "./FieldGuide";

export const BW = 240;
export const BH = 12;
/** Pressure and distance span decades: drawn on a log scale when the shown cells span more than ×10. */
export const LOG_PARAMS = new Set(["body.surfacePressure", "body.distanceToArrival"]);
export const VISIBLE_ATMOS = 2;

export type Scale = { at: (v: number) => number };

export function scaleFor(id: string, bands: GuideBand[]): Scale | null {
  if (!bands.length) return null;
  let lo = Math.min(...bands.map((b) => b[0]));
  let hi = Math.max(...bands.map((b) => b[4]));
  const log = LOG_PARAMS.has(id) && lo > 0 && hi / lo > 10;
  const f = (v: number) => (log ? Math.log10(Math.max(v, 1e-12)) : v);
  lo = f(lo);
  hi = f(hi);
  const pad = (hi - lo) * 0.04 || Math.abs(hi) * 0.04 || 1;
  const a = lo - pad;
  const span = hi + pad - a;
  return { at: (v: number) => (f(v) - a) / span };
}

/** One parameter of one atmosphere: the 5-95 % bar, the 25-75 % bar inside it, the median, the body. */
/*
  The bands and within-genus blocks (plan 1.8) in tw: utilities (plan 3.4, 2026-10-12): no rules of their
  own in encyclopedia.css. The class names stay as hooks; fg-h, fg-sub and the body marks are shared
  with the other blocks and keep theirs. Hover / focus as [&:hover], not hover:, which only applies with
  a mouse.
*/
export const BLOCK = "tw:flex tw:flex-col tw:gap-3 tw:pt-4 tw:[border-top:1px_solid_var(--accent-a15)]";
export const BAND_BODY = "fg-band-body tw:font-[600]";
export const WITHIN_CELL = "tw:p-[0.05rem_0.3rem_0.05rem_0]";
export const WITHIN_SHARE = "tw:text-right tw:w-[45%]";
export const WITHIN_TH = "tw:font-[400] tw:text-muted tw:p-[0_0.3rem_0.15rem_0]";
export const TITLE_B = "tw:text-accent-bright tw:font-[600]";

export function BandRow({ id, band, scale, bodyValue }: { id: string; band: GuideBand; scale: Scale; bodyValue: number | null }) {
  const def = guideParam(id) ?? { id, label: id, unit: "" };
  const x = (v: number) => Math.min(Math.max(scale.at(v), 0), 1) * BW;
  const [p5, p25, p50, p75, p95] = band;
  let body: ReactNode = null;
  let where: "below" | "above" | "in" | null = null;
  if (bodyValue != null) {
    const raw = scale.at(bodyValue);
    where = bodyValue < p5 ? "below" : bodyValue > p95 ? "above" : "in";
    body =
      raw < 0 || raw > 1 ? (
        <path className="fg-body-edge" d={raw < 0 ? `M0 ${BH / 2}l6 -5v10z` : `M${BW} ${BH / 2}l-6 -5v10z`} />
      ) : (
        <line className="fg-body-line" x1={x(bodyValue)} x2={x(bodyValue)} y1="0" y2={BH} />
      );
  }
  const aria = `${def.label}: 90 % of bodies ${guideRange(p5, p95, def.unit)}, half ${guideRange(p25, p75, def.unit)}, median ${withUnit(p50, def.unit)}`;
  return (
    <div className="fg-band tw:grid tw:grid-cols-[auto_minmax(0,1fr)] tw:[grid-template-areas:'k_v'_'bar_bar'] tw:gap-[0.1rem_0.6rem] tw:items-baseline tw:text-2xs">
      <span className="fg-band-k tw:[grid-area:k] tw:text-muted tw:whitespace-nowrap">{def.label}</span>
      <svg
        className="tw:[grid-area:bar] tw:block tw:w-full tw:h-[12px] tw:bg-[rgba(255,255,255,0.04)]"
        viewBox={`0 0 ${BW} ${BH}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={aria}
      >
        <rect className="fg-band-outer tw:fill-[var(--accent-a30)]" x={x(p5)} y="3" width={Math.max(x(p95) - x(p5), 1)} height={BH - 6} />
        <rect className="fg-band-inner tw:fill-accent" x={x(p25)} y="2" width={Math.max(x(p75) - x(p25), 1.5)} height={BH - 4} />
        <line
          className="fg-band-mid tw:stroke-accent-bright tw:stroke-2 tw:[vector-effect:non-scaling-stroke]"
          x1={x(p50)}
          x2={x(p50)}
          y1="0"
          y2={BH}
        />
        {body}
      </svg>
      <span className="fg-band-v tw:[grid-area:v] tw:text-right tw:text-text-dim tw:tabular-nums tw:min-w-0">
        {guideRange(p5, p95, def.unit)} · most {guideRange(p25, p75, def.unit)}
        {bodyValue != null ? (
          <b
            className={`${BAND_BODY} fg-band-body--${where} ${where === "in" ? "tw:[color:var(--ok-bright)]" : "tw:[color:var(--warn-soft)]"}`}
            title="The body you are looking at"
          >
            {" "}
            · this body {withUnit(bodyValue, def.unit)}
          </b>
        ) : null}
      </span>
    </div>
  );
}

/**
 * Where most of its bodies lie, one block per atmosphere it was logged on 20+ times: the body's own
 * atmosphere first, then the commonest. Every atmosphere of a parameter shares one scale, so a cold
 * methane band and a hot water band read against each other.
 */
export function GuideBandsBlock({ b, body }: { b: GuideBands; body: GuideBody | null }) {
  const [open, setOpen] = useState(false);
  if (!b.atmo.length) return null;
  const mine = body?.atmoKey ? b.atmo.find((a) => a.key === body.atmoKey) : undefined;
  const cells = mine ? [mine, ...b.atmo.filter((a) => a !== mine)] : b.atmo;
  const shown = open ? cells : cells.slice(0, VISIBLE_ATMOS);
  const params = GUIDE_PARAMS.filter((p) => p.core && b.atmo.some((a) => a.bands[p.id]));
  const scales = new Map(params.map((p) => [p.id, scaleFor(p.id, b.atmo.flatMap((a) => (a.bands[p.id] ? [a.bands[p.id]!] : [])))]));
  const temp = "body.surfaceTemperature";
  const more = cells.length - VISIBLE_ATMOS;
  return (
    <div className={`fg-bands ${BLOCK}`}>
      <span className="fg-h">Where most of them grow</span>
      <p className="fg-sub">
        On <b>{GROUPED.format(b.n)}</b> bodies logged to EDDN, by atmosphere: the light bar holds 90 % of them, the
        dark bar half, the tick the middle one.
      </p>
      {body?.atmoKey && !mine ? (
        <p className="fg-band-none tw:m-0 tw:text-xs tw:[color:var(--warn-soft)]">
          Not logged on {body.atmosphere ?? "this atmosphere"} often enough for a band (20 bodies).
        </p>
      ) : null}
      {shown.map((a) => {
        const t = a.bands[temp];
        return (
          <section
            key={a.key}
            className={`fg-band-atmo${a === mine ? " fg-band-atmo--mine" : ""} tw:flex tw:flex-col tw:gap-[0.15rem] tw:p-[0.3rem_0_0.2rem_0.5rem] ${a === mine ? "tw:[border-left:2px_solid_var(--ok)]" : "tw:[border-left:2px_solid_var(--accent-a15)]"}`}
          >
            <p className="fg-band-title tw:m-[0_0_0.1rem] tw:text-xs tw:text-text-dim">
              {t ? (
                <>
                  <b className={TITLE_B}>{guideRange(t[0], t[4], "K")}</b> on {a.label}, most at <b className={TITLE_B}>{guideRange(t[1], t[3], "K")}</b>
                </>
              ) : (
                <b className={TITLE_B}>{a.label}</b>
              )}
              <small className={`tw:text-2xs ${a === mine ? "tw:[color:var(--ok-bright)]" : "tw:text-muted"}`}>
                {" "}
                · {GROUPED.format(a.n)} bodies{a === mine ? " · this body's atmosphere" : ""}
              </small>
            </p>
            {params.map((p) => {
              const band = a.bands[p.id];
              const scale = scales.get(p.id);
              return band && scale ? (
                <BandRow key={p.id} id={p.id} band={band} scale={scale} bodyValue={a === mine ? bodyValueFor(body, p.id) : null} />
              ) : null;
            })}
          </section>
        );
      })}
      {more > 0 ? (
        <button
          type="button"
          className="fg-band-more tw:self-start tw:[background:none] tw:[border:none] tw:p-0 tw:cursor-pointer tw:text-xs tw:text-accent tw:[&:hover]:text-accent-bright tw:[&:hover]:underline tw:[&:focus-visible]:text-accent-bright tw:[&:focus-visible]:underline"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          {open ? "Fewer atmospheres" : `${more} more atmosphere${more === 1 ? "" : "s"}`}
        </button>
      ) : null}
    </div>
  );
}

export const WITHIN_ROWS = 6;

export function WithinTable({ title, rows, mine }: { title: string; rows: GuideWithinRow[]; mine: string | null }) {
  if (!rows.length) return null;
  const top = rows.slice(0, WITHIN_ROWS);
  const own = mine != null ? rows.find((r) => r.key === mine) : undefined;
  if (own && !top.includes(own)) top.push(own);
  return (
    <table className="fg-within-t tw:border-collapse tw:text-2xs tw:w-full">
      <thead>
        <tr>
          <th scope="col" className={`${WITHIN_TH} tw:text-left`}>
            {title}
          </th>
          <th scope="col" className={`${WITHIN_TH} ${WITHIN_SHARE}`} title="Of the bodies its genus was on">
            share
          </th>
        </tr>
      </thead>
      <tbody>
        {top.map((r) => {
          const rate = r.genusN > 0 ? r.n / r.genusN : 0;
          return (
            <tr
              key={r.key}
              className={r === own ? "fg-within--mine" : undefined}
              title={`${GROUPED.format(r.n)} of ${GROUPED.format(r.genusN)} bodies`}
            >
              <td
                className={`${WITHIN_CELL} ${r === own ? "tw:[color:var(--ok-bright)] tw:before:content-['▸_']" : "tw:text-text-dim"}`}
              >
                {r.label}
              </td>
              <td className={`${WITHIN_CELL} ${WITHIN_SHARE} tw:relative ${r === own ? "tw:[color:var(--ok-bright)]" : "tw:text-text-dim"}`}>
                <i
                  className="fg-within-bar tw:absolute tw:left-0 tw:top-1/4 tw:h-1/2 tw:[background:var(--accent-a22)]"
                  style={{ width: `${Math.round(rate * 100)}%` }}
                />
                <b className="tw:relative tw:text-text tw:font-[600]">{fmtPct(rate * 100)}</b>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Given its genus is on a body, how often it is this species, by atmosphere / volcanism / host star. */
export function GuideWithinBlock({ b, name, body }: { b: GuideBands; name: string; body: GuideBody | null }) {
  const w = b.within;
  if (!w || !(w.atmosphere.length || w.volcanism.length || w.host.length)) return null;
  return (
    <div className={`fg-within ${BLOCK}`}>
      <span className="fg-h">Within {w.genus}</span>
      <p className="fg-sub">
        When {w.genus} grows on a body, how often it is {name} ({GROUPED.format(w.genusN)} {w.genus} bodies)
        {body ? "; the body's own kind is marked" : ""}.
      </p>
      <div className="fg-within-grid tw:grid tw:grid-cols-[repeat(auto-fill,minmax(170px,1fr))] tw:gap-[0.4rem_0.9rem]">
        <WithinTable title="Atmosphere" rows={w.atmosphere} mine={body?.atmoKey ?? null} />
        <WithinTable title="Volcanism" rows={w.volcanism} mine={body?.volcFamily ?? null} />
        <WithinTable title="Host star" rows={w.host} mine={body?.star ?? null} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ measured block */
