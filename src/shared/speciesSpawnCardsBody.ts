/**
 * The encyclopedia cards for the body and its air: planet class, atmosphere, presence, gas share, required gas, the
 * system's other bodies, landable, volcanism and gravity (split out of speciesSpawnConditionCards.ts, 1.4.4 §4).
 */
import { gameGravityLimitG } from "./gameLimits.js";
import { journalSurfaceGravityToG } from "./journalPhysics.js";
import { normalizeScanAtmosphereForMatch } from "./scanAtmosphereMatch.js";
import { volcanismJournalMatchesFragments, expandVolcanismCriterionFragments } from "./volcanismMatch.js";
import {
  describePresenceBranches,
  evaluatePresenceBranch,
  describeBodyForPresence,
} from "./presenceBranches.js";
import {
  REQUIRED_GAS_MIN_SHARE_PCT,
  describeGasBand,
  gasBandVerdict,
  requiredAtmosphereShare,
} from "./atmosphereGasShare.js";
import { keysForRequirement } from "./systemBodyGates.js";
import {
  GENUS_DATA_DIR_REQUIRING_VOLCANISM,
  atmospheresMatchSpeciesList,
  inRange,
  journalReportsAnyVolcanism,
  volcanoCaption,
  type CardRun,
  type EncyclopediaSpawnTier,
} from "./speciesSpawnCardParts.js";

/* Planet class */
export function planetClassCard(run: CardRun): void {
  const { scan, c, bac, out } = run;
  {
    const hasList = !!(c.planetClassAnyOf?.length ?? false);
    const lines = hasList
      ? [c.planetClassAnyOf!.join(", ")]
      : bac
        ? ["Any"]
        : ["Matcher rejects non-bacterium rows missing planetClassAnyOf — malformed JSON."];

    let tier: EncyclopediaSpawnTier = "neutral";
    let caption = "Condition";
    if (hasList) {
      if (!scan?.PlanetClass) {
        tier = "yellow";
        caption = "Needs a detailed scan";
      } else if (!c.planetClassAnyOf!.includes(scan.PlanetClass)) {
        tier = "red";
        caption = `This body: ${scan.PlanetClass} — not listed`;
      } else {
        tier = "blue";
        caption = `This body: ${scan.PlanetClass}`;
      }
    } else if (bac) {
      caption = "Any body type; only the atmosphere counts for bacteria";
    }
    out.push({ id: "planet-class", label: "Planet class", lines, caption, tier });
  }
}

/* Atmosphere types — encyclopedia skips for bacterium (still matched server-side). */
export function atmosphereTypeCard(run: CardRun): void {
  const { scan, c, bac, out } = run;
  if (!bac && c.atmosphereTypeAnyOf?.length) {
    const lines = [
      c.atmosphereTypeAnyOf.map((a) => (!a?.trim() ? "no atmosphere" : a)).join(", "),
    ];
    let tier: EncyclopediaSpawnTier;
    let caption: string;
    if (!scan) {
      tier = "yellow";
      caption = "Needs a detailed scan";
    } else {
      const atmoNorm = normalizeScanAtmosphereForMatch(scan);
      if (!atmoNorm && !(c.atmosphereTypeAnyOf ?? []).some((a) => !a?.trim())) {
        tier = "red";
        caption = "Needs a detailed scan";
      } else if (atmospheresMatchSpeciesList(scan, c.atmosphereTypeAnyOf!)) {
        tier = "blue";
        caption = atmoNorm === "" ? "This body: no atmosphere — allowed" : `This body: ${atmoNorm}`;
      } else {
        tier = "red";
        caption = atmoNorm === "" ? "This body: no atmosphere" : `This body: ${atmoNorm} — not listed`;
      }
    }
    out.push({ id: "atmosphere-type", label: "Atmosphere types", lines, caption, tier });
  }
}

/*
  Presence branches — the species is here only if one of them holds.

  Placed straight after atmosphere because it is an exclusion, not a preference: when it fails the
  matcher does not demote the row, it removes the species from the body entirely. It is drawn for
  bacterium too, unlike the atmosphere and pressure cards above, because "clutter" is a judgement
  about a preference and this is the rule that decides the answer.
*/
export function presenceCard(run: CardRun): void {
  const { scan, c, planetBand, out } = run;
  if (c.presenceAnyOf?.length) {
    const lines = [`Needs one of: ${describePresenceBranches(c.presenceAnyOf)}`];
    let tier: EncyclopediaSpawnTier = "yellow";
    let caption = "Needs a detailed scan";
    if (scan) {
      let passed: string | null = null;
      for (const branch of c.presenceAnyOf) {
        passed = evaluatePresenceBranch(branch, scan, planetBand);
        if (passed) break;
      }
      tier = passed ? "blue" : "red";
      caption = passed ?? `Not satisfied — ${describeBodyForPresence(scan)}`;
    }
    out.push({ id: "presence", label: "Presence", lines, caption, tier });
  }
}

/*
  How much of the air has to be one gas — the axis `AtmosphereType` cannot express.

  Without this card Fonticulua campestris and upupam render identically ("Allowed: Argon") while
  the model separates them on 51.97-100 % against 0.36-49.68 %. Drawn for bacterium as well, for
  the same reason: Bacterium acies keys on 85-100 % neon and its card was otherwise "Any".
*/
export function gasShareCard(run: CardRun): void {
  const { scan, c, out } = run;
  if (c.atmosphereGasSharePct?.length) {
    const lines = c.atmosphereGasSharePct.map(
      (band) => `${describeGasBand(band)} of the atmosphere, by composition`,
    );
    let tier: EncyclopediaSpawnTier = "yellow";
    let caption = "Needs a detailed scan";
    if (scan) {
      const verdicts = c.atmosphereGasSharePct.map((band) => ({ band, v: gasBandVerdict(scan, band) }));
      if (verdicts.every((x) => x.v.pct === null)) {
        tier = "yellow";
        caption = "The scan has no gas breakdown";
      } else {
        const bad = verdicts.find((x) => !x.v.ok);
        tier = bad ? "red" : "blue";
        const shown = bad ?? verdicts[0]!;
        caption = `${shown.band.gas} ${(shown.v.pct ?? 0).toFixed(2)} %`;
      }
    }
    out.push({ id: "gas-share", label: "Gas share", lines, caption, tier });
  }
}

/*
  A gas the genus cannot live without, measured against how much of it is actually there.

  `atmosphereTypeAnyOf` above lists what the codex mentions and is soft, because the corpus may
  know better. This one is the genus saying "no sulphur dioxide, no Recepta", and a trace is not a
  habitat — hence the floor.
*/
export function requiredGasCard(run: CardRun): void {
  const { scan, c, out } = run;
  if (c.atmosphereTypeRequiredAnyOf?.length) {
    const required = c.atmosphereTypeRequiredAnyOf;
    const lines = [
      `Needs ${required.join(" / ")} — at least ${REQUIRED_GAS_MIN_SHARE_PCT} % of the atmosphere.`,
    ];
    let tier: EncyclopediaSpawnTier = "yellow";
    let caption = "Needs a detailed scan";
    if (scan) {
      const share = requiredAtmosphereShare(scan, normalizeScanAtmosphereForMatch(scan), required);
      if (share.kind === "ok") {
        tier = "blue";
        caption = share.pct === null ? `${share.gas} atmosphere` : `${share.gas} ${share.pct.toFixed(2)} %`;
      } else if (share.kind === "trace") {
        tier = "red";
        caption = `${share.gas} only ${(share.pct ?? 0).toFixed(2)} % — a trace`;
      } else {
        tier = "red";
        caption = "Not in the composition";
      }
    }
    out.push({ id: "required-gas", label: "Required gas", lines, caption, tier });
  }
}

/*
  Bodies that must exist elsewhere in the system.

  Stated, never judged here: this builder is given one scan and the gate needs the whole system's
  bodies, so a verdict would be a guess. Amphora plant and the Brain Trees are the rows that carry
  it, and until now the encyclopedia said nothing about it at all.
*/
export function systemBodiesCard(run: CardRun): void {
  const { c, out } = run;
  if (c.systemBodyClassesAnyOf?.length) {
    const wanted = c.systemBodyClassesAnyOf;
    out.push({
      id: "system-bodies",
      label: "Elsewhere in the system",
      lines: [
        `The system must also hold: ${wanted.join(" / ")}`,
        keysForRequirement(wanted[0] ?? "").length > 1 ? "Matched loosely — related body classes count." : "",
      ].filter(Boolean),
      caption: "Checked against the whole system, not this body",
      tier: "neutral",
    });
  }
}

/* Landable */
export function landableCard(run: CardRun): void {
  const { scan, c, out } = run;
  if (c.landable === true) {
    const lines = ["Landable bodies only."];
    let tier: EncyclopediaSpawnTier = "yellow";
    let caption = "Not known if landable";
    if (scan?.Landable === false) {
      tier = "red";
      caption = "Not landable";
    } else if (scan?.Landable === true) {
      tier = "blue";
      caption = "Landable";
    } else if (!scan) tier = "yellow";
    out.push({ id: "landable-yes", label: "Landable", lines, caption, tier });
  } else if (c.landable === false) {
    out.push({
      id: "landable-flag-false",
      label: "Landable",
      lines: ["JSON landable:false — informational (matcher ignores)."],
      caption: "For information",
      tier: "neutral",
    });
  }
}

/* Volcanism */
export function volcanismCard(run: CardRun): void {
  const { entry, scan, c, out } = run;
  const genusNeedsVolcano = GENUS_DATA_DIR_REQUIRING_VOLCANISM.has(entry.genusDataDir);
  const volcanoFragments = !!(c.volcanismIncludes?.length ?? false);
  const explicitVolcano = c.volcanismActiveRequired === true;
  if (genusNeedsVolcano || volcanoFragments || explicitVolcano) {
    const lines: string[] = [];
    if (genusNeedsVolcano) lines.push("Genus Brain Tree: active volcanism required.");
    if (volcanoFragments) {
      const expanded = expandVolcanismCriterionFragments(c.volcanismIncludes!);
      lines.push(`Journal volcanism must include one of: ${expanded.join(" / ")}`);
    }
    if (explicitVolcano && !volcanoFragments)
      lines.push("volcanismActiveRequired — volcanism field must exist.");
    let tier: EncyclopediaSpawnTier = "yellow";
    let caption = "Needs a detailed scan";

    if (scan) {
      if (!journalReportsAnyVolcanism(scan)) {
        tier = "red";
        caption = scan.Volcanism ? `This body: ${String(scan.Volcanism).slice(0, 48)}` : "No volcanism";
      } else if (volcanoFragments) {
        const okV = volcanismJournalMatchesFragments(scan.Volcanism, c.volcanismIncludes!);
        tier = okV ? "blue" : "red";
        caption = okV ? "Matches" : "Does not match";
      } else {
        tier = "blue";
        caption = volcanoCaption(scan.Volcanism);
      }
    }
    out.push({ id: "volcanism", label: "Volcanism", lines, caption, tier });
  }
}

/* Measured volcanism facts — both demote only, so yellow is the worst they draw. */
export function softVolcanismCard(run: CardRun): void {
  const { scan, c, out } = run;
  if (c.softNoVolcanism || c.offListAtmosphereNeedsVolcanism || c.volcanicOnlyAtmospheres?.length) {
    const volcanic = scan ? journalReportsAnyVolcanism(scan) : null;
    const lines = [
      ...(c.softNoVolcanism ? ["Usually on bodies with no volcanism"] : []),
      ...(c.offListAtmosphereNeedsVolcanism ? ["Off its listed atmospheres: volcanic bodies only"] : []),
      ...(c.volcanicOnlyAtmospheres?.length ? [`Also ${c.volcanicOnlyAtmospheres.join(" / ")}, volcanic bodies only`] : []),
    ];
    let tier: EncyclopediaSpawnTier = "neutral";
    let caption = "Needs a detailed scan";
    if (scan) {
      if (scan.Volcanism === undefined || scan.Volcanism === null) {
        tier = "yellow";
        caption = "Volcanism unknown";
      } else if (c.softNoVolcanism && volcanic) {
        tier = "yellow";
        caption = `${volcanoCaption(scan.Volcanism)} — rarely recorded here; listed as unlikely`;
      } else {
        tier = "blue";
        caption = volcanic ? volcanoCaption(scan.Volcanism) : "No volcanism";
      }
    }
    out.push({ id: "soft-volcanism", label: "Volcanism, as recorded", lines, caption, tier });
  }
}

/* Gravity (criteria in Earth g after journal conversion) */
export function gravityCard(run: CardRun): void {
  const { scan, c, out } = run;
  if (c.surfaceGravity && (c.surfaceGravity.min !== undefined || c.surfaceGravity.max !== undefined)) {
    const sg = c.surfaceGravity;
    const lines = [
      sg.min !== undefined && sg.max !== undefined
        ? `${sg.min}–${sg.max} g`
        : sg.max !== undefined
          ? `up to ${sg.max} g`
          : `at least ${sg.min} g`,
    ];
    let tier: EncyclopediaSpawnTier = "yellow";
    let caption = "Gravity not in the scan";

    const gRaw = scan?.SurfaceGravity;
    if (scan && gRaw != null && gRaw !== undefined && Number.isFinite(gRaw)) {
      const g = journalSurfaceGravityToG(gRaw);
      // The game's limit behind the rounded codex one, as the matcher reads it (gameLimits.ts).
      if (inRange(g, sg.min, gameGravityLimitG(sg.max))) {
        tier = "blue";
        caption = `This body ${g.toFixed(3)} g — within`;
      } else {
        tier = "red";
        caption = `This body ${g.toFixed(3)} g — outside`;
      }
    } else if (!scan) {
      caption = "Needs a detailed scan";
    }
    out.push({ id: "surface-gravity", label: "Surface gravity", lines, caption, tier });
  }
}
