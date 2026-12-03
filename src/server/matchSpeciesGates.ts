/**
 * The journal gates of one species against one body, all but temperature and pressure (split out of
 * matchSpecies.ts, 1.4.4 §4: moves only). matchSpeciesCriteria.ts adds temperature and pressure on top.
 */
import type { PlanetScan, SpeciesEntry, SpeciesMatchContext, MatchReason } from "../shared/types.js";
import { REQUIRED_GAS_MIN_SHARE_PCT, requiredAtmosphereShare, gasSharePercent } from "../shared/atmosphereGasShare.js";
import { presenceReportsAnyVolcanism } from "../shared/presenceBranches.js";
import { journalSurfaceGravityToG, THIN_ATMOSPHERE_MAX_ATM } from "../shared/journalPhysics.js";
import { gameGravityLimitG } from "../shared/gameLimits.js";
import { observedAtGravity } from "./speciesGravityObservations.js";
import { regionalPresence } from "./regionSpeciesData.js";
import { regionPresenceDetail } from "../shared/regionAbsence.js";
import { tierRegionalPresence } from "./speciesRarityData.js";
import { tierRegionDetail } from "../shared/speciesRarity.js";
import { getProjectRoot } from "./paths.js";
import { colourVariantRuleFor } from "./eddsnColourVariants.js";
import { observedUnderAtmosphere } from "./speciesAtmosphereObservations.js";
import {
  normalizeScanAtmosphereForMatch,
  atmosphereListKey,
  atmosphereAllowlistMeansAnyThinCompositionOnly,
} from "../shared/scanAtmosphereMatch.js";
import { atmosphereBucketForEstimator } from "./planetTemperature.js";
import { GENUS_DATA_DIR_REQUIRING_VOLCANISM } from "../shared/speciesSpawnConditionCards.js";
import { spectralKeysFromJournalStarType } from "../shared/starSpectralKeys.js";
import { observedOnPlanetClass } from "./speciesPlanetClassObservations.js";
import { observedWithVolcanism } from "./speciesVolcanismObservations.js";
import { hostStarVerdict, type HostStarVerdict } from "./speciesHostStarObservations.js";
import { colourStarNever } from "./colourStarNever.js";
import { describeExclusion, measuredExclusion } from "./measuredExclusions.js";
import { NUMERIC_GATE_TOLERANCE, rangeFit, exclusionValues } from "./matchSpeciesBands.js";
import { colourStarClassKey } from "../shared/hostStarClass.js";
import { volcanismJournalMatchesFragments } from "../shared/volcanismMatch.js";
import { isBacteriumSpeciesEntry } from "../shared/speciesBacterium.js";
import { reportsVolcanism } from "../shared/volcanismText.js";
import { DEMOTED_NOTE, GAS_BAND_NOTE } from "./demotionPasses.js";

/**
 * How much of a gas has to be in the mix before a plant can be said to live in it.
 *
 * Reported from the field: a body whose atmosphere is 99 % CO₂ and 0.99 % SO₂ is not a sulphur
 * dioxide world, and offering the SO₂-only genus there wastes a trip. Five per cent is the owner's
 * line and it is the only number in this file that came from playing the game rather than from
 * measuring the corpus, which is why it is named rather than inlined.
 */
/** Codex list entry `ALL` means any allowed value for that gate (match any scan). */
function codexListMeansAll(values: string[] | undefined): boolean {
  return !!values?.some((v) => (v ?? "").trim().toUpperCase() === "ALL");
}

function journalReportsAnyVolcanism(scan: PlanetScan): boolean {
  return reportsVolcanism(scan.Volcanism);
}

/**
 * The result of testing one species against one body.
 *
 * `ok` keeps its original meaning - every criterion passed. What is new is that a failure is no
 * longer automatically a rejection: see {@link softOnly}.
 */
export interface CriteriaMatchResult {
  ok: boolean;
  /** Failures when `!ok`, the criteria that passed when `ok`. */
  reasons: MatchReason[];
  /**
   * Every failure is a weighted term rather than a wall, so the candidate belongs in the unlikely
   * tier instead of being removed. Only meaningful when `!ok`.
   */
  softOnly?: boolean;
  /** What did pass, kept so a demoted candidate can still show what fits. Only set when `!ok`. */
  passed?: MatchReason[];
  /** Kept at a lower chance by a soft band (the orbit's `softBelow`); multiplies "Chance here". */
  presenceFactor?: number;
}

/**
 * A Region objection the "logged here" exemption may lift, with the line it becomes when it does. Decided in
 * speciesMatchesCriteria once every gate has spoken (review 2026-11-07 B14): judged where the region gate runs, a
 * soft planet-class miss before it blocked the exemption and a temperature miss after it did not.
 */
export const LOGGED_HERE = new WeakMap<MatchReason, MatchReason>();

/** The lines a passing row ends with: where its data came from, and its codex notes. */
export function sourceAndNotes(entry: SpeciesEntry): MatchReason[] {
  const out: MatchReason[] = [];
  if (entry.dataSourceRelPath) out.push({ field: "Source", detail: entry.dataSourceRelPath });
  for (const n of entry.criteria.matchContextNotes ?? []) {
    if (n?.trim()) out.push({ field: "Note", detail: n.trim() });
  }
  return out;
}

/**
 * All journal gates except temperature and pressure (used to pick fallback candidates).
 */
export function speciesMatchesExcludingTempPressure(
  entry: SpeciesEntry,
  scan: PlanetScan,
  matchContext?: SpeciesMatchContext | null,
): CriteriaMatchResult {
  const failures: MatchReason[] = [];
  const reasons: MatchReason[] = [];
  const c = entry.criteria;
  const ctx = matchContext ?? undefined;
  let presenceFactor: number | undefined;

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

  const atmoNorm = normalizeScanAtmosphereForMatch(scan);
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
          if (observedHere && rescueBarred) {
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

  if (c.landable === true && scan.Landable === false) {
    failures.push({ field: "Landable", detail: "Body not landable in journal" });
  }
  if (c.landable === true && scan.Landable) {
    reasons.push({ field: "Landable", detail: "Yes" });
  }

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

  /**
   * Host star, measured against the corpus rather than against the codex.
   *
   * Computed once for all three star rules below: the codex fragment list, the genus colour table
   * and the observation term itself. See {@link hostStarVerdict}.
   */
  let starVerdict = ctx?.parentStarType?.trim()
    ? hostStarVerdict(entry, ctx.parentStarType)
    : ({ kind: "unknown" } as HostStarVerdict);
  /*
    "Never seen under this host star" misfires twice, and both are measured.

    A species whose colour comes from a crust material (ED-DSN's table, `eddsnColourVariants`) has
    no star in its colour rule, and a thin profile's host list is sampling, not a rule: Bacterium
    omentum and verrata were demoted under K hosts, Electricae radialem under several classes.
    Every body in the data carries at least one material of each rare group, so the material never
    rules a species out either — the star term is simply not evidence for these.

    And a colour star follows the system's main star, not a brown or white dwarf the body happens to
    orbit (araneamus, pluma): star-coloured species fit the main star on 96-99 % of their bodies and
    the host on 76-94 %. A class observed as the main star counts as observed.

    Replayed over 82,039 slots: 36 truth slots back for 15 single-species slots; on the 3,687 slots
    from the 2026-09-24 capture — recorded after these rules were set — misses 21 -> 14 alone and
    21 -> 9 with the restore ordering below.
  */
  if (starVerdict.kind === "never") {
    const rule = colourVariantRuleFor(getProjectRoot(), entry.genusDataDir, entry.displayName);
    if (rule?.source === "material") starVerdict = { kind: "unknown" };
  }
  if (starVerdict.kind === "never" && ctx?.systemMainStarClass) {
    const viaMain = hostStarVerdict(entry, ctx.systemMainStarClass);
    if (viaMain.kind === "observed") starVerdict = viaMain;
  }

  const starFrags = c.parentStarTypeIncludesAnyOf;
  if (starFrags?.length && ctx?.parentStarType?.trim()) {
    const host = ctx.parentStarType.toLowerCase();
    const okStar = starFrags.some((f) => host.includes((f ?? "").trim().toLowerCase()));
    if (!okStar && starVerdict.kind === "observed") {
      // The corpus has watched this species grow under this star. A codex list that disagrees is a
      // gap in the community record, not a reason to demote the row.
      reasons.push({
        field: "StarType",
        detail: `${ctx.parentStarType} — outside the codex list, but ${starVerdict.observations} of ${starVerdict.total} observed bodies have this host class.`,
      });
    } else if (!okStar) {
      // Soft: the codex star list is a claim about where a species has been *recorded*, and §6 took
      // every such claim out of the wall business. It demotes the row; it does not delete it.
      failures.push({
        field: "StarType",
        soft: true,
        detail: `Host star type “${ctx.parentStarType}” — need codex fragment: ${starFrags.join(" / ")}.`,
      });
    } else {
      reasons.push({ field: "StarType", detail: ctx.parentStarType });
    }
  }

  const starColorNulls = entry.genusStarColorNullSpectralClasses;
  if (starColorNulls?.length && ctx?.parentStarType?.trim()) {
    const specKeys = spectralKeysFromJournalStarType(ctx.parentStarType);
    if (specKeys.length) {
      // The genus tables name families — "D" for every white dwarf, "W" for every Wolf-Rayet — and the
      // journal names the subtype ("DA", "DAB", "WC", "WN"): compared as written, those rows never
      // matched and the gate never fired under either (code review A1, 2026-09-27).
      const family = (k: string) => {
        const u = k.toUpperCase();
        return /^D[A-Z]+$/.test(u) ? "D" : /^W[A-Z]+$/.test(u) ? "W" : u;
      };
      const excluded = specKeys.some((k) =>
        starColorNulls.some((n) => {
          const nu = n.toUpperCase();
          return nu === k.toUpperCase() || nu === family(k);
        }),
      );
      if (excluded && starVerdict.kind === "observed") {
        // Stratum araneamus has no A-type colour variant in the genus table and 48 % of its observed
        // bodies orbit an A-type star. The missing artwork is ours; the species is really there.
        reasons.push({
          field: "StarType",
          card: "supported-star-types",
          detail: `${ctx.parentStarType} — no colour variant in our genus table, but ${starVerdict.observations} of ${starVerdict.total} observed bodies have this host class.`,
        });
      } else if (excluded) {
        // Also soft. A missing colour variant is a gap in the genus table, not evidence that the
        // species cannot grow there — and it is the app's own data saying so.
        failures.push({
          field: "StarType",
          card: "supported-star-types",
          soft: true,
          detail: `Genus colour table has no variant for host class ${specKeys.join("/")} — “${ctx.parentStarType}”.`,
        });
      }
    }
  }

  /**
   * The observation term: never seen under this kind of star, on a species where the star decides.
   *
   * Soft, so the row lands in the unlikely tier rather than vanishing — the corpus holds tens of
   * bodies for these species, and tens of bodies cannot prove a negative about the galaxy.
   */
  if (starVerdict.kind === "never" && ctx?.parentStarType?.trim()) {
    failures.push({
      field: "StarType",
      soft: true,
      detail: `Host star ${ctx.parentStarType}: none of the ${starVerdict.total} observed bodies for this species have that host class (seen on ${starVerdict.classes.join("/")}). ${DEMOTED_NOTE}`,
    });
  } else if (starVerdict.kind === "observed" && starVerdict.share >= 0.1) {
    reasons.push({
      field: "StarType",
      detail: `${ctx?.parentStarType} — ${Math.round(starVerdict.share * 100)}% of ${starVerdict.total} observed bodies have this host class.`,
    });
  }
  // Never under this colour star in the EDDN year where its usual rate expects 20+ (colourStarNever.ts, 1.2.18 Part 1).
  // Read from the brightest star only. HIP 64848 1 a / 1 b carry Stratum laminamus in Indigo (its Y-dwarf colour) with
  // a G star brightest: one system, registered as a lone outlier (outlier-register.json). Lifting the rule for a
  // companion (app27), for any planetary star in the system (app28) or for the one the body orbits (app29) added
  // 1-3 % wrong rows on the held-back samples and recovered no find (2026-10-17).
  if (starVerdict.kind !== "never" && ctx?.colourStarType?.trim()) {
    const never = colourStarNever(entry.id, ctx.colourStarType);
    if (never) {
      failures.push({
        field: "StarType",
        soft: true,
        measured: true,
        detail: `Colour star ${ctx.colourStarType} (the brightest in this body's sky): ${never.seen ? `only ${never.seen}` : "none"} of the ${never.speciesBodies.toLocaleString("en-US")} bodies in a year of EDDN finds grew under a ${never.cls} colour star, where about ${Math.round(never.expected)} would be expected. ${DEMOTED_NOTE}`,
      });
    }
  }

  /*
    Stratum has no colour under an A-type star (owner, 2026-10-16): only araneamus grows under one. Every other Stratum
    needs another star to colour it — a companion, or a star in a planet slot (often a Y, L or T Tauri dwarf). In a year
    of EDDN finds (342k bodies) and hold-outs A, B and D, on bodies where every star that could colour the body is a
    plain A star, the only Stratum logged was araneamus (1,486 finds) and no other Stratum species was found at all.
    A Herbig Ae/Be star is not an A star here: six Stratum species grow under one, in their own Ae colour.
  */
  const colourStars = ctx?.colourCandidateStarTypes;
  if (
    (entry.genus ?? "").trim().toLowerCase() === "stratum" &&
    entry.id !== "stratum_stratum_araneamus" &&
    colourStars?.length &&
    colourStars.every((t) => colourStarClassKey(t) === "A")
  ) {
    failures.push({
      field: "StarType",
      soft: true,
      measured: true,
      detail: `Only A-type stars can colour this body (${colourStars.join(", ")}), and Stratum has no colour under an A star — only araneamus grows under one. ${DEMOTED_NOTE}`,
    });
  }

  // Where the species never grows although its rate says it should (measuredExclusions.ts, 1.2.18 Part 3b).
  const excluded = measuredExclusion(entry.id, exclusionValues(scan, ctx));
  if (excluded) {
    failures.push({
      field: "Never found here",
      soft: true,
      measured: true,
      detail:
        // `seen`: a few finds the 2026-10-29 cut let stand (fewer than 2 systems, or under 5 % of expected).
        excluded.seen
          ? `${describeExclusion(excluded)}: only ${excluded.seen} of its ${excluded.speciesBodies.toLocaleString("en-US")} ` +
            `bodies in a year of EDDN finds grew here, where about ${Math.round(excluded.expected)} would be expected. ` +
            DEMOTED_NOTE
          : `${describeExclusion(excluded)}: none of its ${excluded.speciesBodies.toLocaleString("en-US")} bodies in a ` +
            `year of EDDN finds, nor any other confirmed find, grew here, where about ${Math.round(excluded.expected)} ` +
            `would be expected. ${DEMOTED_NOTE}`,
    });
  }

  const orb = c.orbitDistanceFromParentStarLs;
  if (orb && (orb.min !== undefined || orb.max !== undefined) && ctx?.orbitDistanceFromParentStarLs != null) {
    const v = ctx.orbitDistanceFromParentStarLs;
    const fit = rangeFit(v, orb.min, orb.max);
    const step = orb.min !== undefined && v < orb.min ? orb.softBelow?.find((s) => v >= s.fromLs) : undefined;
    if (fit !== "in" && step) {
      /*
        Under the codex minimum, where the species still grows, only less often: kept, at the chance
        the corpus gives it there. Clypeus speculumi, "5 AU" (2,495 ls): 64 of its 5,974 bodies sit at
        2,300–2,495 ls and one was missed at 2,327 (EDDN ScanOrganic set, 2026-10-03).
      */
      presenceFactor = step.factor;
      reasons.push({
        field: "Orbit",
        detail: `${v.toFixed(0)} LS from host — under the codex ${orb.min} LS, where it is rarer: kept at ×${step.factor} chance.`,
      });
    } else if (fit !== "in") {
      // Soft either way: the codex orbit range is one more claim about where a species has been
      // seen, and a body outside it is a candidate to rank low rather than one to hide (§6).
      failures.push({
        field: "Orbit",
        soft: true,
        detail: `Orbit ${v.toFixed(0)} LS from host star — species expects ${orb.min ?? "−∞"}…${orb.max ?? "∞"} LS (semi-major axis → LS).${fit === "near" ? ` Within ${NUMERIC_GATE_TOLERANCE * 100}%. ${DEMOTED_NOTE}` : ""}`,
      });
    } else {
      reasons.push({ field: "Orbit", detail: `${v.toFixed(0)} LS from host` });
    }
  }

  /* Known from these systems only (Ingensradices unicus: HIP 87621). A wall, and an unknown system fails. */
  const known = c.systemAddressAnyOf;
  if (known?.length) {
    const sys = ctx?.systemAddress;
    if (sys == null || !known.includes(sys)) {
      failures.push({ field: "Location", detail: "Known from one system only, and this is not it." });
    } else {
      reasons.push({ field: "Location", detail: "The system it is known from" });
    }
  }

  /*
   * Distance from the arrival star — a wall, unlike the orbit range. Crystalline Shards, the one species
   * carrying it: all 5,932 Spansh-dump bodies are ≥ 12,004 Ls from arrival, so a body well inside the
   * rule is not a place they grow. Just inside it (the numeric tolerance) demotes; an unknown distance
   * demotes too, since a cold rock anywhere would otherwise list them. (Shards also carry
   * `allConditionsRequired`, so for them either demotion drops the row: dropUnprovenStrictSpecies.)
   */
  const arr = c.distanceFromArrivalLs;
  if (arr && (arr.min !== undefined || arr.max !== undefined)) {
    const v = ctx?.distanceFromArrivalLs;
    if (v == null || !Number.isFinite(v)) {
      failures.push({
        field: "Arrival",
        soft: true,
        detail: `Distance from the arrival star unknown — species needs ${arr.min ?? "−∞"}…${arr.max ?? "∞"} LS. ${DEMOTED_NOTE}`,
      });
    } else {
      const fit = rangeFit(v, arr.min, arr.max);
      if (fit !== "in") {
        failures.push({
          field: "Arrival",
          ...(fit === "near" ? { soft: true } : {}),
          detail: `${v.toFixed(0)} LS from the arrival star — species needs ${arr.min ?? "−∞"}…${arr.max ?? "∞"} LS.${fit === "near" ? ` Within ${NUMERIC_GATE_TOLERANCE * 100}%. ${DEMOTED_NOTE}` : ""}`,
        });
      } else {
        reasons.push({ field: "Arrival", detail: `${v.toFixed(0)} LS from arrival` });
      }
    }
  }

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

  const geos = c.geologicalSignalIncludes;
  if (geos?.length && ctx?.signalHints?.length) {
    const hints = ctx.signalHints;
    const okGeo = geos.some((frag) => {
      const f = (frag ?? "").trim().toLowerCase();
      return f && hints.some((h) => h.includes(f));
    });
    if (!okGeo) {
      failures.push({
        field: "Signals",
        detail: `FSS/DSS signals must include one of: ${geos.join(" / ")}.`,
      });
    } else {
      reasons.push({ field: "Signals", detail: `Scanner: matched ${geos.join(", ")}` });
    }
  }

  /**
   * Region: what actually grows here, as opposed to what could.
   *
   * The last gate, and the only one that asks a question about the galaxy rather than about the rock
   * under the ship. Conditions cannot separate two species that share a codex row and live half a
   * galaxy apart — on Blu Thua EM-D d12-25 A 1 a they admitted twenty species for nine signals, and
   * every loser the owner named was a region miss. Tussock caputus has 22,026 records in Inner Orion
   * Spur; Tussock pennatis has five.
   *
   * Soft, and quiet when it does not know: `unknown` covers every region the corpus has barely
   * touched, and somebody has to be the first to record a species somewhere. See
   * `shared/regionAbsence.ts` for the two thresholds and how they were measured.
   */
  /*
    The rarity-tier rule (owner, 2026-09-27) first: EDSM's codex, and a region limit that scales with
    how rare the species is (Common 50 systems … Legendary 1) instead of one share for everything.
    The EDAstro share gate below stays as the fallback for anything the tier data does not know.
  */
  const tierVerdict = ctx?.regionName
    ? tierRegionalPresence(getProjectRoot(), ctx.regionName, entry.id)
    : null;
  if (tierVerdict && ctx?.regionName) {
    /*
      Logged in the region at all, on a body that meets every other condition: it grows there (owner,
      2026-10-04: "exempt it if logged at least once"). Clypeus speculumi in Aquila's Halo, 4 systems
      against an uncommon species' 10, was hidden on 5 of 606 of its own known-spawn bodies. "Every other
      condition" includes temperature and pressure, so speciesMatchesCriteria lifts it (LOGGED_HERE).
    */
    if (tierVerdict.presence === "absent") {
      const failure: MatchReason = {
        field: "Region",
        soft: true,
        detail: tierRegionDetail(ctx.regionName, tierVerdict, true),
      };
      if (tierVerdict.count >= 1)
        LOGGED_HERE.set(failure, { field: "Region", detail: tierRegionDetail(ctx.regionName, tierVerdict, false) });
      failures.push(failure);
    } else if (tierVerdict.presence === "present") {
      reasons.push({ field: "Region", detail: tierRegionDetail(ctx.regionName, tierVerdict, false) });
    }
  } else if (ctx?.regionIndex) {
    const region = regionalPresence(getProjectRoot(), ctx.regionIndex, entry.id);
    if (region?.presence === "absent") {
      failures.push({
        field: "Region",
        soft: true,
        detail: regionPresenceDetail(region.regionName, region, true),
      });
    } else if (region?.presence === "present") {
      reasons.push({ field: "Region", detail: regionPresenceDetail(region.regionName, region, false) });
    }
  }

  if (failures.length > 0) {
    return {
      ok: false,
      reasons: failures,
      softOnly: failures.every((f) => f.soft === true),
      passed: reasons,
      // Kept for a lifted Region objection (LOGGED_HERE); nothing reads it on a failed result otherwise.
      ...(presenceFactor !== undefined ? { presenceFactor } : {}),
    };
  }

  reasons.push(...sourceAndNotes(entry));

  return presenceFactor !== undefined ? { ok: true, reasons, presenceFactor } : { ok: true, reasons };
}

/**
 * Strict match: temp/pressure are hard gates using estimated surface band vs species range.
 */
/**
 * A moon-grower on a planet round a star (owner, 2026-10-09): Concha labiata's star-orbiting share
 * against renibus's in the same climate, 3.4 % / 22 % (a year of EDDN: 926 of its 27,415 bodies).
 */
