/**
 * Every criterion of one species against one body: the gates (matchSpeciesGates.ts) plus temperature and
 * pressure (split out of matchSpecies.ts, 1.4.4 §4: moves only).
 */
import type { PlanetScan, SpeciesEntry, SpeciesMatchContext, MatchReason } from "../shared/types.js";
import { orbitsAStar } from "./orbitUtils.js";
import { atmosphereTypeKey } from "./speciesCriterionParser.js";
import {
  describePresenceBranches,
  evaluatePresenceBranch,
  describeBodyForPresence,
  presenceReportsAnyVolcanism,
} from "../shared/presenceBranches.js";
import { LIGHT_SECOND_METERS, journalPressureToAtm } from "../shared/journalPhysics.js";
import { gameTemperatureCeilingK } from "../shared/gameLimits.js";
import {
  normalizeScanAtmosphereForMatch,
  atmosphereCompositionKey,
  atmosphereTypeKeyOf,
} from "../shared/scanAtmosphereMatch.js";
import {
  MIN_TEMPERATURE_OBSERVATIONS,
  NEAR_TEMPERATURE_WINDOW_K,
  observedAtTemperature,
} from "./speciesTemperatureObservations.js";
import { observedEnvelopeFactor } from "./observedEnvelope.js";
import { firmTemperatureEdge, pastFirmEdge } from "./firmTemperatureEdges.js";
import { eddnSeenThisFarOut } from "./eddnTemperatureRange.js";
import {
  describeTempBand,
  NUMERIC_GATE_TOLERANCE,
  rangeFit,
  tempBandsOverlapWithinTolerance,
  speciesTempBand,
  sightingsBeyondEdge,
  speciesNeedsTemperatureGate,
  tempBandsOverlap,
  type PlanetTemperatureBand,
} from "./matchSpeciesBands.js";
import { DEMOTED_NOTE, OBSERVED_TEMP_TOLERANCE_K } from "./demotionPasses.js";
import { LOGGED_HERE, sourceAndNotes, speciesMatchesExcludingTempPressure, type CriteriaMatchResult } from "./matchSpeciesGates.js";

const STAR_ORBIT_FACTOR = 0.15;

export function speciesMatchesCriteria(
  entry: SpeciesEntry,
  scan: PlanetScan,
  planetTempBand: PlanetTemperatureBand | null,
  estimatedRange: { tMin: number; tMax: number; tMid: number } | null,
  matchContext?: SpeciesMatchContext | null,
): CriteriaMatchResult {
  const base = speciesMatchesExcludingTempPressure(entry, scan, matchContext);
  const failures: MatchReason[] = base.ok ? [] : [...base.reasons];
  const basePassed = base.ok ? base.reasons : (base.passed ?? []);
  const extraOkReasons: MatchReason[] = [];
  const c = entry.criteria;

  /*
    Presence branches, evaluated before anything else this function adds.

    They live here rather than in `speciesMatchesExcludingTempPressure` only because a branch may
    read the temperature band, which that function does not receive. Nothing about the verdict is
    conditional on the gates around it: a body that satisfies no branch does not have the species,
    whatever else it agrees with.
  */
  if (c.presenceAnyOf?.length) {
    let passedBranch: string | null = null;
    for (const branch of c.presenceAnyOf) {
      const why = evaluatePresenceBranch(branch, scan, planetTempBand);
      if (why) {
        passedBranch = why;
        break;
      }
    }
    if (passedBranch) {
      extraOkReasons.push({ field: "Presence", detail: passedBranch });
    } else {
      failures.push({
        field: "Presence",
        detail: `${describePresenceBranches(c.presenceAnyOf)} — none satisfied: ${describeBodyForPresence(scan)}`,
      });
    }
  }

  if (speciesNeedsTemperatureGate(c)) {
    const band = speciesTempBand(c, scan)!;
    if (!planetTempBand) {
      failures.push({
        field: "SurfaceTemperature",
        detail:
          "This species defines a temperature range — need SurfaceTemperature (or a mappable PlanetClass) to estimate the surface band.",
      });
    } else if (!tempBandsOverlap(planetTempBand, band)) {
      // Our surface temperature is frequently an estimate, not a measurement; a 2% gap is inside the
      // estimator's own error, never mind the codex rounding.
      const near = tempBandsOverlapWithinTolerance(planetTempBand, band);
      const speciesRange = describeTempBand(band);
      const measured = scan.SurfaceTemperature != null && !Number.isNaN(scan.SurfaceTemperature);
      const estNote = measured
        ? `Journal reads ${planetTempBand.minK.toFixed(1)} K; species range is ${speciesRange}.`
        : estimatedRange
          ? `No journal temperature — estimated band ${planetTempBand.minK}–${planetTempBand.maxK} K (mid ~${estimatedRange.tMid} K) does not overlap species ${speciesRange}.`
          : `Planet band ${planetTempBand.minK}–${planetTempBand.maxK} K does not overlap species range.`;
      /**
       * Observation overrules the codex band, as it does for the host star (§27) and the planet
       * class (§40). Fungoida stabitis is the case: codex 180–195 K, found nine times above 424 K,
       * and the corpus holds 945 bodies for it spanning 79–467 K.
       */
      const observedHere = observedAtTemperature(entry, scan.SurfaceTemperature);
      const edgeCheck = observedHere
        ? sightingsBeyondEdge(
            entry,
            observedHere,
            scan.SurfaceTemperature!,
            c.surfaceTemperatureK?.min,
            gameTemperatureCeilingK(c.surfaceTemperatureK?.max, scan),
          )
        : null;
      // No fine histogram to ask: the display bin answers, as it always did.
      const beyond =
        !!edgeCheck &&
        (!edgeCheck.straddles || edgeCheck.near === null || edgeCheck.near >= MIN_TEMPERATURE_OBSERVATIONS);
      // A rescue reaches only as far as the EDDN year has seen the species (eddnTemperatureRange.ts, 1.2.18 Part 2).
      const eddn = observedHere
        ? eddnSeenThisFarOut(
            entry.id,
            scan.SurfaceTemperature!,
            c.surfaceTemperatureK?.min,
            gameTemperatureCeilingK(c.surfaceTemperatureK?.max, scan),
          )
        : null;
      if (observedHere && beyond && eddn && !eddn.seen && eddn.range) {
        failures.push({
          field: "SurfaceTemperature",
          soft: true,
          detail:
            `${scan.SurfaceTemperature!.toFixed(1)} K — outside the codex ${speciesRange}, and none of its ` +
            `${eddn.range.bodies.toLocaleString("en-US")} bodies in a year of EDDN finds grew this far out ` +
            `(${eddn.range.minK.toFixed(1)}–${eddn.range.maxK.toFixed(1)} K). ${DEMOTED_NOTE}`,
        });
      } else if (observedHere && beyond) {
        extraOkReasons.push({
          field: "SurfaceTemperature",
          detail: `${scan.SurfaceTemperature!.toFixed(1)} K — outside the codex ${speciesRange}, but ${observedHere.observations} of ${observedHere.total} observed bodies sit between ${observedHere.binLowK.toFixed(0)} and ${observedHere.binHighK.toFixed(0)} K.`,
        });
      } else if (observedHere) {
        failures.push({
          field: "SurfaceTemperature",
          soft: true,
          detail:
            `${scan.SurfaceTemperature!.toFixed(1)} K — outside the codex ${speciesRange}, and only ` +
            `${Math.round(edgeCheck?.near ?? 0)} of ${observedHere.total} observed bodies sit within ` +
            `${NEAR_TEMPERATURE_WINDOW_K} K of it on this side of the edge. ${DEMOTED_NOTE}`,
        });
      } else {
        failures.push({
          field: "SurfaceTemperature",
          ...(near ? { soft: true } : {}),
          detail: near ? `${estNote} Within ${NUMERIC_GATE_TOLERANCE * 100}%. ${DEMOTED_NOTE}` : estNote,
        });
      }
    } else {
      const surf = scan.SurfaceTemperature;
      const bandTxt =
        surf != null && !Number.isNaN(surf)
          ? `${surf.toFixed(1)} K (journal) is inside the species range`
          : `Estimated band ${planetTempBand.minK}–${planetTempBand.maxK} K overlaps the species range (no journal reading)`;
      // Exactly on a ceiling a sibling starts at: the edge is the sibling's (attachSharedTemperatureEdges).
      if (entry.temperatureCeilingSharedWith && surf != null && surf === band.hi) {
        failures.push({
          field: "SurfaceTemperature",
          soft: true,
          detail:
            `${surf.toFixed(1)} K is exactly where ${entry.temperatureCeilingSharedWith}'s range begins; recorded bodies ` +
            `at a shared edge are the species that starts there. ${DEMOTED_NOTE}`,
        });
      } else {
        extraOkReasons.push({ field: "SurfaceTemperature", detail: bandTxt });
      }
    }
  } else if (scan.SurfaceTemperature != null) {
    extraOkReasons.push({
      field: "SurfaceTemperature",
      detail: `${scan.SurfaceTemperature.toFixed(1)} K (no species temp gate)`,
    });
  }

  /*
    The measured band: where the species actually lives, inside the codex band. Soft always — it is
    the record, and the record's edges are not impossibilities. See SpeciesCriterion.softTemperatureK.
  */
  const softBand = c.softTemperatureK;
  const tMeasured = scan.SurfaceTemperature;
  if (softBand && typeof tMeasured === "number" && Number.isFinite(tMeasured)) {
    const below = softBand.min !== undefined && tMeasured < softBand.min;
    const above = softBand.max !== undefined && tMeasured > softBand.max;
    if (below || above) {
      failures.push({
        field: "SurfaceTemperature",
        card: "soft-temp",
        soft: true,
        detail:
          `${tMeasured.toFixed(1)} K is ${above ? `above ${softBand.max}` : `below ${softBand.min}`} K, ` +
          `where this species is rarely recorded even though the codex allows it. ${DEMOTED_NOTE}`,
      });
    }
  }

  /*
    The measured orbit ceiling: how wide an orbit round its parent the species is recorded on. Soft
    always, for the same reason as the measured temperature band. See SpeciesCriterion.softMaxSemiMajorAxisLs.
  */
  const smaMax = c.softMaxSemiMajorAxisLs;
  const sma = scan.SemiMajorAxis;
  let orbitFactor: number | undefined;
  // The context reads the exploration record's Parents; a scan that carries its own is the fallback.
  const roundAStar =
    matchContext?.orbitsAStar ?? orbitsAStar((scan as unknown as Record<string, unknown>).Parents);
  if (smaMax !== undefined && roundAStar) {
    /*
      A planet round a star, where a moon-grower is rarer but does grow (owner, 2026-10-09: 926 of
      27,415 Concha labiata bodies in a year of EDDN, 3.4 %; renibus, which shares its climate, 22 %).
      Kept in the list at that ratio of chance, so renibus still ranks first, instead of being
      demoted: the demotion was a miss on every one of them.
    */
    orbitFactor = STAR_ORBIT_FACTOR;
    extraOkReasons.push({
      field: "Orbit",
      card: "soft-orbit",
      detail: `Orbits a star, not a planet: this species grows on close moons, and on a planet round a star about ${Math.round(
        STAR_ORBIT_FACTOR * 100,
      )} % as often — kept at that chance.`,
    });
  } else if (smaMax !== undefined && typeof sma === "number" && Number.isFinite(sma) && sma > 0) {
    const ls = sma / LIGHT_SECOND_METERS;
    if (ls > smaMax) {
      failures.push({
        field: "Orbit",
        card: "soft-orbit",
        soft: true,
        detail:
          `Orbits its parent at ${ls >= 100 ? Math.round(ls).toLocaleString("en-US") : ls.toFixed(1)} ls; this species is rarely ` +
          `recorded beyond ${smaMax} ls — it grows on close moons. ${DEMOTED_NOTE}`,
      });
    }
  }

  // Measured absence of volcanism (SpeciesCriterion.softNoVolcanism). Abstains without a volcanism field.
  if (
    c.softNoVolcanism &&
    scan.Volcanism !== undefined &&
    scan.Volcanism !== null &&
    presenceReportsAnyVolcanism(scan)
  ) {
    failures.push({
      field: "Volcanism",
      card: "soft-volcanism",
      soft: true,
      detail: `${String(scan.Volcanism).trim()} — this species is almost never recorded on a volcanic body. ${DEMOTED_NOTE}`,
    });
  }

  const linkedMax = gameTemperatureCeilingK(c.whenAtmosphereLinkedMaxTempK, scan);
  const linkedMin = c.whenAtmosphereLinkedMinTempK;
  const linkedAtmo = c.whenAtmosphereLinkedAtmosphereAnyOf;
  if (linkedMax !== undefined || linkedMin !== undefined) {
    const applies = linkedAtmo?.length
      ? (() => {
          const atmoNorm = normalizeScanAtmosphereForMatch(scan);
          const scanKey = atmosphereCompositionKey(atmoNorm);
          const vacuumAllowed = linkedAtmo.some((a) => !(a ?? "").trim());
          if (!atmoNorm && vacuumAllowed) return true;
          return linkedAtmo.some((a) => {
            if (!a?.trim()) return false;
            if (a === atmoNorm) return true;
            if (a.toLowerCase() === atmoNorm.toLowerCase()) return true;
            return atmosphereCompositionKey(a) === scanKey;
          });
        })()
      : !!c.atmosphereTypeAnyOf?.length;

    if (applies) {
      if (!planetTempBand) {
        failures.push({
          field: "SurfaceTemperature",
          card: "linked-temp-cap",
          detail:
            "Atmosphere-linked temperature cap needs SurfaceTemperature (or a mappable PlanetClass) to estimate the surface band.",
        });
      } else if (
        (linkedMax !== undefined && planetTempBand.maxK > linkedMax) ||
        (linkedMin !== undefined && planetTempBand.minK < linkedMin)
      ) {
        /**
         * Observation overrules the atmosphere-linked band, exactly as it overrules the flat one.
         *
         * The flat path has done this since section 27 -- Fungoida stabitis reads 180-195 K in the
         * codex and has been found nine times above 424 K -- and the linked path did not, purely
         * because no species had needed it yet. Moving Concha renibus onto the linked keys exposed
         * the asymmetry: one body where the commander actually found it fell out of the shown tier,
         * not because the rule changed but because the rescue was missing on this branch.
         *
         * So the owner's codex band is the default and measured reality still wins over it. Anything
         * else would make the correct rule score worse than the wrong one.
         */
        const observedLinkedRaw = observedAtTemperature(entry, scan.SurfaceTemperature);
        // Same rule as the flat band: a bin straddling the linked edge is not evidence for this side.
        const linkedCheck = observedLinkedRaw
          ? sightingsBeyondEdge(entry, observedLinkedRaw, scan.SurfaceTemperature!, linkedMin, linkedMax)
          : null;
        const linkedEddn = observedLinkedRaw
          ? eddnSeenThisFarOut(entry.id, scan.SurfaceTemperature!, linkedMin, linkedMax, "linked")
          : null;
        const observedLinked =
          observedLinkedRaw &&
          linkedCheck &&
          (!linkedCheck.straddles ||
            linkedCheck.near === null ||
            linkedCheck.near >= MIN_TEMPERATURE_OBSERVATIONS) &&
          linkedEddn?.seen !== false
            ? observedLinkedRaw
            : null;
        if (observedLinkedRaw && !observedLinked && linkedEddn?.seen === false && linkedEddn.range) {
          failures.push({
            field: "SurfaceTemperature",
            card: "linked-temp-cap",
            soft: true,
            detail:
              `${(scan.SurfaceTemperature ?? 0).toFixed(0)} K is outside the codex band for this atmosphere, and none ` +
              `of its ${linkedEddn.range.bodies.toLocaleString("en-US")} bodies in a year of EDDN finds grew this far out ` +
              `(${linkedEddn.range.minK.toFixed(1)}–${linkedEddn.range.maxK.toFixed(1)} K). ${DEMOTED_NOTE}`,
          });
        } else if (observedLinkedRaw && !observedLinked) {
          failures.push({
            field: "SurfaceTemperature",
            card: "linked-temp-cap",
            soft: true,
            detail:
              `${(scan.SurfaceTemperature ?? 0).toFixed(0)} K is outside the codex band for this atmosphere, and only ` +
              `${Math.round(linkedCheck?.near ?? 0)} observed bodies sit within ${NEAR_TEMPERATURE_WINDOW_K} K of it on this side of the edge. ${DEMOTED_NOTE}`,
          });
        } else if (observedLinked) {
          extraOkReasons.push({
            field: "SurfaceTemperature",
            card: "linked-temp-cap",
            detail: `${(scan.SurfaceTemperature ?? 0).toFixed(0)} K is outside the codex band for this atmosphere, but ${observedLinked.observations} of ${observedLinked.total} observed bodies for this species sit at this temperature.`,
          });
        } else if (linkedMax !== undefined && planetTempBand.maxK > linkedMax) {
          const near = rangeFit(planetTempBand.maxK, undefined, linkedMax) === "near";
          failures.push({
            field: "SurfaceTemperature",
            card: "linked-temp-cap",
            ...(near ? { soft: true } : {}),
            detail: `With matching atmosphere, codex caps the mean band at ≤ ${linkedMax} K (estimated band max ${planetTempBand.maxK.toFixed(0)} K).${near ? ` Within ${NUMERIC_GATE_TOLERANCE * 100}%. ${DEMOTED_NOTE}` : ""}`,
          });
        } else if (linkedMin !== undefined && planetTempBand.minK < linkedMin) {
          /**
           * The floor half of the band, and it only exists because a species had one.
           *
           * Concha renibus reads 180-195 K **for carbon dioxide only**; water atmospheres carry no
           * temperature rule at all. Written as a flat range it gated water bodies at 438 K that the
           * codex never meant to exclude, and the only thing keeping the species visible on them was
           * an observation histogram — which vanished the moment a rebuild dropped it.
           */
          const near = rangeFit(planetTempBand.minK, linkedMin, undefined) === "near";
          failures.push({
            field: "SurfaceTemperature",
            card: "linked-temp-cap",
            ...(near ? { soft: true } : {}),
            detail: `With matching atmosphere, codex floors the mean band at ≥ ${linkedMin} K (estimated band min ${planetTempBand.minK.toFixed(0)} K).${near ? ` Within ${NUMERIC_GATE_TOLERANCE * 100}%. ${DEMOTED_NOTE}` : ""}`,
          });
        }
      } else {
        const atNote = linkedAtmo?.length ? ` (${linkedAtmo.join(" / ")})` : "";
        extraOkReasons.push({
          field: "SurfaceTemperature",
          card: "linked-temp-cap",
          detail:
            linkedMin !== undefined && linkedMax !== undefined
              ? `Atmosphere-linked band ${linkedMin}–${linkedMax} K satisfied (estimated ${planetTempBand.minK.toFixed(0)}–${planetTempBand.maxK.toFixed(0)} K)${atNote}`
              : linkedMin !== undefined
                ? `Atmosphere-linked floor ≥ ${linkedMin} K satisfied (band min ${planetTempBand.minK.toFixed(0)} K)${atNote}`
                : `Atmosphere-linked cap ≤ ${linkedMax} K satisfied (band max ${planetTempBand.maxK.toFixed(0)} K)${atNote}`,
        });
      }
    }
  }

  /*
    A pressure range, in atmospheres — the unit the species rows write.

    The scan does not always speak it: a journal `Scan` writes **pascals** and a body hydrated from
    EDSM or Spansh arrives in atmospheres. Compared raw, a 0.005 atm body read from the journal is
    "506" and clears any minimum a row could write, so the gate could only ever fire on hydrated
    data. `journalPressureToAtm` is the conversion the rest of the app already uses.

    **Soft when it is outside** (a scan without a pressure is a hard miss). A pressure band is a measured separator, not an impossibility: Osseus
    discus lives above ~0.01 atm on 99 % of its bodies and spiralis below it on 99 %, and the 1 % on
    the wrong side are real plants. A hard gate hid them; this demotes them with the reason shown.
  */
  const rawP = scan.SurfacePressure;
  if (c.surfacePressure && (c.surfacePressure.min !== undefined || c.surfacePressure.max !== undefined)) {
    if (rawP === undefined || rawP === null) {
      failures.push({
        field: "SurfacePressure",
        card: "surface-pressure",
        detail: "This species defines a pressure range — need SurfacePressure from the detailed scan.",
      });
    } else {
      const p = journalPressureToAtm(rawP);
      const fit = rangeFit(p, c.surfacePressure.min, c.surfacePressure.max);
      const shown = p < 0.01 ? p.toFixed(4) : p.toFixed(3);
      if (fit !== "in") {
        failures.push({
          field: "SurfacePressure",
          card: "surface-pressure",
          soft: true,
          detail: `${shown} atm outside ${c.surfacePressure.min ?? "−∞"}–${c.surfacePressure.max ?? "∞"} atm${fit === "near" ? `, by under ${NUMERIC_GATE_TOLERANCE * 100}%` : ""}. ${DEMOTED_NOTE}`,
        });
      } else {
        extraOkReasons.push({ field: "SurfacePressure", card: "surface-pressure", detail: `${shown} atm` });
      }
    }
  }

  // A ceiling for one atmosphere only (Crystalline Shards on thin carbon dioxide; 2026-10-10).
  if (c.maxPressureByAtmosphere && rawP !== undefined && rawP !== null) {
    const here = atmosphereTypeKeyOf(scan);
    const cap = Object.entries(c.maxPressureByAtmosphere).find(([k]) => atmosphereTypeKey(k) === here)?.[1];
    if (cap !== undefined) {
      const p = journalPressureToAtm(rawP);
      const shown = p < 0.01 ? p.toFixed(4) : p.toFixed(3);
      if (p > cap) {
        failures.push({
          field: "SurfacePressure",
          card: "pressure-by-atmosphere",
          soft: true,
          detail: `${shown} atm on ${scan.AtmosphereType}, over the ${cap} atm it has been found at on this atmosphere. ${DEMOTED_NOTE}`,
        });
      } else {
        extraOkReasons.push({
          field: "SurfacePressure",
          card: "pressure-by-atmosphere",
          detail: `${shown} atm (up to ${cap} on ${scan.AtmosphereType})`,
        });
      }
    }
  }

  /*
    Outside the range this species has actually been found in — a demotion, never a gate.

    It runs last, on a row that has cleared every codex gate, and it only ever adds a *soft* failure:
    the row leaves the default panel and waits one click away with this sentence attached. Nothing is
    excluded, which is the entire difference between this and replacing the gate.

    Replacing it was measured and is worse on every headline — recall 97.9 to 97.4 %, value-weighted
    97.4 to 97.0 %, precision 43.2 to 39.4 % on *more* candidates. The codex bands are deliberately
    wider than anything yet observed and that width earns its keep. Used softly the same numbers pay:
    decidable bodies 497 to 527 (35.1 to 37.2 %), mean ambiguity 4.80 to 4.71 genera, and the two
    tiers together do not move at all — 616 found and 9 missed either way. Three species step out of
    the default panel and none is lost.

    Skipped entirely when the species has no envelope: under twenty bodies is a handful of anecdotes,
    and demoting a row against three observations would assert more than we know.
  */
  let envelopeFactor: number | undefined;
  const envelope = entry.observedTemperatureK;
  const tHere = scan.SurfaceTemperature;
  /*
    Past a firm edge (firmTemperatureEdges.ts): a wall the EDDN year never saw the species cross, so no tolerance,
    and its own field so the signal-count rescue does not take it back first as it does envelope rows. Still a
    demotion: a DSS that names the genus can bring it back.
  */
  const firm = typeof tHere === "number" && Number.isFinite(tHere) && failures.length === 0 ? firmTemperatureEdge(entry.id) : undefined;
  const past = firm ? pastFirmEdge(firm, tHere!) : null;
  if (firm && past) {
    failures.push({
      field: "FirmTemperature",
      soft: true,
      detail:
        `${tHere!.toFixed(2)} K is ${past.side === "below" ? "under" : "over"} the ${past.edgeK.toFixed(1)} K edge none of its ` +
        `${firm.bodies.toLocaleString("en-US")} bodies in a year of EDDN finds crossed. ${DEMOTED_NOTE}`,
    });
  }
  // See OBSERVED_TEMP_TOLERANCE_K: an envelope edge is a recorded body, not a wall.
  if (envelope && typeof tHere === "number" && Number.isFinite(tHere) && failures.length === 0) {
    const outside =
      tHere < envelope.min - OBSERVED_TEMP_TOLERANCE_K || tHere > envelope.max + OBSERVED_TEMP_TOLERANCE_K;
    const factor = outside ? observedEnvelopeFactor(entry.id) : undefined;
    if (outside && factor !== undefined) {
      // Kept, at how much less likely the corpus says it is out here than its siblings are.
      envelopeFactor = factor;
      extraOkReasons.push({
        field: "ObservedTemperature",
        soft: factor < 1,
        detail:
          `${tHere.toFixed(1)} K is outside the ${envelope.min.toFixed(0)}–${envelope.max.toFixed(0)} K ` +
          `range of its ${envelope.count} profile bodies` +
          (factor < 1
            ? `; kept at ×${factor} chance, as rare out here as the corpus has it.`
            : `; the corpus finds it out here as often as its siblings.`),
      });
    } else if (outside) {
      failures.push({
        // Its own field name, not "SurfaceTemperature": the signal-count rescue has to be able to
        // tell this from a codex-gate near miss, and it reads better in the tooltip besides.
        field: "ObservedTemperature",
        soft: true,
        detail:
          `${tHere.toFixed(1)} K is outside the ${envelope.min.toFixed(0)}–${envelope.max.toFixed(0)} K ` +
          `range this species has been found in across ${envelope.count} bodies. ` +
          `The codex band still allows it. ${DEMOTED_NOTE}`,
      });
    }
  }

  // The region objection was the only one: logged here, it grows here.
  const lifted = failures.length === 1 ? LOGGED_HERE.get(failures[0]!) : undefined;
  if (lifted) failures.length = 0;

  if (failures.length > 0) {
    return {
      ok: false,
      reasons: failures,
      softOnly: failures.every((f) => f.soft === true),
      passed: [...basePassed, ...extraOkReasons],
    };
  }

  const ok = { ok: true, reasons: lifted ? [...basePassed, lifted, ...sourceAndNotes(entry), ...extraOkReasons] : [...base.reasons, ...extraOkReasons] };
  const pf =
    base.presenceFactor !== undefined || envelopeFactor !== undefined || orbitFactor !== undefined
      ? (base.presenceFactor ?? 1) * (envelopeFactor ?? 1) * (orbitFactor ?? 1)
      : undefined;
  return pf !== undefined ? { ...ok, presenceFactor: pf } : ok;
}
