/**
 * The gates on the body itself: planet class, landable, volcanism and surface gravity (split out of
 * speciesMatchesExcludingTempPressure, 1.4.4 §4). Each appends to the run's lists in the order the code always did.
 */
import { journalSurfaceGravityToG } from "../shared/journalPhysics.js";
import { gameGravityLimitG } from "../shared/gameLimits.js";
import { observedAtGravity } from "./speciesGravityObservations.js";
import { GENUS_DATA_DIR_REQUIRING_VOLCANISM } from "../shared/speciesSpawnConditionCards.js";
import { observedOnPlanetClass } from "./speciesPlanetClassObservations.js";
import { observedWithVolcanism } from "./speciesVolcanismObservations.js";
import { NUMERIC_GATE_TOLERANCE, rangeFit } from "./matchSpeciesBands.js";
import { volcanismJournalMatchesFragments } from "../shared/volcanismMatch.js";
import { isBacteriumSpeciesEntry } from "../shared/speciesBacterium.js";
import { DEMOTED_NOTE } from "./demotionPasses.js";
import { codexListMeansAll, journalReportsAnyVolcanism, type GateRun } from "./matchSpeciesGateRun.js";

/** The planet class: a scan without one fails, and the codex list demotes unless the corpus has seen the class. */
export function planetClassGate(run: GateRun): void {
  const { entry, scan, c, failures, reasons } = run;
  if (!scan.PlanetClass) {
    failures.push({ field: "PlanetClass", detail: "No planet class in scan" });
  }

  if (!c.planetClassAnyOf || c.planetClassAnyOf.length === 0) {
    if (!isBacteriumSpeciesEntry(entry)) {
      failures.push({
        field: "PlanetClass",
        detail:
          "Database entry must include planetClassAnyOf (e.g. High metal content body) — this species cannot be matched.",
      });
    } else {
      reasons.push({
        field: "PlanetClass",
        detail: `${scan.PlanetClass ?? "—"} · bacterium rows use atmosphere gates only`,
      });
    }
  } else if (
    scan.PlanetClass &&
    !codexListMeansAll(c.planetClassAnyOf) &&
    !c.planetClassAnyOf.includes(scan.PlanetClass)
  ) {
    /**
     * Not a wall, and since the miss log spoke, not even a demotion when the corpus disagrees.
     *
     * Measured against the feeder's observed habitats this list rejected 4.14% of the bodies where
     * the species was actually found (1,046 of 25,289), and the pattern is systematic: High metal
     * content body is missing from the allowed list of almost every Tussock, Osseus and Fungoida
     * species, which is 3-32% of where those species really grow. §6 made it soft. The miss log then
     * recorded 15 real finds sitting in the demoted tier for exactly this reason — Tussock capillum
     * on a Rocky ice body five times, a class holding 67% of that species' observed bodies — so
     * observation now overrules the row outright, as it does for the host star (§27).
     */
    const observedHere = observedOnPlanetClass(entry, scan.PlanetClass);
    if (observedHere) {
      reasons.push({
        field: "PlanetClass",
        detail: `${scan.PlanetClass} — outside the codex list, but ${observedHere.observations} of ${observedHere.total} observed bodies (${Math.round(observedHere.share * 100)}%) are this class.`,
      });
    } else {
      failures.push({
        field: "PlanetClass",
        soft: true,
        detail: `Codex lists ${c.planetClassAnyOf.join(", ")}; journal has “${scan.PlanetClass}”. ${DEMOTED_NOTE}`,
      });
    }
  } else if (scan.PlanetClass) {
    reasons.push({
      field: "PlanetClass",
      detail: codexListMeansAll(c.planetClassAnyOf)
        ? `${scan.PlanetClass} (codex allows ALL body classes)`
        : scan.PlanetClass,
    });
  }
}

/** Landable, where the species asks for it. */
export function landableGate(run: GateRun): void {
  const { scan, c, failures, reasons } = run;
  if (c.landable === true && scan.Landable === false) {
    failures.push({ field: "Landable", detail: "Body not landable in journal" });
  }
  if (c.landable === true && scan.Landable) {
    reasons.push({ field: "Landable", detail: "Yes" });
  }
}

/** Volcanism: that there is any where the genus or the row requires it, and which kind where the row lists one. */
export function volcanismGate(run: GateRun): void {
  const { entry, scan, c, failures, reasons } = run;
  const genusNeedsVolcano = GENUS_DATA_DIR_REQUIRING_VOLCANISM.has(entry.genusDataDir);
  const criteriaVolcanoFragments = !!(c.volcanismIncludes && c.volcanismIncludes.length > 0);
  const explicitVolcanoRequired = c.volcanismActiveRequired === true;

  /**
   * What the corpus has watched this species grow with, which overrules both codex claims about
   * volcanism — that there is any, and which kind (§42).
   *
   * Bacterium tela is why the first claim needs overruling: its codex row requires volcanism and 177
   * of its 214 observed bodies have none. Fumerola extremus is why the second does: 10 of its 43 are
   * metallic magma, which its fragment list does not admit.
   *
   * The observation compares the type and drops the intensity, so it stays out where the row's own
   * list names one: Amphora's "Major Metallic Magma" was measured on intensity (all 926 known bodies
   * major, none minor; 2026-10-14), and a minor metallic magma body is not rescued by them.
   */
  const intensityListed =
    criteriaVolcanoFragments && c.volcanismIncludes!.every((f) => /^\s*(major|minor)\s/i.test(f));
  const volcanismSeen = intensityListed ? null : observedWithVolcanism(entry, scan.Volcanism);

  if (
    (genusNeedsVolcano || criteriaVolcanoFragments || explicitVolcanoRequired) &&
    !journalReportsAnyVolcanism(scan)
  ) {
    /**
     * Deliberately *not* rescued by observation, unlike the type below.
     *
     * Bacterium tela has 177 of 214 observed bodies with no volcanism against a codex row that
     * requires some, so the row looks as wrong as the others in this family. Overruling it was built
     * and measured: one more species found, 0.96 more candidates on every body, and precision down
     * 6.6 points — "requires volcanism" is load-bearing across many species at once in a way the
     * type list is not.
     */
    {
      failures.push({
        field: "Volcanism",
        detail: genusNeedsVolcano
          ? "This genus requires active volcanism; journal has an empty or missing Volcanism field (treated as no volcanism)."
          : explicitVolcanoRequired && !criteriaVolcanoFragments
            ? "Species criteria require active volcanism; journal has none listed."
            : `Species criteria require volcanism (${(c.volcanismIncludes ?? []).join(" / ")}); journal has no volcanism listed.`,
      });
    }
  }

  if (criteriaVolcanoFragments) {
    const okV = volcanismJournalMatchesFragments(scan.Volcanism, c.volcanismIncludes!);
    if (okV) {
      reasons.push({ field: "Volcanism", detail: scan.Volcanism || "" });
    } else if (volcanismSeen) {
      reasons.push({
        field: "Volcanism",
        detail: `${scan.Volcanism || "(none)"} — outside the codex list, but ${volcanismSeen.observations} of ${volcanismSeen.total} observed bodies for this species have it.`,
      });
    } else {
      failures.push({
        field: "Volcanism",
        detail: `Need fragment: ${c.volcanismIncludes!.join(" / ")}; journal: ${scan.Volcanism || "(empty)"}`,
      });
    }
  } else if (genusNeedsVolcano && journalReportsAnyVolcanism(scan)) {
    reasons.push({ field: "Volcanism", detail: scan.Volcanism || "" });
  }
}

/** Surface gravity against the codex band, with the game's limit behind a rounded maximum. */
export function gravityGate(run: GateRun): void {
  const { entry, scan, c, failures, reasons } = run;
  const gRaw = scan.SurfaceGravity;
  if (c.surfaceGravity && gRaw !== undefined) {
    const g = journalSurfaceGravityToG(gRaw);
    const fit = rangeFit(g, c.surfaceGravity.min, gameGravityLimitG(c.surfaceGravity.max));
    /**
     * Observation overrules the codex band, the fifth field to get it (§43). Unlike the four before
     * it this gate was never fatal — outside by under {@link NUMERIC_GATE_TOLERANCE} already only
     * demoted — so the rescue moves a row out from behind "show unlikely", and only for a gravity
     * the corpus has actually clustered observations at.
     */
    const observedHere = fit === "in" ? null : observedAtGravity(entry, g);
    if (observedHere) {
      reasons.push({
        field: "SurfaceGravity",
        detail: `${g.toFixed(3)} g — outside ${c.surfaceGravity.min ?? "−∞"}…${c.surfaceGravity.max ?? "∞"}, but ${observedHere.observations} of ${observedHere.total} observed bodies for this species are between ${observedHere.binLowG.toFixed(3)} and ${observedHere.binHighG.toFixed(3)} g.`,
      });
    } else if (fit !== "in") {
      failures.push({
        field: "SurfaceGravity",
        ...(fit === "near" ? { soft: true } : {}),
        detail: `${g.toFixed(3)} g (journal ${gRaw.toFixed(2)} m/s²) outside ${c.surfaceGravity.min ?? "−∞"}…${c.surfaceGravity.max ?? "∞"}${fit === "near" ? `, by under ${NUMERIC_GATE_TOLERANCE * 100}%. ${DEMOTED_NOTE}` : ""}`,
      });
    } else {
      reasons.push({
        field: "SurfaceGravity",
        detail: `${g.toFixed(3)} g (${gRaw.toFixed(2)} m/s²)`,
      });
    }
  }
}
