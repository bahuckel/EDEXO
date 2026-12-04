/**
 * The encyclopedia cards for the stars and the place: host star, orbit distance, known systems, the signal count,
 * every condition, arrival distance, geological signals, supported star types and the codex notes (split out of
 * speciesSpawnConditionCards.ts, 1.4.4 §4).
 */
import { spectralKeyInTable, spectralKeysFromJournalStarType } from "./starSpectralKeys.js";
import { formatGenusStarColorSoftOneLine } from "./genusStarColorSoft.js";
import { inRange, type CardRun, type EncyclopediaSpawnTier } from "./speciesSpawnCardParts.js";

/* Parent star substring gate */
export function parentStarCard(run: CardRun): void {
  const { ctx, c, out } = run;
  if (c.parentStarTypeIncludesAnyOf?.length) {
    const lines = [`Host star must contain: ${c.parentStarTypeIncludesAnyOf.join(" / ")}`];
    const host = ctx?.parentStarType?.trim() ?? "";

    let tier: EncyclopediaSpawnTier;
    let caption: string;
    if (!host) {
      tier = "yellow";
      caption = "Host star not known yet — scan the stars";
    } else {
      const ok = c.parentStarTypeIncludesAnyOf!.some((f) =>
        host.toLowerCase().includes((f ?? "").trim().toLowerCase()),
      );
      tier = ok ? "blue" : "red";
      caption = ok ? `This body's star: ${host}` : `This body's star: ${host} — not listed`;
    }
    out.push({ id: "parent-star-type", label: "Host star type", lines, caption, tier });
  }
}

/* Orbit distance gate */
export function orbitDistanceCard(run: CardRun): void {
  const { ctx, c, out } = run;
  if (
    c.orbitDistanceFromParentStarLs?.min !== undefined ||
    c.orbitDistanceFromParentStarLs?.max !== undefined
  ) {
    const orb = c.orbitDistanceFromParentStarLs!;
    const lines = [`Orbit (${orb.min ?? "—"} … ${orb.max ?? "—"} LS from host)`];
    const v = ctx?.orbitDistanceFromParentStarLs ?? null;

    let tier: EncyclopediaSpawnTier = "yellow";
    let caption = "Orbit not known yet";

    if (v != null && Number.isFinite(v)) {
      if (inRange(v, orb.min, orb.max)) {
        tier = "blue";
        caption = `This body ${Math.round(v)} ls — within`;
      } else {
        tier = "red";
        caption = `This body ${Math.round(v)} ls — outside`;
      }
    }
    out.push({ id: "orbit-distance", label: "Orbit distance", lines, caption, tier });
  }
}

/* Known systems (Ingensradices) */
export function knownSystemsCard(run: CardRun): void {
  const { ctx, c, out } = run;
  if (c.systemAddressAnyOf?.length) {
    const sys = ctx?.systemAddress ?? null;
    const ok = sys != null && c.systemAddressAnyOf.includes(sys);
    out.push({
      id: "known-systems",
      label: "Known location",
      lines: [`Only in system${c.systemAddressAnyOf.length > 1 ? "s" : ""} ${c.systemAddressAnyOf.join(", ")}`],
      caption: sys == null ? "System unknown" : ok ? "This is the system" : "Not this system",
      tier: sys == null ? "yellow" : ok ? "blue" : "red",
    });
  }
}

/* Outside the signal count: listed whatever the DSS says. */
export function outsideSignalCountCard(run: CardRun): void {
  const { c, out } = run;
  if (c.outsideSignalCount) {
    out.push({
      id: "outside-signal-count",
      label: "Signal count",
      lines: ["Not counted in the biological signals, never named by a DSS"],
      caption: "Listed whatever the DSS says",
      tier: "neutral",
    });
  }
}

/* Every condition known and met, or not listed (Crystalline Shards, owner 2026-10-04) */
export function allConditionsCard(run: CardRun): void {
  const { c, out } = run;
  if (c.allConditionsRequired) {
    out.push({
      id: "all-conditions",
      label: "Every condition",
      lines: ["Listed only when every condition is known and met: a companion body scanned, the host star known"],
      caption: "Not shown as unlikely — unless a DSS names it",
      tier: "neutral",
    });
  }
}

/* Distance from the arrival star (Crystalline Shards) */
export function arrivalDistanceCard(run: CardRun): void {
  const { ctx, c, out } = run;
  if (c.distanceFromArrivalLs?.min !== undefined || c.distanceFromArrivalLs?.max !== undefined) {
    const arr = c.distanceFromArrivalLs!;
    const lines = [`Arrival (${arr.min ?? "—"} … ${arr.max ?? "—"} LS from the arrival star)`];
    const v = ctx?.distanceFromArrivalLs ?? null;
    let tier: EncyclopediaSpawnTier = "yellow";
    let caption = "Distance not in the scan";
    if (v != null && Number.isFinite(v)) {
      const ok = inRange(v, arr.min, arr.max);
      tier = ok ? "blue" : "red";
      caption = ok ? `This body ${Math.round(v)} ls — within` : `This body ${Math.round(v)} ls — outside`;
    }
    out.push({ id: "arrival-distance", label: "Distance from arrival", lines, caption, tier });
  }
}

/* DSS / FSS geological signal hints */
export function geologicalSignalsCard(run: CardRun): void {
  const { ctx, c, out } = run;
  if (c.geologicalSignalIncludes?.length) {
    const lines = [`Signals must contain: ${c.geologicalSignalIncludes.join(" / ")}`];
    const hints = ctx?.signalHints ?? [];

    let tier: EncyclopediaSpawnTier;
    let caption: string;

    if (!hints.length) {
      tier = "neutral";
      caption = "Not checked without the body's FSS signals";
    } else {
      // An empty fragment matches nothing, as in the matcher's gate (plan-1.4.4 §9c: "" is in every string).
      const okGeo = c.geologicalSignalIncludes!.some((frag) => {
        const f = (frag ?? "").trim().toLowerCase();
        return !!f && hints.some((h) => h.includes(f));
      });
      tier = okGeo ? "blue" : "red";
      caption = okGeo ? "Matches" : "No matching signal";
    }
    out.push({ id: "geological-signals", label: "Geological signals", lines, caption, tier });
  }
}

/* Supported star types + host spectral fit (merged colour-table + morph) */
export function supportedStarTypesCard(run: CardRun): void {
  const { entry, ctx, out } = run;
  {
    const pack = formatGenusStarColorSoftOneLine(entry, ctx?.parentStarType);
    const nulls = entry.genusStarColorNullSpectralClasses ?? [];
    if (pack.show) {
      const tier: EncyclopediaSpawnTier =
        pack.tone === "green" ? "blue" : pack.tone === "red" ? "red" : "yellow";
      const caption =
        pack.tone === "green"
          ? "This body's star has a colour for this species"
          : pack.tone === "red"
            ? "No colour for this body's star class"
            : "Host star not known yet — scan the stars";
      const hostLabel =
        pack.tone === "green" ? "Supported" : pack.tone === "red" ? "Not supported" : "Unknown";
      out.push({
        id: "supported-star-types",
        label: "Supported star types",
        lines: [
          pack.supportedSpectralList,
          `This body's star: ${pack.hostSpectralSummary} — ${hostLabel.toLowerCase()}`,
        ],
        caption,
        tier,
      });
    } else if (nulls.length && ctx?.parentStarType?.trim()) {
      const host = ctx.parentStarType!;
      const specKeys = spectralKeysFromJournalStarType(host);
      let tier: EncyclopediaSpawnTier = "neutral";
      let caption = "Star class known";

      if (specKeys.length) {
        // Families as the gate folds them ("DA" under "D", "WC" under "W"): the card and the gate agree.
        const excluded = specKeys.some((k) => spectralKeyInTable(k, nulls));
        if (excluded) {
          tier = "red";
          caption = `No colour listed for class ${specKeys.join("/")}`;
        } else {
          tier = "blue";
          caption = `${specKeys.join("/")} not in the colour table`;
        }
      } else {
        tier = "yellow";
        caption = "Star class not readable";
      }

      const lines = [`Colour-table excludes: ${nulls.join(", ")}`, `Host string: ${host}`];
      out.push({ id: "supported-star-types", label: "Supported star types", lines, caption, tier });
    }
  }
}

/* Terrain / wording notes appended on success (matcher reasons) — informational only */
export function codexNotesCard(run: CardRun): void {
  const { c, out } = run;
  if (c.matchContextNotes?.filter((n) => n?.trim()).length) {
    const trimmed = (c.matchContextNotes ?? []).map((n) => n.trim()).filter(Boolean);
    out.push({
      id: "codex-notes",
      label: "Codex terrain notes",
      lines: trimmed,
      caption: "For information",
      tier: "neutral",
    });
  }
}
