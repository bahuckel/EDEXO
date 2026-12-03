/**
 * The Boxels side menu's History (Boxel.tsx): the time range, every boxel flown through with what made it notable
 * and Keep, and the loading line the next page is read under.
 */
import type { RefObject } from "react";
import type { PreviousBoxelDTO } from "@shared/boxel";
import { NOTABLE_SHORT } from "../boxelFilter";
import { NOTABLE_LABEL, PREV_RANGES, STAR_LABEL } from "./boxelLabels";

export function BoxelHistoryList({
  showPrevious,
  prevDays,
  setPrevDays,
  previous,
  prevTotal,
  prevHasMore,
  prevLoading,
  prevMore,
  keep,
}: {
  showPrevious: boolean;
  prevDays: number;
  setPrevDays: (days: number) => void;
  previous: PreviousBoxelDTO[] | null;
  prevTotal: number | null;
  prevHasMore: boolean;
  prevLoading: boolean;
  /** The loading line: the next page is read when it comes into view. */
  prevMore: RefObject<HTMLDivElement | null>;
  keep: (p: PreviousBoxelDTO) => void;
}) {
  // Searched on the server (it searches every boxel, not only the pages read so far).
  const prevShown = previous ?? [];
  return (
    <section className="boxel-prev" aria-label="Boxels you flew through">
      {showPrevious ? (
        <>
          <div className="boxel-prev__range" role="group" aria-label="Last visit within">
            {PREV_RANGES.map((r) => (
              <button
                key={r.days}
                type="button"
                className={`disc-chip${prevDays === r.days ? " disc-chip--on" : ""}`}
                aria-pressed={prevDays === r.days}
                onClick={() => setPrevDays(r.days)}
              >
                {r.label}
              </button>
            ))}
          </div>
          {!previous ? (
            <p className="dim tiny">Reading your journals…</p>
          ) : prevShown.length === 0 ? (
            <p className="dim tiny">No boxels flown in that time.</p>
          ) : (
            <ul className="boxel-side__list">
              {prevShown.map((p) => (
                <li key={p.prefix} className="boxel-side__item boxel-prev__item">
                  <span className="boxel-prev__name">
                    <strong>{p.boxel}</strong> <span className="dim">{p.sector}</span>
                  </span>
                  <span className="boxel-side__count dim tiny">
                    {p.flown} flown, up to -{p.highest}
                    {p.lastVisit ? ` · last ${p.lastVisit.slice(0, 10)}` : ""}
                  </span>
                  {p.notables.length || p.rareStars.length || p.species.length ? (
                    <span className="boxel-notables boxel-prev__why">
                      {p.notables.map((x) => (
                        <span key={x.kind} className="boxel-notable" title={NOTABLE_LABEL[x.kind]}>
                          {NOTABLE_SHORT[x.kind]}
                          {x.n != null && x.n > 1 ? ` ×${x.n}` : ""}
                        </span>
                      ))}
                      {p.rareStars.map((k) => (
                        <span key={k} className="bm-tag" title={STAR_LABEL[k] ?? k}>
                          {k}
                        </span>
                      ))}
                      {p.species.length ? (
                        <span className="dim" title={p.species.join(", ")}>
                          {p.species.length} species
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  <span className="boxel-side__actions">
                    {p.saved ? (
                      <span className="dim tiny">saved</span>
                    ) : (
                      <button
                        type="button"
                        className="fdb-chip"
                        title="Save it to your boxels, for a return"
                        onClick={() => keep(p)}
                      >
                        Keep
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {prevHasMore || prevLoading ? (
            <div ref={prevMore} className="boxel-loading" role="status">
              <span className="boxel-loading__spin" aria-hidden="true" /> Loading
              {prevTotal != null && previous
                ? ` · ${previous.length.toLocaleString("en-US")} of ${prevTotal.toLocaleString("en-US")}`
                : ""}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
