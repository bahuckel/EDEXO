/**
 * The encyclopedia cards for climate and orbit: temperature, the atmosphere-linked band, the measured soft bands,
 * starlight and pressure (split out of speciesSpawnConditionCards.ts, 1.4.4 §4).
 */
import { journalPressureToAtm, LIGHT_SECOND_METERS, THIN_ATMOSPHERE_MAX_ATM } from "./journalPhysics.js";
import { atmosphereTypeKeyOf } from "./scanAtmosphereMatch.js";
import { formatStarlight } from "./starlight.js";
import {
  OPEN_HI,
  OPEN_LO,
  fmtK,
  formatSpeciesTempRequirement,
  inRange,
  linkedTempCapApplies,
  speciesNeedsTemperatureGate,
  speciesPressureBand,
  speciesTempBand,
  tempBandsOverlap,
  type CardRun,
  type EncyclopediaSpawnTier,
} from "./speciesSpawnCardParts.js";

/* Species surface temperature overlap */
export function temperatureCard(run: CardRun): void {
  const { scan, c, planetBand, midK, out } = run;
  if (speciesNeedsTemperatureGate(c)) {
    const band = speciesTempBand(c, scan)!;
    const lines = [formatSpeciesTempRequirement(band)];
    let tier: EncyclopediaSpawnTier;
    let caption: string;

    // What the body is, in words (UI review V3): the scanned temperature when there is one, else the
    // estimate the matcher used.
    const surf = scan?.SurfaceTemperature;
    const bodyT =
      surf != null && Number.isFinite(surf)
        ? `${surf.toFixed(1)} K`
        : planetBand
          ? planetBand.minK === planetBand.maxK
            ? `${fmtK(planetBand.minK)} K`
            : `about ${fmtK(planetBand.minK)}–${fmtK(planetBand.maxK)} K${midK != null ? ` (~${Math.round(midK)} K)` : ""}`
          : "";
    if (!planetBand) {
      tier = "yellow";
      caption = "Needs a detailed scan of the planet";
    } else if (!tempBandsOverlap(planetBand, band)) {
      tier = "red";
      caption = `This body ${bodyT} — outside`;
    } else {
      tier = "blue";
      caption = `This body ${bodyT} — within`;
    }

    out.push({ id: "surface-temperature", label: "Surface temperature", lines, caption, tier });
  }
}

/*
  Codex-linked temperature when the atmosphere subset matches — skipped for bacterium clutter.

  Both halves are drawn. Concha renibus reads 180-195 K *for carbon dioxide only*, and the card
  said "cap ≤ 195 K" — half a rule, which reads as "anything colder is fine" when the floor is the
  part that excludes. The verdict below still tests the cap, because the cap is what the matcher
  gates on; the floor is stated so the reader sees the band the data actually carries.
*/
export function linkedTemperatureCard(run: CardRun): void {
  const { scan, c, bac, planetBand, out } = run;
  if (!bac && (c.whenAtmosphereLinkedMaxTempK !== undefined || c.whenAtmosphereLinkedMinTempK !== undefined)) {
    const cap = c.whenAtmosphereLinkedMaxTempK;
    const floor = c.whenAtmosphereLinkedMinTempK;
    const lines = [
      floor !== undefined && cap !== undefined
        ? `${floor}–${cap} K in this atmosphere`
        : cap !== undefined
          ? `up to ${cap} K in this atmosphere`
          : `at least ${floor} K in this atmosphere`,
    ];
    let tier: EncyclopediaSpawnTier = "neutral";
    let caption = "";

    const applies = scan ? linkedTempCapApplies(scan, c) : false;
    if (!scan) {
      tier = "yellow";
      caption = "Needs a detailed scan";
    } else if (!applies) {
      tier = "neutral";
      caption = "Does not apply to this body's atmosphere";
    } else if (!planetBand) {
      tier = "yellow";
      caption = "Needs the surface temperature";
    } else if (cap !== undefined && planetBand.maxK > cap) {
      tier = "red";
      caption = `This body up to ${fmtK(planetBand.maxK)} K — above ${cap} K`;
    } else if (floor !== undefined && planetBand.minK < floor) {
      // The matcher gates on the floor too (matchSpecies.ts, linked band).
      tier = "red";
      caption = `This body from ${fmtK(planetBand.minK)} K — below ${floor} K`;
    } else {
      tier = "blue";
      caption =
        cap !== undefined
          ? `This body up to ${fmtK(planetBand.maxK)} K — within`
          : `This body from ${fmtK(planetBand.minK)} K — within`;
    }

    out.push({
      id: "linked-temp-cap",
      label:
        floor !== undefined && cap !== undefined
          ? "Atmosphere-linked temperature band"
          : cap !== undefined
            ? "Atmosphere-linked temperature cap"
            : "Atmosphere-linked temperature floor",
      lines,
      caption,
      tier,
    });
  }
}

/*
  The measured band inside the codex one (`soft_temperature_K`). Yellow, never red, outside it:
  the matcher demotes there rather than excluding, and the card must not claim more than it does.
*/
export function softTemperatureCard(run: CardRun): void {
  const { scan, c, out } = run;
  if (c.softTemperatureK && (c.softTemperatureK.min !== undefined || c.softTemperatureK.max !== undefined)) {
    const { min, max } = c.softTemperatureK;
    const band = min !== undefined && max !== undefined ? `${min}–${max} K` : min !== undefined ? `≥ ${min} K` : `≤ ${max} K`;
    const t = scan?.SurfaceTemperature;
    let tier: EncyclopediaSpawnTier = "neutral";
    let caption = "Needs a detailed scan";
    if (scan && (t == null || Number.isNaN(t))) {
      tier = "yellow";
      caption = "Temperature not in the scan";
    } else if (scan && t != null) {
      const outside = (min !== undefined && t < min) || (max !== undefined && t > max);
      tier = outside ? "yellow" : "blue";
      caption = outside ? `${t.toFixed(1)} K — rarely recorded here; listed as unlikely` : `${t.toFixed(1)} K — within`;
    }
    out.push({ id: "soft-temp", label: "Where it is usually found", lines: [`Usually ${band}`], caption, tier });
  }
}

/* The measured orbit ceiling (`soft_max_semi_major_axis_ls`). Yellow outside, like the band above. */
export function softOrbitCard(run: CardRun): void {
  const { scan, c, out } = run;
  if (c.softMaxSemiMajorAxisLs !== undefined) {
    const max = c.softMaxSemiMajorAxisLs;
    const sma = scan?.SemiMajorAxis;
    let tier: EncyclopediaSpawnTier = "neutral";
    let caption = "Needs a detailed scan";
    if (scan && (sma == null || !Number.isFinite(sma))) {
      tier = "yellow";
      caption = "Orbit not in the scan";
    } else if (scan && sma != null) {
      const ls = sma / LIGHT_SECOND_METERS;
      const shown = ls >= 100 ? Math.round(ls).toLocaleString("en-US") : ls.toFixed(1);
      // A planet round a star: kept at a lower chance, not demoted (matchSpecies, 2026-10-09).
      const roundAStar = (() => {
        const parents = (scan as unknown as { Parents?: Record<string, unknown>[] }).Parents;
        for (const p of Array.isArray(parents) ? parents : []) {
          if (typeof p?.Planet === "number") return false;
          if (typeof p?.Star === "number") return true;
        }
        return false;
      })();
      tier = roundAStar || ls > max ? "yellow" : "blue";
      caption = roundAStar
        ? `${shown} ls round a star — rarer than on a moon; listed at a lower chance`
        : ls > max
          ? `${shown} ls — rarely recorded this wide; listed as unlikely`
          : `${shown} ls — within`;
    }
    out.push({ id: "soft-orbit", label: "Orbit round its parent", lines: [`Usually ≤ ${max} ls (close moons)`], caption, tier });
  }
}

/*
  Starlight on the body (owner, 2026-09-27), measured from the galaxy dump for every species. Only
  the gated few act on it, and only by demoting, so yellow is the worst it draws; for the rest the
  temperature already carries the same information and the range is shown for reference.
*/
export function starlightCard(run: CardRun): void {
  const { entry, ctx, out } = run;
  if (entry.starlight) {
    const s = entry.starlight;
    const lines = [
      `${formatStarlight(s.lo)}–${formatStarlight(s.hi)}× Earth's (99 % of ${s.n.toLocaleString("en-GB")} sightings)`,
      s.gate ? "Outside it: listed as unlikely" : "For reference only; the temperature decides",
    ];
    const light = ctx?.stellarIrradiance;
    let tier: EncyclopediaSpawnTier = "neutral";
    let caption = "Stars not measured yet";
    if (light !== undefined && Number.isFinite(light)) {
      const inside = light >= s.lo && light <= s.hi;
      tier = inside ? "blue" : s.gate ? "yellow" : "neutral";
      caption = `${formatStarlight(light)}× Earth's${inside ? " inside" : light < s.lo ? " — dimmer than seen" : " — brighter than seen"}`;
    }
    out.push({ id: "starlight", label: "Starlight", lines, caption, tier });
  }
}

/* Journal numeric pressure gate — hidden for bacterium (spawn cards stay minimal). */
export function pressureCard(run: CardRun): void {
  const { scan, c, bac, out } = run;
  if (!bac) {
    const pb = speciesPressureBand(c);
    if (pb && scan) {
      const lines = [
        pb.lo <= OPEN_LO / 2
          ? `≤ ${pb.hi} atm`
          : pb.hi >= OPEN_HI / 2
            ? `≥ ${pb.lo} atm`
            : `${pb.lo}–${pb.hi} atm`,
      ];
      const rawP = scan.SurfacePressure;
      let tier: EncyclopediaSpawnTier = "yellow";
      let caption = "Pressure not in the scan";
      const pAtm =
        rawP != null && rawP !== undefined && !Number.isNaN(rawP as number)
          ? journalPressureToAtm(rawP as number)
          : null;
      if (pAtm != null && Number.isFinite(pAtm)) {
        if (inRange(pAtm, c.surfacePressure!.min, c.surfacePressure!.max)) {
          tier = "blue";
          caption = `This body ${pAtm.toFixed(3)} atm — within`;
        } else {
          tier = "red";
          caption = `This body ${pAtm.toFixed(3)} atm — outside`;
        }
      }
      out.push({ id: "surface-pressure", label: "Surface pressure", lines, caption, tier });
    } else if (pb && !scan) {
      out.push({
        id: "surface-pressure",
        label: "Surface pressure",
        lines: [
          pb.lo <= OPEN_LO / 2
            ? `≤ ${pb.hi} atm`
            : pb.hi >= OPEN_HI / 2
              ? `≥ ${pb.lo} atm`
              : `${pb.lo}–${pb.hi} atm`,
        ],
        caption: "Needs a detailed scan",
        tier: "yellow",
      });
    }
  }
}

/* A pressure ceiling for one atmosphere only (Crystalline Shards on thin carbon dioxide, 2026-10-10). */
export function pressureByAtmosphereCard(run: CardRun): void {
  const { scan, c, out } = run;
  if (c.maxPressureByAtmosphere) {
    const key = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
    const words = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    const caps = Object.entries(c.maxPressureByAtmosphere);
    const here = scan ? atmosphereTypeKeyOf(scan) || null : null;
    const hit = here ? caps.find(([k]) => key(k) === here) : undefined;
    const rawP = scan?.SurfacePressure;
    const pAtm = rawP != null && !Number.isNaN(rawP as number) ? journalPressureToAtm(rawP as number) : null;
    let tier: EncyclopediaSpawnTier = "blue";
    let caption = scan ? "Not this body's atmosphere" : "Needs a detailed scan";
    if (!scan) tier = "yellow";
    else if (hit && pAtm != null && Number.isFinite(pAtm)) {
      tier = pAtm <= hit[1] ? "blue" : "red";
      caption = `This body ${pAtm.toFixed(4)} atm — ${pAtm <= hit[1] ? "within" : "over"}`;
    }
    out.push({
      id: "pressure-by-atmosphere",
      label: "Pressure on one atmosphere",
      lines: caps.map(([k, v]) => `≤ ${v} atm on ${words(k)}`),
      caption,
      tier,
    });
  }
}

/* Thin/thick pressure category gate */
export function pressureCategoryCard(run: CardRun): void {
  const { ctx, c, bac, out } = run;
  if (!bac && c.atmospherePressureCategory) {
    const cat = c.atmospherePressureCategory;
    const lines = [`${cat} atmosphere (thin is under ${THIN_ATMOSPHERE_MAX_ATM} atm)`];
    const pAtm = ctx?.surfacePressureAtm ?? null;

    let tier: EncyclopediaSpawnTier;
    let caption: string;

    if (pAtm == null || !Number.isFinite(pAtm)) {
      tier = "yellow";
      caption = "Pressure not in the scan";
    } else if (cat === "thin") {
      if (pAtm <= THIN_ATMOSPHERE_MAX_ATM) {
        tier = "blue";
        caption = `${pAtm.toFixed(3)} atm is thin`;
      } else {
        tier = "red";
        caption = `${pAtm.toFixed(3)} atm — thicker than thin`;
      }
    } else {
      if (pAtm > THIN_ATMOSPHERE_MAX_ATM) {
        tier = "blue";
        caption = `${pAtm.toFixed(3)} atm is thick`;
      } else {
        tier = "red";
        caption = `${pAtm.toFixed(3)} atm — not thick`;
      }
    }
    out.push({ id: "pressure-category", label: "Pressure category", lines, caption, tier });
  }
}
