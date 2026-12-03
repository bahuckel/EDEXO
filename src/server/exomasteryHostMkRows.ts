/**
 * The host-star rows the exomastery detail adds when the profile has no MK row of its own: spectral letter,
 * subclass and luminosity, the EDSM cohort against the journal's host (split out of exomasteryDetail.ts,
 * 1.4.4 §4).
 */
import type { ExomasteryStatDetailDTO, JournalHostStarObservation } from "../shared/types.js";
import {
  classifyHostMkPath,
  parseLooseSpectralMk,
  harvardSpectralStepDistance,
  stellarSubclassStepDistance,
  yerkesLuminosityStepDistance,
} from "../shared/stellarProximity.js";
import { inferHostSpectralCohortMode } from "./exomasteryOtherMatch.js";
import type { ExomasteryProfileV1 } from "./exomasteryProfileFile.js";

function statsHaveMkAxis(
  stats: ExomasteryStatDetailDTO[],
  axis: NonNullable<ReturnType<typeof classifyHostMkPath>>,
): boolean {
  return stats.some((s) => s.kind === "categorical" && classifyHostMkPath(s.chartPath ?? "") === axis);
}

export function buildSupplementalHostMkRows(
  stats: ExomasteryStatDetailDTO[],
  profile: ExomasteryProfileV1,
  journalHost: JournalHostStarObservation | null | undefined,
  nid: () => string,
): ExomasteryStatDetailDTO[] {
  if (!journalHost) return [];
  const cohort = inferHostSpectralCohortMode(profile);
  const parsedCohort = parseLooseSpectralMk(cohort ?? "");
  const out: ExomasteryStatDetailDTO[] = [];

  const synthetic = (
    chartPath: string,
    label: string,
    typical: string,
    current: string,
    axis: NonNullable<ReturnType<typeof classifyHostMkPath>>,
    steps: number | null,
  ): ExomasteryStatDetailDTO => ({
    id: nid(),
    kind: "categorical",
    chartPath,
    label,
    typicalDisplay: typical,
    currentDisplay: current,
    isMissing: !current || !typical,
    diffPoints: null,
    diffRelativePercent: null,
    chevron: "none",
    compact: false,
    stellarProximitySteps: steps != null ? Math.min(4, steps) : null,
    stellarProximityAxis: axis,
    categoricalCloseness:
      steps === 0 ? "match" : steps === 1 ? "close" : steps != null && steps >= 2 ? "different" : undefined,
  });

  if (
    cohort &&
    !statsHaveMkAxis(stats, "spectral") &&
    journalHost.spectralLetter &&
    parsedCohort.spectralSlot
  ) {
    const st = harvardSpectralStepDistance(parsedCohort.spectralSlot, journalHost.spectralLetter);
    if (st != null) {
      out.push(
        synthetic(
          "host.compare.edsm.spectral_harvard",
          "Host spectral (Harvard · EDSM cohort vs journal)",
          parsedCohort.spectralSlot,
          journalHost.spectralLetter,
          "spectral",
          st,
        ),
      );
    }
  }

  if (!statsHaveMkAxis(stats, "subclass") && parsedCohort.subclass != null && journalHost.subclass != null) {
    const st = stellarSubclassStepDistance(parsedCohort.subclass, journalHost.subclass);
    if (st != null) {
      out.push(
        synthetic(
          "host.compare.edsm.subclass",
          "Host subclass (0–9 · EDSM cohort vs journal)",
          String(parsedCohort.subclass),
          String(journalHost.subclass),
          "subclass",
          st,
        ),
      );
    }
  }

  if (!statsHaveMkAxis(stats, "luminosity") && parsedCohort.luminosity && journalHost.luminosity) {
    const st = yerkesLuminosityStepDistance(parsedCohort.luminosity, journalHost.luminosity);
    if (st != null) {
      out.push(
        synthetic(
          "host.compare.edsm.luminosity_yerkes",
          "Host luminosity (Yerkes · EDSM cohort vs journal)",
          parsedCohort.luminosity,
          journalHost.luminosity,
          "luminosity",
          st,
        ),
      );
    }
  }

  return out;
}
