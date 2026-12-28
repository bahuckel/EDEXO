/**
 * Compare's Simple look: only the bodies of the system with their exobiology predictions, each in a card of its own.
 * Advanced, the page with its tabs and panels, is the default.
 *
 * One card per body with biology (the bodies the tab strip lists, in its order): its name, its first-footfall status,
 * the signal count, the few facts that decide a landing, and the predictions as a table: genus, species and colour,
 * chance, value; the likeliest species of a genus first. The cards are packed, each under the shortest column so far.
 * What the Advanced look explains row by row is left there; clicking a card's name opens that body in it.
 */
import { memo, useLayoutEffect, useMemo, useRef } from "react";
import type { BodyComputed, PlanetScan, SpeciesMatch } from "@shared/types";
import { bodyGenusProgress, type GenusProgressRow } from "@shared/genusProgress";
import { fmtLsExact } from "@shared/format";
import { footfallPrice, footfallPriceTitle } from "@shared/footfallValue";
import { bodyFootfallOf, EMPTY_EXO_FILTER, exoFilterView, hiddenLeader, type ExoFilter } from "@shared/exoFilter";
import { chanceTone } from "@shared/chanceTone";
import { readableAtmosphereLead } from "@shared/atmosphereLabel";
import { PHOTO_WANTED_TITLE } from "@shared/photoPlants";
import { gravityFromScan } from "./planetDisplayUtils";
import { SEVERAL_KINDS_LINE, groupedSortedMatches, severalKindsCanGrow } from "./speciesMatchHelpers";
import { GenusTag } from "./BodyGlance";
import { footfallStatus } from "./footfallStatus";

/** Species shown per genus before "+ n more" (the Advanced look has them all). */
const PER_GENUS = 3;

function credits(n: number | null): string {
  if (n == null || !Number.isFinite(n) || n <= 0) return "";
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  return `${Math.round(n / 1e3)}k`;
}

/** The species without its genus, which stands beside it: "aurasus", "Roseum" of "Brain Tree Roseum"; "" for a genus of one kind. */
function speciesName(m: SpeciesMatch, genus: string): string {
  const name = (m.entry.displayName ?? "").trim();
  for (const g of [genus, genus.replace(/s$/, "")]) {
    if (name === g) return "";
    if (name.startsWith(`${g} `)) return name.slice(g.length + 1);
    if (name.endsWith(` ${g}`)) return name.slice(0, -g.length - 1);
  }
  return name;
}

/** The body's facts in one line: class, atmosphere, gravity, temperature, distance. A number keeps its unit beside it. */
function facts(sc: PlanetScan | null, arrivalLs: number | null): string[] {
  if (!sc) return ["No detailed scan"];
  const out: string[] = [];
  const cls = sc.PlanetClass?.trim();
  if (cls) out.push(cls.replace(/ body$/i, ""));
  const atmo = (sc.AtmosphereType || sc.Atmosphere || "").trim();
  out.push(!atmo || atmo.toLowerCase() === "none" ? "No atmosphere" : readableAtmosphereLead(atmo.replace(/ atmosphere$/i, "")));
  if (sc.SurfaceGravity != null) out.push(`${gravityFromScan(sc).gEarth.toFixed(2)}\u00a0g`);
  if (sc.SurfaceTemperature != null && Number.isFinite(sc.SurfaceTemperature)) out.push(`${Math.round(sc.SurfaceTemperature)}\u00a0K`);
  if (arrivalLs != null) out.push(fmtLsExact(arrivalLs < 100 ? arrivalLs : Math.round(arrivalLs)).replace(" ", "\u00a0"));
  return out;
}

/** `.simple-look`'s rows: a card spans as many as it is tall, its gap to the next one included. */
const GRID_ROW_PX = 4;
const CARD_GAP_PX = 12;

/** Keeps the card's span in the grid's rows at its height, so the next one follows right under it. */
function usePackedCard() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.gridRowEnd = `span ${Math.ceil((el.offsetHeight + CARD_GAP_PX) / GRID_ROW_PX)}`;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return ref;
}

const SimpleBodyCard = memo(function SimpleBodyCard({
  body,
  filter,
  onOpen,
}: {
  body: BodyComputed;
  filter: ExoFilter;
  onOpen: (key: string) => void;
}) {
  const s = body.state;
  const sc = body.mergedScan?.PlanetClass?.trim() ? body.mergedScan : ((s.scan as PlanetScan | null | undefined) ?? null);
  const arrivalLs = sc?.distanceFromArrivalLs != null && Number.isFinite(sc.distanceFromArrivalLs) ? sc.distanceFromArrivalLs : null;
  const view = exoFilterView(body, filter);
  const leader = hiddenLeader(view);
  const footfall = bodyFootfallOf(body);
  const price = footfallPrice(footfall, filter.footfallPrices);
  const groups = useMemo(() => groupedSortedMatches(view.shown.filter((m) => !m.unlikely)), [view]);
  const progress = useMemo(() => {
    const by = new Map<string, GenusProgressRow>();
    for (const r of bodyGenusProgress(s.genusHints, s.organicGenusLocks, null)) by.set(r.genus.toLowerCase(), r);
    return by;
  }, [s.genusHints, s.organicGenusLocks]);
  const signals = s.biologicalSignals;
  const said = body.exoPayoutRange ?? body.footfallFacts;
  const status = said ? footfallStatus(said) : null;
  const card = usePackedCard();
  return (
    <article ref={card} className={`simple-card${view.match ? "" : " simple-card--no-match"}`}>
      <header className="simple-card__head">
        <button type="button" className="simple-card__name" onClick={() => onOpen(s.key)} title="Open this body in the Advanced look">
          {body.tabLabel || s.bodyName}
        </button>
        {status ? (
          <span className={`simple-card__footfall simple-card__footfall--${status.tone}`} title={status.hint}>
            <small>Footfall</small> {status.word}
          </span>
        ) : null}
        {signals != null && signals > 0 ? (
          <span className="simple-card__signals" title="Biological signals the game reports">
            {signals} bio
          </span>
        ) : null}
      </header>
      <p className="simple-card__facts">{facts(sc, arrivalLs).join(" · ")}</p>
      {groups.length === 0 ? (
        <p className="simple-card__none">
          {view.hidden.length || view.bodyReason
            ? `Nothing here matches your filter${leader ? `; most likely ${leader}` : ""}.`
            : `No prediction yet${sc ? "" : ": scan the body"}.`}
        </p>
      ) : (
        <ul className="simple-card__genera">
          {groups.map((g) => {
            const row = progress.get(g.title.toLowerCase());
            const more = g.items.length - PER_GENUS;
            return (
              <li key={g.title} className="simple-card__genus">
                <span className="simple-card__genus-name">
                  {g.title}
                  {row ? <GenusTag row={row} /> : null}
                </span>
                <ul className="simple-card__species">
                  {g.items.slice(0, PER_GENUS).map((m) => {
                    const name = speciesName(m, g.title);
                    const chance = m.presenceProbabilityPercent;
                    const tone = chanceTone(chance);
                    const colour = m.confirmedColour ?? m.predictedColour;
                    return (
                      <li key={m.entry.id} className={tone === "poor" ? "simple-card__poor" : undefined}>
                        <span className="simple-card__sp">
                          {name}
                          {colour ? (
                            <span className="simple-card__colour">
                              {name ? " · " : ""}
                              {colour}
                            </span>
                          ) : null}
                          {m.photoWanted ? (
                            <span className="srow-tag srow-tag--photo simple-card__photo" title={PHOTO_WANTED_TITLE[m.photoWanted]}>
                              [PHOTO]
                            </span>
                          ) : null}
                        </span>
                        <span className={`simple-card__chance chance--${tone ?? "none"}`}>{chance != null && Number.isFinite(chance) ? `${Math.round(chance)} %` : ""}</span>
                        <span
                          className="simple-card__value"
                          title={m.priceCredits != null ? footfallPriceTitle(m.priceCredits, footfall, filter.footfallPrices) : undefined}
                        >
                          {credits(m.priceCredits != null ? m.priceCredits * price.mult : m.priceCredits)}
                          {price.mult === 5 && m.priceCredits != null ? <small> ×5</small> : null}
                        </span>
                      </li>
                    );
                  })}
                  {more > 0 ? <li className="simple-card__more">+ {more} more</li> : null}
                </ul>
                {severalKindsCanGrow(g.items) ? <p className="simple-card__several">{SEVERAL_KINDS_LINE}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
});

export const SimpleLook = memo(function SimpleLook({
  bodies,
  filter = EMPTY_EXO_FILTER,
  onOpenBody,
}: {
  bodies: readonly BodyComputed[];
  filter?: ExoFilter;
  /** A card's name: that body in the Advanced look. */
  onOpenBody: (key: string) => void;
}) {
  return (
    <div className="simple-look">
      {bodies.map((b) => (
        <SimpleBodyCard key={b.state.key} body={b} filter={filter} onOpen={onOpenBody} />
      ))}
    </div>
  );
});

export type CompareLook = "advanced" | "simple";

/** The two looks, side by side above the bodies; the window key's name in the tooltip. */
export function LookSwitch({ look, onChange, keyBind }: { look: CompareLook; onChange: (l: CompareLook) => void; keyBind: string }) {
  const key = keyBind ? ` (${keyBind.replace(/Control/g, "Ctrl").replace(/\+/g, " + ")})` : "";
  return (
    <div className="look-switch" role="group" aria-label="Look">
      {(["simple", "advanced"] as const).map((l) => (
        <button
          key={l}
          type="button"
          className={`look-switch__btn${look === l ? " look-switch__btn--on" : ""}`}
          aria-pressed={look === l}
          title={
            (l === "simple" ? "Simple: each body in a card with its predictions" : "Advanced: one body at a time, every panel") +
            `. Switch with the key${key}.`
          }
          onClick={() => onChange(l)}
        >
          {l === "simple" ? "Simple" : "Advanced"}
        </button>
      ))}
    </div>
  );
}
