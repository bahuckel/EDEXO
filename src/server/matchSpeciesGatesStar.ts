/**
 * The gates on the stars: the host-star verdict, the codex star list, the genus colour table, the observation term,
 * the colour star and Stratum under A stars (split out of speciesMatchesExcludingTempPressure, 1.4.4 §4). Each
 * appends to the run's lists in the order the code always did.
 */
import { spectralKeysFromJournalStarType } from "../shared/starSpectralKeys.js";
import { getProjectRoot } from "./paths.js";
import { colourVariantRuleFor } from "./eddsnColourVariants.js";
import { hostStarVerdict, type HostStarVerdict } from "./speciesHostStarObservations.js";
import { colourStarNever } from "./colourStarNever.js";
import { colourStarClassKey } from "../shared/hostStarClass.js";
import { DEMOTED_NOTE } from "./demotionPasses.js";
import type { GateRun } from "./matchSpeciesGateRun.js";

/**
 * Host star, measured against the corpus rather than against the codex.
 *
 * Computed once for all three star rules below: the codex fragment list, the genus colour table
 * and the observation term itself. See {@link hostStarVerdict}.
 */
export function hostStarVerdictHere(run: GateRun): HostStarVerdict {
  const { entry, ctx } = run;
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
  return starVerdict;
}

/** The codex host-star fragments, overruled where the corpus has seen the species under this star. */
export function codexStarListGate(run: GateRun, starVerdict: HostStarVerdict): void {
  const { c, ctx, failures, reasons } = run;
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
}

/** The genus colour table's missing star classes, overruled where the corpus has seen the species under one. */
export function colourTableGate(run: GateRun, starVerdict: HostStarVerdict): void {
  const { entry, ctx, failures, reasons } = run;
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
}

/**
 * The observation term: never seen under this kind of star, on a species where the star decides.
 *
 * Soft, so the row lands in the unlikely tier rather than vanishing — the corpus holds tens of
 * bodies for these species, and tens of bodies cannot prove a negative about the galaxy.
 */
export function starObservationGate(run: GateRun, starVerdict: HostStarVerdict): void {
  const { ctx, failures, reasons } = run;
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
}

// Never under this colour star in the EDDN year where its usual rate expects 20+ (colourStarNever.ts, 1.2.18 Part 1).
// Read from the brightest star only. HIP 64848 1 a / 1 b carry Stratum laminamus in Indigo (its Y-dwarf colour) with
// a G star brightest: one system, registered as a lone outlier (outlier-register.json). Lifting the rule for a
// companion (app27), for any planetary star in the system (app28) or for the one the body orbits (app29) added
// 1-3 % wrong rows on the held-back samples and recovered no find (2026-10-17).
export function colourStarNeverGate(run: GateRun, starVerdict: HostStarVerdict): void {
  const { entry, ctx, failures } = run;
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
}

/*
  Stratum has no colour under an A-type star (owner, 2026-10-16): only araneamus grows under one. Every other Stratum
  needs another star to colour it — a companion, or a star in a planet slot (often a Y, L or T Tauri dwarf). In a year
  of EDDN finds (342k bodies) and hold-outs A, B and D, on bodies where every star that could colour the body is a
  plain A star, the only Stratum logged was araneamus (1,486 finds) and no other Stratum species was found at all.
  A Herbig Ae/Be star is not an A star here: six Stratum species grow under one, in their own Ae colour.
*/
export function stratumAStarGate(run: GateRun): void {
  const { entry, ctx, failures } = run;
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
}
