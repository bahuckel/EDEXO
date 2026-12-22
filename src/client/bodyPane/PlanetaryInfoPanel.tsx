/**
 * The body pane's Planetary body card (BodyPane.tsx): type, atmosphere, gravity, temperature and pressure (their
 * units cycle on click), the distance from arrival with its rank, volcanism, Jumponium, and the notes under them.
 */
import { Fragment } from "react";
import type { ArrivalTrip } from "@shared/systemTriage";
import type { BodyComputed, PlanetScan } from "@shared/types";
import type { JumponiumDTO } from "@shared/jumponium";
import { nextTempUnit, type usePressUnit, type useTempUnit } from "../useUnits";
import { FoldPanel } from "../ui/Fold";
import {
  atmospherePillStyle,
  gravHeatStyle,
  planetClassPillStyle,
  pressHeatStyle,
  tempHeatStyle,
} from "../planetDisplayUtils";
import { TemperatureLabel } from "../TemperatureLabel";
import { tripRankLabel } from "../bodyHelpers";
import { LandableBadge } from "../BodyGlance";
import { VolcanismFact } from "../VolcanismFact";
import { JumponiumFact } from "../JumponiumFact";

export function PlanetaryInfoPanel({
  body,
  sc,
  jumponium,
  trip,
  planetType,
  atmoRaw,
  atmosphereDisplay,
  gEarth,
  gravLabel,
  tempK,
  tempStyleK,
  tempUnit,
  setTempUnit,
  pressLabel,
  pressAtmForStyle,
  setPressUnit,
  arrivalLs,
  fromArrivalDisplay,
  bodySummaryCopied,
  copyBodySummary,
}: {
  body: BodyComputed;
  /** The detailed scan the facts read (the merged one when it names a planet class). */
  sc: PlanetScan | null;
  jumponium?: JumponiumDTO | null;
  trip?: ArrivalTrip | null;
  planetType: string;
  atmoRaw: string;
  atmosphereDisplay: string;
  gEarth: number;
  gravLabel: string;
  /** The journal's surface temperature (K), NaN when it has none. */
  tempK: number;
  /** The temperature the tile's colour reads: the journal's, else the estimate's middle. */
  tempStyleK: number;
  tempUnit: ReturnType<typeof useTempUnit>[0];
  setTempUnit: ReturnType<typeof useTempUnit>[1];
  pressLabel: string;
  pressAtmForStyle: number;
  setPressUnit: ReturnType<typeof usePressUnit>[1];
  arrivalLs: number | null;
  fromArrivalDisplay: string;
  bodySummaryCopied: boolean;
  copyBodySummary: () => void;
}) {
  const est = body.estimatedSurfaceTempK;
  return (
    <FoldPanel
      foldKey="body-info"
      className="planetary-info-card"
      title="Planetary body"
      help={
        <>
          <p>
            <strong>Facts</strong> come from the journal's detailed scan of this body. Temperature and
            pressure tiles cycle their units when clicked; matching always uses the journal's Kelvin
            and pascals.
          </p>
          <p>
            <strong>From arrival</strong> is the journal's DistanceFromArrivalLS, light-seconds from
            the system's entry point. The rank compares it with the other bodies here that carry
            biology and a measured distance. Supercruise minutes are not shown: timing that leg in the
            journals measures honking and deciding as much as flying.
          </p>
        </>
      }
      defaultOpen
      summary={[planetType, atmosphereDisplay, `${body.state.biologicalSignals ?? "?"} bio`]
        .filter((x) => x && x !== "—")
        .join(" · ")}
      aside={
        <>
          <LandableBadge scan={sc} />
          <button
            type="button"
            className="planetary-info-copy-summary"
            onClick={copyBodySummary}
            title={bodySummaryCopied ? "Copied" : "Copy one-line body summary"}
          >
            {bodySummaryCopied ? "Copied" : "Copy"}
          </button>
        </>
      }
    >
      <div className="facts">
        <div
          className="fact"
          style={planetType !== "—" ? planetClassPillStyle(planetType) : undefined}
        >
          <span className="fact-k">Type</span>
          <span className="fact-v">{planetType}</span>
        </div>
        <div className="fact" style={atmospherePillStyle(atmoRaw || atmosphereDisplay)}>
          <span className="fact-k">Atmosphere</span>
          <span className="fact-v" title={atmosphereDisplay}>
            {atmosphereDisplay}
          </span>
        </div>
        <div className="fact" style={Number.isFinite(gEarth) ? gravHeatStyle(gEarth) : undefined}>
          <span className="fact-k">Gravity</span>
          {/* A value that wraps breaks at the "≈", never inside "2.452 g" or "24.04 m/s²". */}
          <span className="fact-v">
            {gravLabel.split(" ≈ ").map((part, i) => (
              <Fragment key={i}>
                {i ? " " : null}
                <span className="fact-v__part">{i ? `≈ ${part}` : part}</span>
              </Fragment>
            ))}
          </span>
        </div>
        <button
          type="button"
          className="fact fact--click"
          style={Number.isFinite(tempStyleK) ? tempHeatStyle(tempStyleK) : undefined}
          onClick={() => setTempUnit(nextTempUnit)}
          title="Cycles Kelvin → Celsius → Fahrenheit (display only; matching still uses journal Kelvin)"
        >
          <span className="fact-k">Temperature</span>
          <span className="fact-v">
            <TemperatureLabel journalK={Number.isFinite(tempK) ? tempK : null} est={est} unit={tempUnit} />
          </span>
        </button>
        <button
          type="button"
          className="fact fact--click"
          style={Number.isFinite(pressAtmForStyle) ? pressHeatStyle(pressAtmForStyle) : undefined}
          onClick={() => setPressUnit((u) => (u === "atm" ? "pa" : "atm"))}
          title="Toggle display: standard atmospheres vs raw journal pascals (values below ~40 journal units are treated as atm already)"
        >
          <span className="fact-k">Pressure</span>
          <span className="fact-v">{pressLabel}</span>
        </button>
        {/*
    A2 — what replaced "Worth the trip?". That panel ranked bodies by expected credits per
    on-site minute; the owner's verdict was that it was not implemented as intended, and
    the flight is what actually decides whether to go. The journals cannot time a
    supercruise leg (see shared/systemTriage.ts), so the honest form is the distance the game states
    plus where this body sits among the others in the system worth landing on.
  */}
        <div
          className="fact"
          title={
            arrivalLs == null
              ? "Needs a detailed scan of this body."
              : trip && trip.rank != null && trip.ranked > 1
                ? `Light-seconds from the arrival point; ${tripRankLabel(trip.rank)} of ${trip.ranked} bio bodies here.`
                : "Light-seconds from the arrival point."
          }
        >
          <span className="fact-k">From arrival</span>
          <span className="fact-v">
            <span className="fact-v__part">{fromArrivalDisplay}</span>
            {trip && trip.rank != null && trip.ranked > 1 ? (
              <>
                {" "}
                <small>
                  · {tripRankLabel(trip.rank)} of {trip.ranked}
                </small>
              </>
            ) : null}
          </span>
        </div>
        <VolcanismFact geology={body.geology} />
        <JumponiumFact materials={body.mergedScan?.materials} stock={jumponium} />
      </div>

      {body.ambiguityNote ? <p className="warn tiny">{body.ambiguityNote}</p> : null}
      {/*
  The weak case, said out loud.

  An auto scan describes a body completely and reports no organics at all: the game shows a
  signal count on screen, the journal never writes one, and only an FSS or a DSS puts it in a
  file. So this list is what the conditions suit, not what is known to be there — and without
  the notice a commander cannot tell it apart from a list backed by a real count.
*/}
      {body.exoMarkerBasis === "conditions" ? (
        <p className="warn tiny exo-conditions-only">
          Auto scan only — the journal has no organic count for this body. These are the species its
          conditions suit; run an FSS or a DSS to learn whether anything is actually here.
        </p>
      ) : null}
    </FoldPanel>
  );
}
