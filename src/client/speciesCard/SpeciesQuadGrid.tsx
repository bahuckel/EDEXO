/**
 * The species card's grid of planet attributes that matched (SpeciesCard.tsx): temperature switches its unit,
 * the others open the exomastery habitat match, and the compact card adds the Other matching details cell. Moved
 * out of the card unchanged (1.4.4 §4).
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
  compact,
  otherMatchBlock,
  showFootfallBadge,
  entry: e,
  hostStarType,
  setTempUnit,
  setExoDetailOpen,
  setOtherMatchModalOpen,
}: {
  quadCells: MatchQuadCell[];
  compact: boolean;
  otherMatchBlock: boolean;
  showFootfallBadge: boolean;
  entry: Match["entry"];
  hostStarType?: string;
  setTempUnit: (next: TempUnit | ((prev: TempUnit) => TempUnit)) => void;
  setExoDetailOpen: (open: boolean) => void;
  setOtherMatchModalOpen: (open: boolean) => void;
}) {
  return (
    <div
      className={`species-quad-grid${compact ? " species-quad-grid--compact" : ""}`}
      aria-label="Planet attributes that matched this species"
    >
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
      {compact && otherMatchBlock ? (
        <button
          type="button"
          className="species-quad-cell species-quad-cell--click species-quad-cell--other-match"
          onClick={() => setOtherMatchModalOpen(true)}
          title="Open feeder vs body comparison chips"
        >
          <span className="species-quad-label" style={pillLabelStyle}>
            Other matching details
          </span>
          <span className="species-quad-value">
            {showFootfallBadge ? (
              <>
                <span className="species-quad-footfall-tag">FOOTFALL</span>
                <span className="species-quad-footfall-sep"> · </span>
              </>
            ) : null}
            Open
          </span>
        </button>
      ) : null}
      <SpeciesStarColourSoftBadge entry={e} hostStarType={hostStarType} compactLayout={compact} />
    </div>
  );
}
