/*
  The notices a live `Scan` can raise (notices.ts): a notable type, a green gas giant candidate, jumponium, the body
  features and his own rules, and a personal radius record. Moved out of the createNoticesService closure unchanged
  (1.4.4 split); it reads and writes the service's state through NoticesCore.
*/
import { BODY_FEATURES, bodyFeatures, directParent, featureRecordFromScan } from "../shared/bodyFeatures.js";
import { customRuleHits } from "../shared/customBodyRules.js";
import { greenGiantLabel } from "../shared/greenGasGiant.js";
import { bodyKey as toBodyKey } from "../shared/bodyKey.js";
import { RECIPES, RAW_CAP, bodyJumponium, hitLabel, jumpElement, type JumpElement } from "../shared/jumponium.js";
import {
  DEFAULT_NOTIFY_PREFS,
  formatRadius,
  notableKindFor,
  recordTypeLabel,
  type NotableKind,
  type RecordMarkDTO,
} from "../shared/notices.js";
import { EARTH_G_MS2 } from "../shared/journalPhysics.js";
import { rareFamilyOfStarType, rareFamilyOneIn } from "../shared/rareStars.js";
import { starTypeLabel } from "../shared/starTypeNames.js";
import { gasSharePercent } from "../shared/atmosphereGasShare.js";
import type { PlanetScan } from "../shared/types.js";
import { add, num, shortBodyName, str, type NoticesCore } from "./noticesCore.js";
import { recordKey, sameBody, scanSubject, seed, versusGalactic } from "./noticesRecords.js";
import type { Line, NoticesContext } from "./noticesTypes.js";

const NOTABLE_TITLE: Partial<Record<NotableKind, string>> = {
  earthlike: "Earth-like world",
  water: "Water world",
  ammonia: "Ammonia world",
  helium: "Helium gas giant",
};

export function onScan(c: NoticesCore, line: Line, ctx: NoticesContext): boolean {
  const { state } = c;
  if (str(line.ScanType) === "NavBeaconDetail") return false;
  const addr = num(line.SystemAddress);
  const bodyId = num(line.BodyID);
  if (addr == null || bodyId == null) return false;
  const bodyKey = toBodyKey(addr, bodyId);
  if (ctx.isKnownBody(bodyKey)) return false;
  const system = str(line.StarSystem) || ctx.currentSystem().name;
  const body = shortBodyName(str(line.BodyName), system) || `Body ${bodyId}`;
  const at = str(line.timestamp) || new Date(c.now()).toISOString();
  const base = { at, system, systemAddress: addr, body, bodyKey };
  let added = false;

  const planetClass = str(line.PlanetClass);
  const kind = str(line.StarType) ? null : notableKindFor(planetClass, str(line.TerraformState));
  if (kind && state.prefs.notable[kind]) {
    const tf = str(line.TerraformState).toLowerCase() === "terraformable";
    added =
      add(c, {
        ...base,
        id: `notable:${bodyKey}`,
        kind: "notable",
        title: `${NOTABLE_TITLE[kind] ?? planetClass}${tf ? " (terraformable)" : ""}`,
        text: `${body} in ${system}`,
      }) || added;
  }

  // A rare star class (shared/rareStars.ts; owner 2026-12-05: "add them to notable bodies").
  const starType = str(line.StarType);
  const rare = rareFamilyOfStarType(starType);
  if (rare && (state.prefs.rareStars ?? DEFAULT_NOTIFY_PREFS.rareStars)[rare]) {
    added =
      add(c, {
        ...base,
        id: `rarestar:${bodyKey}`,
        kind: "notable",
        title: `Rare star: ${starTypeLabel(starType, num(line.Subclass))}`,
        text: `${body} in ${system} — ${rareFamilyOneIn(rare)}`,
      }) || added;
  }

  if (state.prefs.notable.green && !str(line.StarType) && ctx.greenGiant) {
    const v = ctx.greenGiant({
      systemAddress: addr,
      bodyId,
      bodyName: str(line.BodyName),
      planetClass: planetClass || undefined,
      surfaceTemperature: num(line.SurfaceTemperature) ?? undefined,
      massEM: num(line.MassEM) ?? undefined,
      radius: num(line.Radius) ?? undefined,
    });
    if (v) {
      added =
        add(c, { ...base, id: `ggg:${bodyKey}`, kind: "notable", title: greenGiantLabel(v), text: `${body} in ${system} — ${v.why}` }) ||
        added;
    }
  }

  // The owner's photo list (his exe only: ctx.photoTarget is absent elsewhere): a gas giant worth a System map photo.
  if (ctx.photoTarget && /giant/i.test(planetClass)) {
    const he = gasSharePercent({ atmosphereComposition: line.AtmosphereComposition } as unknown as PlanetScan, "Helium");
    const ringed = Array.isArray(line.Rings) && line.Rings.length > 0;
    const p = ctx.photoTarget({ planetClass, surfaceTemperature: num(line.SurfaceTemperature), heliumPct: he, ringed, systemAddress: addr });
    if (p) {
      const ls = num(line.DistanceFromArrivalLS);
      added =
        add(c, {
          ...base,
          id: `photo:${bodyKey}`,
          kind: "notable",
          title: p.title,
          text: `${body} in ${system} — ${p.why}${ls != null ? ` · ${Math.round(ls).toLocaleString("en-US")} ls` : ""}`,
        }) || added;
    }
  }

  const jp = state.prefs.jumponium?.tiers ? state.prefs.jumponium : DEFAULT_NOTIFY_PREFS.jumponium;
  if (jp.on && line.Landable === true) {
    const bj = bodyJumponium(line.Materials);
    const stock = ctx.rawStock?.() ?? null;
    // The elements of the injections and refills he gathers for (owner: "custom for basic/standard/premium").
    const afmOn = jp.afm ?? { basic: false, standard: false, premium: false };
    const tiers = RECIPES.filter((i) => (i.kind === "fsd" ? jp.tiers[i.tier] : afmOn[i.tier]));
    // Common elements (carbon, nickel, chromium, manganese) are never a reason to fly anywhere (review 1.2.16).
    const wanted = new Set(
      tiers.flatMap((i) => Object.keys(i.recipe) as JumpElement[]).filter((k) => !jumpElement(k).common),
    );
    // Short of: under the number set, and never at the grade's cap — a full hold takes no more (review 1.2.16).
    const short = (k: JumpElement) => (stock?.[k] ?? 0) < Math.min(jp.target, RAW_CAP[jumpElement(k).grade]);
    const rich = (bj?.hits ?? []).filter((h) => h.good && wanted.has(h.key) && (!jp.onlyShort || stock == null || short(h.key)));
    if (rich.length) {
      const served = tiers.filter((i) => rich.some((h) => h.key in i.recipe));
      const kinds = new Set(served.map((i) => i.kind));
      const head =
        kinds.size > 1
          ? `Laboratory (${served.map((i) => `${i.kind === "fsd" ? "FSD" : "AFM"} ${i.name}`).join(", ")})`
          : `${kinds.has("afm") ? "AFM refill" : "Jumponium"} (${served.map((i) => i.name).join(", ")})`;
      const g = num(line.SurfaceGravity);
      const ls = num(line.DistanceFromArrivalLS);
      const facts = [g != null ? `${(g / EARTH_G_MS2).toFixed(2)} g` : "", ls != null ? `${Math.round(ls).toLocaleString("en-US")} ls` : ""]
        .filter(Boolean)
        .join(", ");
      const have = stock ? ` · aboard ${rich.map((h) => `${jumpElement(h.key).symbol} ${stock[h.key] ?? 0}`).join(", ")}` : "";
      added =
        add(c, {
          ...base,
          id: `jumponium:${bodyKey}`,
          kind: "jumponium",
          title: `${head}: ${rich.map(hitLabel).join(", ")}`,
          text: `${body} in ${system}${facts ? ` — ${facts}` : ""}${have}`,
        }) || added;
    }
  }

  if (BODY_FEATURES.some((f) => state.prefs.features[f.key])) {
    const dp = directParent(line.Parents);
    const parent = dp && dp.kind !== "Null" ? (ctx.scanOf?.(toBodyKey(addr, dp.id)) ?? null) : null;
    for (const f of bodyFeatures(featureRecordFromScan(line), parent)) {
      if (!state.prefs.features[f.key]) continue;
      // A helium-rich boxel is the boxel's mark, not the body's: once per system (owner 2026-12-08: "activate only once
      // per system, as it gets annoying in systems like Dryoea Flyao TO-H d10-1340").
      const id = f.key === "heliumRich" ? `feature:${f.key}:system:${addr}` : `feature:${f.key}:${bodyKey}`;
      added = add(c, { ...base, id, kind: "notable", title: f.label, text: `${body} in ${system} — ${f.why}` }) || added;
    }
  }
  // His own rules, as a feature (shared/customBodyRules.ts; owner, 2026-11-02).
  if (state.prefs.customRules?.some((r) => r.on)) {
    for (const h of customRuleHits(featureRecordFromScan(line), state.prefs.customRules)) {
      added = add(c, { ...base, id: `${h.key}:${bodyKey}`, kind: "notable", title: h.label, text: `${body} in ${system} — ${h.why}` }) || added;
    }
  }

  const s = scanSubject({
    starType: str(line.StarType) || undefined,
    planetClass: planetClass || undefined,
    radius: num(line.Radius) ?? undefined,
  });
  if (s && state.prefs.records) {
    c.bests ??= seed(ctx);
    const k = recordKey(s.subject, s.type);
    const b = c.bests.get(k);
    const fullName = str(line.BodyName) || system;
    if (!b) c.bests.set(k, { largest: s.radius, smallest: s.radius, largestBody: fullName, smallestBody: fullName, count: 1 });
    else {
      b.count++;
      for (const which of ["largest", "smallest"] as const) {
        const beats = which === "largest" ? s.radius > b.largest : s.radius < b.smallest;
        if (!beats) continue;
        const mark: RecordMarkDTO = {
          bodyKey,
          systemAddress: addr,
          bodyId,
          system,
          body,
          subject: s.subject,
          type: s.type,
          which,
          radius: s.radius,
          previous: which === "largest" ? b.largest : b.smallest,
          at,
        };
        if (which === "largest") {
          b.largest = s.radius;
          b.largestBody = fullName;
        } else {
          b.smallest = s.radius;
          b.smallestBody = fullName;
        }
        state.records.push(mark);
        // EDAstro's galactic record, when downloaded: how this one compares.
        const g = ctx.galacticRecord?.(k)?.[which] ?? null;
        const vs = g ? versusGalactic(s.radius, fullName, g, which) : null;
        const label = `${which} ${recordTypeLabel(s.subject, s.type)}`;
        added =
          add(c, {
            ...base,
            id: `record:${which}:${k}:${bodyKey}`,
            kind: "record",
            title:
              vs === "beyond"
                ? `Beyond EDAstro's galactic record: ${label}`
                : vs === "ties"
                  ? `Ties EDAstro's galactic record: ${label}`
                  : `Your record: ${label}`,
            text:
              `${body} in ${system} — ${formatRadius(mark.radius, mark.subject)} (was ${formatRadius(mark.previous, mark.subject)})` +
              (g
                ? ` · galactic ${formatRadius(g.radius, mark.subject)}` +
                  (vs === "ties" ? ` (${g.body}${sameBody(g.body, fullName) ? ", this body" : ", the same to EDAstro's precision"})` : "")
                : ""),
          }) || added;
      }
    }
  } else if (s && c.bests) {
    // Records off: keep the bests honest so turning them back on does not announce old news.
    const b = c.bests.get(recordKey(s.subject, s.type));
    if (b) {
      b.count++;
      const fullName = str(line.BodyName) || system;
      if (s.radius > b.largest) {
        b.largest = s.radius;
        b.largestBody = fullName;
      }
      if (s.radius < b.smallest) {
        b.smallest = s.radius;
        b.smallestBody = fullName;
      }
    }
  }
  return added;
}
