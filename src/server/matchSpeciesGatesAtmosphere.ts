/**
 * The gates on the air: the atmosphere list, the gas shares, a gas the genus needs, and thin or thick (split out of
 * speciesMatchesExcludingTempPressure, 1.4.4 §4). Each appends to the run's lists in the order the code always did.
 */
import { REQUIRED_GAS_MIN_SHARE_PCT, requiredAtmosphereShare, gasSharePercent } from "../shared/atmosphereGasShare.js";
import { presenceReportsAnyVolcanism } from "../shared/presenceBranches.js";
import { THIN_ATMOSPHERE_MAX_ATM } from "../shared/journalPhysics.js";
import { observedUnderAtmosphere } from "./speciesAtmosphereObservations.js";
import { atmosphereListKey, atmosphereAllowlistMeansAnyThinCompositionOnly } from "../shared/scanAtmosphereMatch.js";
import { atmosphereBucketForEstimator } from "./planetTemperature.js";
import { NUMERIC_GATE_TOLERANCE, rangeFit } from "./matchSpeciesBands.js";
import { DEMOTED_NOTE, GAS_BAND_NOTE } from "./demotionPasses.js";
import { codexListMeansAll, type GateRun } from "./matchSpeciesGateRun.js";

/** The codex atmosphere list: any thin atmosphere, ALL, or named types, with the volcanic-only and observed rescues. */
export function atmosphereTypeGate(run: GateRun): void {
  const { entry, scan, c, ctx, atmoNorm, failures, reasons } = run;
  if (c.atmosphereTypeAnyOf?.length) {
    const allowed = c.atmosphereTypeAnyOf;
    if (atmosphereAllowlistMeansAnyThinCompositionOnly(allowed) && c.atmospherePressureCategory === "thin") {
      if (!atmoNorm) {
        failures.push({
          field: "AtmosphereType",
          detail:
            "Codex accepts any thin atmosphere — journal must report an atmosphere after detailed scan (got none / vacuum).",
        });
      } else {
        let thinOk = false;
        if (ctx?.surfacePressureAtm != null && Number.isFinite(ctx.surfacePressureAtm)) {
          thinOk = ctx.surfacePressureAtm <= THIN_ATMOSPHERE_MAX_ATM;
        } else {
          thinOk = atmosphereBucketForEstimator(scan) === "thin";
        }
        if (!thinOk) {
          const p = ctx?.surfacePressureAtm;
          // A pressure a couple of percent over the thin cutoff is the cutoff's own rounding.
          const near =
            p != null && Number.isFinite(p) && rangeFit(p, undefined, THIN_ATMOSPHERE_MAX_ATM) === "near";
          const detail =
            p != null && Number.isFinite(p)
              ? `Any thin atmosphere: ${p.toFixed(3)} atm exceeds thin cutoff (${THIN_ATMOSPHERE_MAX_ATM} atm after journal conversion).${near ? ` Within ${NUMERIC_GATE_TOLERANCE * 100}%. ${DEMOTED_NOTE}` : ""}`
              : `Any thin atmosphere: need DSS surface pressure ≤ ${THIN_ATMOSPHERE_MAX_ATM} atm, or AtmosphereType containing “Thin …”.`;
          failures.push({ field: "AtmosphereType", detail, ...(near ? { soft: true } : {}) });
        } else {
          reasons.push({
            field: "AtmosphereType",
            detail: `${scan.AtmosphereType?.trim() || atmoNorm} · any thin atmosphere`,
          });
        }
      }
    } else if (codexListMeansAll(allowed)) {
      reasons.push({
        field: "AtmosphereType",
        detail:
          atmoNorm === ""
            ? "(none / vacuum) · codex allows ALL atmospheres"
            : `${atmoNorm} · codex allows ALL atmospheres`,
      });
    } else {
      const vacuumAllowed = allowed.some((a) => !(a ?? "").trim());
      if (!atmoNorm && !vacuumAllowed) {
        failures.push({
          field: "AtmosphereType",
          detail:
            "This species defines allowed atmospheres — journal scan must include AtmosphereType after detailed scan.",
        });
      } else {
        // "-rich" kept apart: a list naming "CarbonDioxide" does not cover "CarbonDioxideRich" (atmosphereListKey).
        const listKey = atmosphereListKey(atmoNorm);
        const matches =
          (atmoNorm === "" && vacuumAllowed) ||
          (atmoNorm !== "" &&
            allowed.some((a) => {
              if (!a?.trim()) return false;
              if (a === atmoNorm) return true;
              if (a.toLowerCase() === atmoNorm.toLowerCase()) return true;
              return atmosphereListKey(a) === listKey;
            }));
        // Listed only with volcanism (SpeciesCriterion.volcanicOnlyAtmospheres).
        const volcanicOnly =
          !matches &&
          atmoNorm !== "" &&
          // The same "-rich kept apart" as the list (review R25): "Methane" here does not cover "MethaneRich".
          (c.volcanicOnlyAtmospheres ?? []).some((a) => atmosphereListKey(a) === listKey);
        // Volcanism must be reported, not merely unknown: every truth body on these atmospheres carries
        // a reading, and letting an unknown one through put gelata beside setisis on ~250 more slots.
        const volcanismKnownHere = scan.Volcanism !== undefined && scan.Volcanism !== null;
        if (volcanicOnly && !presenceReportsAnyVolcanism(scan)) {
          failures.push({
            field: "AtmosphereType",
            soft: true,
            detail: volcanismKnownHere
              ? `${atmoNorm} — this species grows on it only with volcanism, and this body has none. ${DEMOTED_NOTE}`
              : `${atmoNorm} — this species grows on it only with volcanism, and none is reported here. ${DEMOTED_NOTE}`,
          });
        } else if (volcanicOnly) {
          reasons.push({
            field: "AtmosphereType",
            detail: `${atmoNorm} — off the codex list, where this species grows only with volcanism: ${String(scan.Volcanism).trim()}.`,
          });
        } else if (!matches) {
          const allowedStr = allowed.map((a) => (a === "" ? "(no atmosphere)" : a)).join(", ");
          /**
           * Not a wall either. This list rejects only 0.33% of observed habitats (103 of 30,803), so
           * it is a far better list than the planet-class one - but Stratum tectonicas, the
           * highest-payout species in the game, grows in its canonical thin CO2 just 40.2% of the
           * time. A wall here hides the best find in exobiology on a body it really lives on.
           *
           * Nor even a demotion when the corpus has watched this species grow under the atmosphere
           * anyway (§44) — the last of the six fields to get the §27 treatment, and the most
           * cautious of them, because 0.33 % is a good list. The floor there rules out a mislabel
           * rather than weighing a distribution.
           */
          const observedHere = observedUnderAtmosphere(entry, atmoNorm);
          // A species that leaves its codex list only on volcanic ground: no volcanism, no rescue.
          const volcanismKnown = scan.Volcanism !== undefined && scan.Volcanism !== null;
          const rescueBarred =
            !!observedHere &&
            c.offListAtmosphereNeedsVolcanism === true &&
            volcanismKnown &&
            !presenceReportsAnyVolcanism(scan);
          if (observedHere?.eddnYearTotal != null) {
            failures.push({
              field: "AtmosphereType",
              soft: true,
              detail:
                `${atmoNorm} — outside the codex list; ${observedHere.observations} of ${observedHere.total} observed bodies ` +
                `are ${observedHere.label}, but none of its ${observedHere.eddnYearTotal.toLocaleString("en-US")} bodies in a ` +
                `year of EDDN finds. ${DEMOTED_NOTE}`,
            });
          } else if (observedHere && rescueBarred) {
            failures.push({
              field: "AtmosphereType",
              soft: true,
              detail:
                `${atmoNorm} — outside the codex list; this species is recorded off its list only on volcanic ` +
                `bodies, and this one has none. ${DEMOTED_NOTE}`,
            });
          } else if (observedHere) {
            reasons.push({
              field: "AtmosphereType",
              detail: `${atmoNorm} — outside the codex list, but ${observedHere.observations} of ${observedHere.total} observed bodies for this species are ${observedHere.label}.`,
            });
          } else {
            failures.push({
              field: "AtmosphereType",
              soft: true,
              detail: `Codex lists ${allowedStr}; got ${atmoNorm === "" ? "(none)" : atmoNorm}. ${DEMOTED_NOTE}`,
            });
          }
        } else {
          reasons.push({ field: "AtmosphereType", detail: atmoNorm === "" ? "(none / vacuum)" : atmoNorm });
        }
      }
    }
  }
}

/**
 * How much of the air is actually the gas — the question `AtmosphereType` cannot answer.
 *
 * The type names the **dominant** gas, and a trailing `Rich` means the named gas is there but
 * something else dominates: across 8,000 journal scans `NeonRich` air averages **5.5 % neon** and
 * never exceeds 49.74 %. Both the loader and `atmosphereCompositionKey` fold that suffix away,
 * which is right for most species and hides the only thing separating a few pairs of them:
 *
 * ```
 * Fonticulua campestris   argon 51.97 – 100.00 %    761 bodies
 * Fonticulua upupam       argon  0.36 –  49.68 %     56 bodies
 * ```
 *
 * Two ranges that do not touch, on one folded label. Upupam had been sitting at 15-17 % on bodies
 * that were unmistakably its own, because nothing in the matcher could see the difference.
 *
 * **Soft**, like every atmosphere verdict here — the band demotes with its number shown rather
 * than deleting the row, and a foot sample there lifts it back (`sampledHere`).
 */
export function gasShareGate(run: GateRun): void {
  const { entry, scan, c, failures, reasons } = run;
  const gasBands = c.atmosphereGasSharePct;
  if (gasBands?.length) {
    const comp = scan.atmosphereComposition;
    // No composition, no opinion. Every scan measured carries it, but a cached or pre-Odyssey one
    // may not, and a rejection invented from missing data is worse than a rare body let through.
    if (Array.isArray(comp) && comp.length > 0) {
      for (const band of gasBands) {
        const pct = gasSharePercent(scan, band.gas) ?? 0;
        const belowMin = band.min !== undefined && pct < band.min;
        const aboveMax = band.max !== undefined && pct > band.max;
        if (!belowMin && !aboveMax) {
          reasons.push({
            field: "AtmosphereType",
            card: "gas-share",
            detail: `${band.gas} ${pct.toFixed(1)} % of the atmosphere${
              band.min !== undefined && band.max !== undefined
                ? ` (needs ${band.min}-${band.max} %)`
                : band.min !== undefined
                  ? ` (needs ≥ ${band.min} %)`
                  : ` (needs ≤ ${band.max} %)`
            }`,
          });
          continue;
        }
        const want =
          band.min !== undefined && band.max !== undefined
            ? `${band.min}-${band.max} %`
            : belowMin
              ? `at least ${band.min} %`
              : `at most ${band.max} %`;
        failures.push({
          field: "AtmosphereType",
          card: "gas-share",
          soft: true,
          detail: `${entry.displayName} needs ${want} ${band.gas}; this body is ${pct.toFixed(2)} % — ${GAS_BAND_NOTE} ${DEMOTED_NOTE}`,
        });
      }
    }
  }
}

/**
 * A gas the genus cannot live without, measured against how much of it is actually there.
 *
 * Recepta needs sulphur dioxide. Blu Thua EM-D d12-25 A 1 a is a **carbon dioxide** body — 99.01 %
 * CO₂ — that carries 0.99 % SO₂ in the mix, and both Recepta species were offered on the shown
 * list. Two separate things were wrong with that. The atmosphere test only ever read
 * `AtmosphereType`, which names the *dominant* gas and so says nothing about the trace; and the
 * observation floor was then overruling the miss anyway, on the strength of corpus bodies
 * labelled "Thin Carbon dioxide".
 *
 * So: read the composition, and require **{@link REQUIRED_GAS_MIN_SHARE_PCT} %** of it before the
 * gas counts as an atmosphere something can grow in. One per cent is a trace, not a habitat.
 *
 * Soft, not a wall. A trace of the right gas is a long shot rather than an impossibility, and the
 * app already has a place for long shots — the unlikely tier, behind "show unlikely (N)". The
 * commander asked for exactly that: hidden below with the others, not deleted.
 */
export function requiredGasGate(run: GateRun): void {
  const { entry, scan, c, atmoNorm, failures, reasons } = run;
  const requiredAtmo = c.atmosphereTypeRequiredAnyOf;
  if (requiredAtmo?.length) {
    const verdict = requiredAtmosphereShare(scan, atmoNorm, requiredAtmo);
    if (verdict.kind !== "ok") {
      failures.push({
        field: "AtmosphereType",
        card: "required-gas",
        soft: true,
        detail:
          verdict.kind === "trace"
            ? `${entry.genus} needs ${requiredAtmo.join(" / ")}; this body has ${(verdict.pct ?? 0).toFixed(2)} % of it in a ${atmoNorm || "(none)"} atmosphere — below the ${REQUIRED_GAS_MIN_SHARE_PCT} % a spawn needs. ${DEMOTED_NOTE}`
            : `${entry.genus} needs ${requiredAtmo.join(" / ")}; journal has ${atmoNorm === "" ? "(none)" : atmoNorm}. ${DEMOTED_NOTE}`,
      });
    } else if (verdict.pct != null) {
      reasons.push({
        field: "AtmosphereType",
        card: "required-gas",
        detail: `${verdict.gas} ${verdict.pct.toFixed(1)} % of the atmosphere`,
      });
    }
  }
}

/** The thin or thick pressure category, read from the surface pressure. */
export function pressureCategoryGate(run: GateRun): void {
  const { c, ctx, atmoNorm, failures, reasons } = run;
  const cat = c.atmospherePressureCategory;
  if (cat && ctx?.surfacePressureAtm != null && Number.isFinite(ctx.surfacePressureAtm)) {
    const p = ctx.surfacePressureAtm;
    /*
      "Thin" is a ceiling on pressure, and 0 atm is under every ceiling — so an airless body passed
      it. A species with an atmosphere list is judged by that list (vacuum only where it says so);
      one with no list had nothing else to stop it. Fumerola extremus was offered as the one
      certain genus on an airless rock that grew Bark Mounds (owner, Tegnae HT-Z d13-1 1 a,
      2026-09-25). Its 231 recorded sightings are all on thin atmospheres, lowest 0.001 atm.
    */
    const airless = p < 1e-6 && !atmoNorm;
    if (cat === "thin" && airless && !c.atmosphereTypeAnyOf?.length) {
      failures.push({
        field: "SurfacePressure",
        detail: "Needs a thin atmosphere; this body has none (0 atm).",
      });
    } else if (cat === "thin" && p > THIN_ATMOSPHERE_MAX_ATM) {
      const near = rangeFit(p, undefined, THIN_ATMOSPHERE_MAX_ATM) === "near";
      failures.push({
        field: "SurfacePressure",
        ...(near ? { soft: true } : {}),
        detail: `Thin atmosphere gate: ${p.toFixed(3)} atm > ${THIN_ATMOSPHERE_MAX_ATM} atm (after journal → atm conversion).${near ? ` ${DEMOTED_NOTE}` : ""}`,
      });
    } else if (cat === "thick" && p <= THIN_ATMOSPHERE_MAX_ATM) {
      const near = rangeFit(p, THIN_ATMOSPHERE_MAX_ATM, undefined) === "near";
      failures.push({
        field: "SurfacePressure",
        ...(near ? { soft: true } : {}),
        detail: `Thick atmosphere gate: ${p.toFixed(3)} atm ≤ ${THIN_ATMOSPHERE_MAX_ATM} atm.${near ? ` ${DEMOTED_NOTE}` : ""}`,
      });
    } else {
      reasons.push({ field: "SurfacePressure", detail: `${cat} (${p.toFixed(3)} atm)` });
    }
  }
}
