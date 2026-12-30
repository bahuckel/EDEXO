import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { BodyComputed, NotableBodyInfo, ShipProximityDTO } from "@shared/types";
import { bodyBestPrice, EMPTY_EXO_FILTER, exoFilterView, type ExoFilter } from "@shared/exoFilter";
import { BODY_SORT_OPTIONS, type BodySortMode } from "./bodySort";
import { notableKey, withNotables } from "./notableTabs";
import { fmtCrExact, fmtCrShort, fmtLs } from "@shared/format";
import { journalSurfaceGravityToG } from "@shared/journalPhysics";

/**
 * High gravity, marked on the tab (review F-5.3; owner, 2026-10-03: 2.7 g). On foot the commander
 * cannot leave the ship above it, so a body that might pay well is no use for sampling; the tab says
 * so before the body is opened. The figure is the journal's surface gravity.
 */
export const HIGH_GRAVITY_G = 2.7;

export function bodyGravityG(b: BodyComputed): number | null {
  const scan = (b.mergedScan ?? b.state.scan) as { SurfaceGravity?: number | null } | null | undefined;
  const sg = scan?.SurfaceGravity;
  return typeof sg === "number" && Number.isFinite(sg) ? journalSurfaceGravityToG(sg) : null;
}
import { bodyRarest, RarityGem } from "./RarityGem";
import { Select } from "./ui/Select";

/**
 * One tab model at every width.
 *
 * There used to be three overlapping nav modes — flat strip, orbit-group `<select>` plus a filtered
 * strip, and a whole-system `<select>` fallback — switched by a ResizeObserver that measured
 * overflow. Resizing the window visibly re-flowed the nav, the two dropdowns disagreed about what
 * "the list" was, and the fallback hid the tabs entirely.
 *
 * Now: a horizontal scroller that always shows every body, with edge fades, chevrons that appear
 * only when there is something to scroll to, and Ctrl+K to jump by name.
 */

export type TabSection = {
  key: string;
  /** Orbit-group label, or null when the whole system is one group (then no separator is drawn). */
  label: string | null;
  hostCards: BodyComputed[][];
};

const SCROLL_STEP_PX = 260;

function sortTitle(mode: BodySortMode, proximity: ShipProximityDTO | null): string {
  if (mode === "system") return "Tab order: planets with their moons, as they orbit";
  if (mode === "profit")
    return "Tab order: most valuable first (×5 when a first footfall is expected). Re-sorts when a value changes, on a jump or a landing.";
  if (mode === "alpha") return "Tab order: by name";
  if (mode === "route")
    return "Tab order: as the Scan route flies them, from where the ship is, with its minimums and skipped stops. Bodies that are no stop of it follow.";
  if (!proximity?.originLabel) return "Tab order: nearest first";
  return proximity.basis === "arrival"
    ? `Tab order: nearest to ${proximity.originLabel}, the arrival star — the game's own distances. After you land, nearest to that body.`
    : `Tab order: nearest to ${proximity.originLabel}, where the ship is — estimated from the orbits (~). Re-sorts when you land somewhere else.`;
}

export const BodyTabStrip = memo(function BodyTabStrip({
  sections,
  filter = EMPTY_EXO_FILTER,
  selectedBodyKey,
  onSelect,
  onOpenJump,
  bodyCount,
  sortMode,
  onSortChange,
  proximity,
  notables = [],
  notableTabs = false,
  onToggleNotableTabs,
  onNotableClick,
  onNotableHover,
  notableValue,
  route,
}: {
  sections: TabSection[];
  /** The exobiology filter: a tab's price and marks are about what it shows. */
  filter?: ExoFilter;
  selectedBodyKey: string | null;
  onSelect: (bodyKey: string) => void;
  onOpenJump: () => void;
  bodyCount: number;
  sortMode: BodySortMode;
  onSortChange: (mode: BodySortMode) => void;
  proximity: ShipProximityDTO | null;
  /*
    Notable bodies in the strip, off by default. A bio tab that is also notable gets an N; the notable bodies
    without biology stand among the others, each at its place in the order (notableTabs.ts), say NOTABLE where
    those say how many BIO, and open the same quick facts as the Notable card.
  */
  notables?: NotableBodyInfo[];
  notableTabs?: boolean;
  onToggleNotableTabs?: () => void;
  onNotableClick?: (n: NotableBodyInfo, ev: ReactMouseEvent) => void;
  /** Hovered at this point, or left (null): the quick facts while it lasts (plan 1.3.4 S-8). */
  onNotableHover?: (n: NotableBodyInfo | null, at?: { x: number; y: number }) => void;
  /** A notable body's scan value, when the system map has it. */
  notableValue?: (bodyId: number) => number | null;
  /** The Scan route's stops by body key, while the tabs are in its order. */
  route?: readonly string[];
}) {
  const notableByKey = new Map(notables.map((n) => [notableKey(n), n]));
  const bioKeys = new Set(sections.flatMap((s) => s.hostCards.flat().map((b) => b.state.key)));
  const strip = withNotables(sections, notableTabs ? notables.filter((n) => !bioKeys.has(notableKey(n))) : [], {
    mode: sortMode,
    route,
    proximity,
    value: notableValue,
    matches: (b) => exoFilterView(b, filter).match,
  });
  const distances = sortMode === "closest" ? (proximity?.distanceLsByBodyKey ?? null) : null;
  const estimate = proximity?.basis === "orbits";
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measureEdges = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft < max - 2;
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    measureEdges();
    // Listen natively rather than through React's onScroll: scroll does not bubble, and a missed
    // update leaves a chevron pointing at an edge that is already reached.
    el.addEventListener("scroll", measureEdges, { passive: true });
    window.addEventListener("resize", measureEdges);
    const ro = new ResizeObserver(measureEdges);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", measureEdges);
      window.removeEventListener("resize", measureEdges);
      ro.disconnect();
    };
    // Once per mount: every live push brings a new `sections`, and re-subscribing on each was wasted
    // work ten times a second (plan 2.2). Tabs coming and going are re-measured below instead.
  }, [measureEdges]);

  // Tabs come and go with any push; re-measure the edges without re-subscribing. A read, and the
  // state update bails out when nothing moved.
  useLayoutEffect(() => {
    measureEdges();
  });

  /*
    Keep the selected tab reachable — arrow keys, the palette and auto-select can all move it outside
    the visible slice of the scroller. Inside the strip only: `scrollIntoView` also scrolls the page to
    the strip, and with a fresh `sections` on every push it pulled a commander reading further down
    back up to the tabs ten times a second (plan 2.2, O-16).
  */
  const tabKeys = sections.map((s) => s.hostCards.map((g) => g.map((b) => b.state.key).join(",")).join("|")).join("/");
  useEffect(() => {
    if (!selectedBodyKey) return;
    const strip = scrollerRef.current;
    const el = strip?.querySelector<HTMLElement>(`[data-body-key="${CSS.escape(selectedBodyKey)}"]`);
    if (!strip || !el) return;
    const s = strip.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.left < s.left) strip.scrollLeft -= s.left - r.left;
    else if (r.right > s.right) strip.scrollLeft += r.right - s.right;
    measureEdges();
  }, [selectedBodyKey, measureEdges, tabKeys]);

  const nudge = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const target = Math.max(0, Math.min(max, el.scrollLeft + dir * SCROLL_STEP_PX));
    const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: target, behavior: smooth ? "smooth" : "auto" });
    // Smooth scrolling is a no-op in some embedded webviews; make sure the button always moves.
    window.setTimeout(() => {
      if (el.scrollLeft !== target && Math.abs(el.scrollLeft - target) > 1) el.scrollLeft = target;
    }, 240);
  };

  /** Left/right walk the whole flattened tab order, not just the current host card. */
  const step = (dir: -1 | 1) => {
    const keys = sections.flatMap((s) => s.hostCards.flat().map((b) => b.state.key));
    if (!keys.length) return;
    const at = selectedBodyKey ? keys.indexOf(selectedBodyKey) : -1;
    const next = at < 0 ? 0 : (at + dir + keys.length) % keys.length;
    onSelect(keys[next]!);
  };

  return (
    <nav className="tabs tabs-rework" aria-label="Bodies with biological signals">
      <div className="tabs-body-rail">
        <div className="tabs-body-head" title={sortTitle(sortMode, proximity)}>
          <span className="tabs-body-heading">BODY</span>
          <Select
            className="tabs-sort"
            value={sortMode}
            options={BODY_SORT_OPTIONS}
            onChange={onSortChange}
            ariaLabel="Order of the body tabs"
            menuMinWidth={150}
          />
          {notables.length > 0 && onToggleNotableTabs ? (
            <button
              type="button"
              className={`tabs-notable-toggle${notableTabs ? " tabs-notable-toggle--on" : ""}`}
              aria-pressed={notableTabs}
              onClick={onToggleNotableTabs}
              title={
                notableTabs
                  ? "Hide the notable bodies from the tabs"
                  : "Show the notable bodies here too (N): Earth-likes, water and ammonia worlds, terraformables, Helium gas giants"
              }
            >
              + Notable
            </button>
          ) : null}
        </div>
        <button
          type="button"
          className={`tabs-chevron${edges.left ? "" : " tabs-chevron--idle"}`}
          onClick={() => nudge(-1)}
          tabIndex={-1}
          aria-hidden={!edges.left}
          title="Scroll body tabs left"
        >
          ‹
        </button>
        <div
          ref={scrollerRef}
          className={`tabs-strip${edges.left ? " tabs-strip--fade-l" : ""}${
            edges.right ? " tabs-strip--fade-r" : ""
          }`}
          role="tablist"
          onKeyDown={(ev) => {
            if (ev.key === "ArrowRight") {
              ev.preventDefault();
              step(1);
            } else if (ev.key === "ArrowLeft") {
              ev.preventDefault();
              step(-1);
            }
          }}
        >
          {strip.map((sec) => (
            <div key={sec.key} className="tabs-orbit-section">
              {sec.label ? <span className="tabs-orbit-label">{sec.label}</span> : null}
              {sec.cards.map((card) => (
                <div
                  key={"notable" in card ? `n-${card.notable.bodyId}` : card.bodies.map((b) => b.state.key).join("|")}
                  className="tabs-strip-host-card"
                  role="presentation"
                >
                  {"notable" in card ? (
                    <NotableTab n={card.notable} value={notableValue?.(card.notable.bodyId) ?? null} onClick={onNotableClick} onHover={onNotableHover} />
                  ) : null}
                  {("bodies" in card ? card.bodies : []).map((b) => {
                    const on = b.state.key === selectedBodyKey;
                    // Enough to choose a body without opening it, one thing a line so the card stays narrow: its name
                    // (and how far, in that order), the best price, the signals and the marks.
                    const bio = b.state.biologicalSignals;
                    const view = exoFilterView(b, filter);
                    const rows = view.shown;
                    const { credits: best, x5 } = bodyBestPrice(b, filter);
                    const done = b.matches.some((x) => x.organicAnalysisComplete === true);
                    // Derived here rather than sent down: the strip already holds the matches, and a
                    // body is worth a detour exactly when something it might grow is worth sampling.
                    const focus = !done && rows.some((x) => !x.unlikely && x.collectionFocus === true);
                    const dist = distances?.[b.state.key];
                    // CX: something here would be a new codex entry for this region.
                    const cx = rows.some((x) => !x.unlikely && x.codexNew === true);
                    // FCX: and nobody has logged it in this region at all, the [CODEX FIRST] of the species
                    // rows. It replaces CX, which it implies.
                    const fcx = rows.some(
                      (x) => !x.unlikely && x.codexNew === true && x.codexFirst === true,
                    );
                    const nb = notableTabs ? notableByKey.get(b.state.key) : undefined;
                    const rare = bodyRarest(rows);
                    // Known only from the ship's arrival AutoScan: no signal count yet.
                    const auto = b.state.autoScanOnly === true;
                    const g = bodyGravityG(b);
                    const heavy = g != null && g >= HIGH_GRAVITY_G;
                    return (
                      <button
                        key={b.state.key}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        tabIndex={on ? 0 : -1}
                        data-body-key={b.state.key}
                        className={`tab${on ? " on" : ""}${done ? " tab--done" : ""}${auto ? " tab--fss-required" : ""}${heavy ? " tab--heavy" : ""}${view.match ? "" : " tab--no-match"}`}
                        onClick={() => onSelect(b.state.key)}
                        title={
                          auto
                            ? `${b.tabLabel}: the ship only AutoScanned this landable body on arrival, and the game reports biological signals only once a body is resolved in the FSS. Resolve it in the FSS to know whether there is life here.`
                            : `${b.tabLabel}: ${bio ?? "?"} biological signal${bio === 1 ? "" : "s"}${view.match ? "" : ", nothing here matches your filter"}${best > 0 ? `, best candidate ${fmtCrExact(best)} ${x5 ? "with the first footfall (×5)" : "list"}` : ""}${done ? ", a species analysed here" : ""}${focus ? ", carries a species worth sampling" : ""}${fcx ? ", a FIRST codex entry: nobody has logged it in this region yet (FCX)" : cx ? ", a new codex entry for this region (CX)" : ""}${nb ? `, notable: ${nb.tag}` : ""}${rare ? `, ${rare.title}` : ""}${heavy ? `, ${g!.toFixed(2)} g: too heavy to disembark (over ${HIGH_GRAVITY_G} g)` : ""}${typeof dist === "number" ? `, ${fmtLs(dist, estimate)} from ${proximity?.originLabel ?? "the ship"}` : ""}`
                        }
                      >
                        {/* In the tab's left padding: the tab keeps its size. */}
                        {rare ? (
                          <RarityGem
                            rarity={rare.m.entry.rarity}
                            regional={rare.m.regionRarity}
                            className="rarity-gem--tab"
                            title={rare.title}
                          />
                        ) : null}
                        <span className="tab-top">
                          <span className="tab-label">{b.tabLabel}</span>
                          {typeof dist === "number" ? (
                            <span className="tab-dist">{fmtLs(dist, estimate)}</span>
                          ) : null}
                          {done ? <span className="tab-dot" aria-hidden="true" /> : null}
                          {focus ? (
                            <span className="tab-focus" aria-hidden="true">
                              ⌖
                            </span>
                          ) : null}
                        </span>
                        {auto ? (
                          <>
                            <span className="tab-price tab-fss-required">FSS required</span>
                            <span className="tab-meta">AutoScan only</span>
                          </>
                        ) : (
                          <>
                            {best > 0 ? (
                              <span className="tab-price">
                                {fmtCrShort(best)}
                                {x5 ? <span className="tab-x5">×5</span> : null}
                              </span>
                            ) : null}
                            <span className="tab-meta">
                              <span className="tab-bio">{bio ?? "?"} BIO</span>
                              {fcx ? <span className="tab-fcx">FCX</span> : cx ? <span className="tab-cx">CX</span> : null}
                              {nb ? <span className="tab-n">N</span> : null}
                              {heavy ? (
                                <span
                                  className="tab-heavy"
                                  title={`${g!.toFixed(2)} g: above ${HIGH_GRAVITY_G} g you cannot disembark`}
                                >
                                  !G!
                                </span>
                              ) : null}
                            </span>
                          </>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
        </div>
        <button
          type="button"
          className={`tabs-chevron${edges.right ? "" : " tabs-chevron--idle"}`}
          onClick={() => nudge(1)}
          tabIndex={-1}
          aria-hidden={!edges.right}
          title="Scroll body tabs right"
        >
          ›
        </button>
        <button
          type="button"
          className="tabs-jump-btn"
          onClick={onOpenJump}
          title="Jump to body by name (Ctrl+K)"
        >
          <span className="tabs-jump-icon" aria-hidden>
            ⌕
          </span>
          <span className="tabs-jump-count">{bodyCount}</span>
          <kbd className="tabs-jump-kbd">Ctrl K</kbd>
        </button>
      </div>
    </nav>
  );
});

/** A notable body without biology: a click opens its quick facts, hovering shows them. */
function NotableTab({
  n,
  value,
  onClick,
  onHover,
}: {
  n: NotableBodyInfo;
  value: number | null;
  onClick?: (n: NotableBodyInfo, ev: ReactMouseEvent) => void;
  onHover?: (n: NotableBodyInfo | null, at?: { x: number; y: number }) => void;
}) {
  return (
    <button
      type="button"
      className={`tab tab--notable${n.dssMapped ? " tab--done" : ""}`}
      tabIndex={-1}
      onClick={(ev) => onClick?.(n, ev)}
      onMouseEnter={(ev) => onHover?.(n, { x: ev.clientX, y: ev.clientY })}
      onMouseLeave={() => onHover?.(null)}
      aria-label={`${n.bodyLabelShort}: ${n.tag}, ${n.dssMapped ? "mapped" : "not mapped yet"}, no biology: quick facts`}
    >
      <span className="tab-top">
        <span className="tab-label">{n.bodyLabelShort}</span>
      </span>
      {value != null ? <span className="tab-price">{fmtCrShort(value)}</span> : null}
      <span className="tab-meta">
        <span className="tab-n">NOTABLE</span>
      </span>
    </button>
  );
}
