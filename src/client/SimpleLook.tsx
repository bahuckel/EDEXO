/**
 * Compare's Simple look (plan-1.4.8 item 18, owner 2026-12-17: "Simple look shows only bodies inside the system and the
 * exobio predictions with each body in their own card, also add hotkey to switch between the two"). Advanced, today's
 * page with its tabs and panels, stays the default.
 *
 * One card per body with biology (the bodies the tab strip lists, in its order): its name, the few facts that decide a
 * landing, the signal count, and the predictions by genus, likeliest species first with their chance and value. What the
 * Advanced look explains row by row is left there; clicking a card's name opens that body in the Advanced look.
 */
import { memo, useMemo } from "react";
import type { BodyComputed, PlanetScan, SpeciesMatch } from "@shared/types";
import { bodyGenusProgress, type GenusProgressRow } from "@shared/genusProgress";
import { fmtLsExact } from "@shared/format";
import { footfallPrice, footfallPriceTitle } from "@shared/footfallValue";
import { bodyFootfallOf, EMPTY_EXO_FILTER, exoFilterView, hiddenLeader, type ExoFilter } from "@shared/exoFilter";
import { chanceTone } from "@shared/chanceTone";
import { PHOTO_WANTED_TITLE } from "@shared/photoPlants";
import { gravityFromScan } from "./planetDisplayUtils";
import { SEVERAL_KINDS_LINE, groupedSortedMatches, severalKindsCanGrow } from "./speciesMatchHelpers";
import { GenusTag } from "./BodyGlance";

/** Species shown per genus before "+ n more" (the Advanced look has them all). */
const PER_GENUS = 3;

function credits(n: number | null): string {
  if (n == null || !Number.isFinite(n) || n <= 0) return "";
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  return `${Math.round(n / 1e3)}k`;
}

function speciesName(m: SpeciesMatch): string {
  return (m.entry.displayName ?? "").trim();
}

/** The body's facts in one line: class, atmosphere (thin ... ), landable, gravity, temperature, distance. */
function facts(sc: PlanetScan | null, arrivalLs: number | null): string[] {
  if (!sc) return ["No detailed scan"];
  const out: string[] = [];
  const cls = sc.PlanetClass?.trim();
  if (cls) out.push(cls.replace(/ body$/i, ""));
  const atmo = (sc.AtmosphereType || sc.Atmosphere || "").trim();
  out.push(!atmo || atmo.toLowerCase() === "none" ? "No atmosphere" : atmo.replace(/ atmosphere$/i, ""));
  if (sc.SurfaceGravity != null) out.push(`${gravityFromScan(sc).gEarth.toFixed(2)} g`);
  if (sc.SurfaceTemperature != null && Number.isFinite(sc.SurfaceTemperature)) out.push(`${Math.round(sc.SurfaceTemperature)} K`);
  if (arrivalLs != null) out.push(fmtLsExact(arrivalLs));
  return out;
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
  return (
    <article className={`simple-card${view.match ? "" : " simple-card--no-match"}`}>
      <header className="simple-card__head">
        <button type="button" className="simple-card__name" onClick={() => onOpen(s.key)} title="Open this body in the Advanced look">
          {body.tabLabel || s.bodyName}
        </button>
        {sc?.Landable === true ? <span className="simple-card__land">Landable</span> : null}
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
                    const name = speciesName(m);
                    const chance = m.presenceProbabilityPercent;
                    const colour = m.confirmedColour ?? m.predictedColour;
                    return (
                      <li key={m.entry.id}>
                        <span className="simple-card__sp">
                          {name.startsWith(g.title + " ") ? name.slice(g.title.length + 1) : name}
                          {colour ? <span className="simple-card__colour"> · {colour}</span> : null}
                        </span>
                        <span className={`simple-card__chance chance--${chanceTone(chance) ?? "none"}`}>{chance != null && Number.isFinite(chance) ? `${Math.round(chance)} %` : ""}</span>
                        <span
                          className="simple-card__value"
                          title={m.priceCredits != null ? footfallPriceTitle(m.priceCredits, footfall, filter.footfallPrices) : undefined}
                        >
                          {credits(m.priceCredits != null ? m.priceCredits * price.mult : m.priceCredits)}
                          {price.mult === 5 && m.priceCredits != null ? " ×5" : ""}
                        </span>
                        {m.photoWanted ? (
                          <span className="srow-tag srow-tag--photo simple-card__photo" title={PHOTO_WANTED_TITLE[m.photoWanted]}>
                            [PHOTO]
                          </span>
                        ) : null}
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
