/**
 * The species card's grid of planet attributes that matched (SpeciesCard.tsx): temperature switches its unit,
 * the others open the exomastery habitat match.
 */
import type { BodyComputed } from "@shared/types";
import type { TempUnit } from "../planetDisplayUtils";
import { pillLabelStyle } from "../planetDisplayUtils";
import type { MatchQuadCell } from "../speciesMatchHelpers";
import { nextTempUnit } from "../useUnits";
import { SpeciesStarColourSoftBadge } from "../SpeciesCardParts";

type Match = BodyComputed["matches"][0];

export function SpeciesQuadGrid({
  quadCells,
  entry: e,
  hostStarType,
  setTempUnit,
  setExoDetailOpen,
}: {
  quadCells: MatchQuadCell[];
  entry: Match["entry"];
  hostStarType?: string;
  setTempUnit: (next: TempUnit | ((prev: TempUnit) => TempUnit)) => void;
  setExoDetailOpen: (open: boolean) => void;
}) {
  return (
    <div className="species-quad-grid" aria-label="Planet attributes that matched this species">
      {quadCells.map((cell) => {
        const inner = (
          <>
            <span className="species-quad-label" style={pillLabelStyle}>
              {cell.label}:
            </span>
            <span className="species-quad-value">{cell.value}</span>
          </>
        );
        if (cell.key === "SurfaceTemperature") {
          return (
            <button
              key={cell.key}
              type="button"
              className="species-quad-cell species-quad-cell--click"
              style={cell.pillStyle}
              title={cell.pillTitle}
              onClick={() => setTempUnit(nextTempUnit)}
            >
              {inner}
            </button>
          );
        }
        if (cell.openExomasteryModal) {
          return (
            <button
              key={cell.key}
              type="button"
              className="species-quad-cell species-quad-cell--click"
              style={cell.pillStyle}
              title="Open exomastery habitat match (feeder sample vs this planet)"
              onClick={() => setExoDetailOpen(true)}
            >
              {inner}
            </button>
          );
        }
        return (
          <div key={cell.key} className="species-quad-cell" style={cell.pillStyle}>
            {inner}
          </div>
        );
      })}
      <SpeciesStarColourSoftBadge entry={e} hostStarType={hostStarType} />
    </div>
  );
}
