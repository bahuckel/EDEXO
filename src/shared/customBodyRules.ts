/**
 * The commander's own notable-body rules (owner, 2026-11-02: "Notable bodies rules - yes", from the Observatory
 * Explorer idea in the 2026-11-02 survey of other Elite apps). The body features (bodyFeatures.ts) are a fixed list
 * with fixed thresholds; a rule is his own: a name and up to six conditions on the body's scan, all of which must hold
 * ("landable, gravity under 0.05 g, atmosphere contains argon"). A body that meets one shows on the Notable card and
 * the system map with the rule's name and the figures that met it, and a new scan of one comes to the mail icon, as a
 * ticked feature does.
 *
 * Scan facts only, so a rule is decided the moment the body is scanned. Units are the ones the app shows (g, K, atm,
 * km, ls, days, degrees); the journal's (m/s², Pa, m, s) are converted here.
 */
import type { ExplorationScanRecord } from "./dto/scan.js";
import { ATM_TO_PA, EARTH_G_MS2, LIGHT_SECOND_METERS } from "./journalPhysics.js";
import { isChimeChoice, type ChimeChoice } from "./noticeSounds.js";
import { rareFamilyOfStarType } from "./rareStars.js";
import { isGiantStarType, isSupergiantStarType } from "./starTypeNames.js";

export type RuleField =
  | "starKind"
  | "planetType"
  | "ringType"
  | "planetClass"
  | "starType"
  | "luminosity"
  | "subclass"
  | "starMass"
  | "ageMy"
  | "absMag"
  | "heliumPct"
  | "rotationDays"
  | "axialTiltDeg"
  | "orbitLs"
  | "firstDiscovered"
  | "firstMapped"
  | "landable"
  | "terraformable"
  | "atmosphere"
  | "volcanism"
  | "gravityG"
  | "temperatureK"
  | "pressureAtm"
  | "radiusKm"
  | "massEM"
  | "distanceLs"
  | "rings"
  | "orbitDays"
  | "eccentricity"
  | "inclinationDeg"
  | "tidalLock";

export type RuleFieldKind = "number" | "text" | "flag" | "choice";

/**
 * Numbers compare; text contains or not ("none" matches no atmosphere / volcanism); flags are yes or no; a choice (a
 * star kind, a planet type, a ring type: picked from a list, owner 2026-12-05) is or is not.
 */
export type RuleOp = "lt" | "le" | "ge" | "gt" | "has" | "lacks" | "yes" | "no" | "is" | "isnt";

export interface RuleCondition {
  field: RuleField;
  op: RuleOp;
  /** A number for number fields, text for text fields; unused for flags. */
  value?: number | string;
}

export interface CustomBodyRule {
  id: string;
  name: string;
  on: boolean;
  conds: RuleCondition[];
  /**
   * The chime for this rule (owner 2026-12-05: "make sure it includes sounds made by the custom rule"): "default"
   * follows Options → Notices → Sounds → Your own rules; "off" or a sound of its own. Absent: "default".
   */
  sound?: ChimeChoice;
}

export interface RuleFieldDef {
  key: RuleField;
  label: string;
  kind: RuleFieldKind;
  unit?: string;
  /** A choice field's list. */
  options?: readonly { key: string; label: string }[];
}

/** A star's kinds for the "Star kind" pick (a giant is "giant" and, being rare, "rare" too). */
const STAR_KINDS: readonly { key: string; label: string }[] = [
  { key: "rare", label: "Any rare star (1 in 150 or rarer)" },
  { key: "O", label: "O (blue-white)" },
  { key: "B", label: "B (blue-white)" },
  { key: "A", label: "A (blue-white)" },
  { key: "F", label: "F (white)" },
  { key: "G", label: "G (white-yellow)" },
  { key: "K", label: "K (yellow-orange)" },
  { key: "M", label: "M (red dwarf)" },
  { key: "brown", label: "Brown dwarf (L, T, Y)" },
  { key: "TTS", label: "T Tauri" },
  { key: "AeBe", label: "Herbig Ae/Be" },
  { key: "W", label: "Wolf-Rayet" },
  { key: "C", label: "Carbon or S-type (C, CJ, CN, MS, S)" },
  { key: "giant", label: "Giant (red, yellow-orange)" },
  { key: "supergiant", label: "Supergiant" },
  { key: "D", label: "White dwarf" },
  { key: "N", label: "Neutron star" },
  { key: "H", label: "Black hole" },
];

/** A planet's types for the "Planet type" pick; every gas giant is also "gg". */
const PLANET_TYPES: readonly { key: string; label: string; cls?: string }[] = [
  { key: "elw", label: "Earth-like world", cls: "earthlike body" },
  { key: "ww", label: "Water world", cls: "water world" },
  { key: "aw", label: "Ammonia world", cls: "ammonia world" },
  { key: "gg", label: "Any gas giant (water giants too)" },
  { key: "gg1", label: "Class I gas giant", cls: "sudarsky class i gas giant" },
  { key: "gg2", label: "Class II gas giant", cls: "sudarsky class ii gas giant" },
  { key: "gg3", label: "Class III gas giant", cls: "sudarsky class iii gas giant" },
  { key: "gg4", label: "Class IV gas giant", cls: "sudarsky class iv gas giant" },
  { key: "gg5", label: "Class V gas giant", cls: "sudarsky class v gas giant" },
  { key: "heliumRich", label: "Helium-rich gas giant", cls: "helium rich gas giant" },
  { key: "helium", label: "Helium gas giant", cls: "helium gas giant" },
  { key: "ggWater", label: "Gas giant with water-based life", cls: "gas giant with water based life" },
  { key: "ggAmmonia", label: "Gas giant with ammonia-based life", cls: "gas giant with ammonia based life" },
  { key: "waterGiant", label: "Water giant", cls: "water giant" },
  { key: "metalRich", label: "Metal-rich body", cls: "metal rich body" },
  { key: "hmc", label: "High metal content body", cls: "high metal content body" },
  { key: "rocky", label: "Rocky body", cls: "rocky body" },
  { key: "rockyIce", label: "Rocky ice body", cls: "rocky ice body" },
  { key: "icy", label: "Icy body", cls: "icy body" },
];

const RING_TYPES: readonly { key: string; label: string }[] = [
  { key: "icy", label: "Icy" },
  { key: "rocky", label: "Rocky" },
  { key: "metalrich", label: "Metal-rich" },
  { key: "metalic", label: "Metallic" },
];

export const RULE_FIELDS: readonly RuleFieldDef[] = [
  { key: "starKind", label: "Star kind", kind: "choice", options: STAR_KINDS },
  { key: "planetType", label: "Planet type", kind: "choice", options: PLANET_TYPES },
  { key: "planetClass", label: "Planet class (words)", kind: "text" },
  { key: "starType", label: "Star type (game code)", kind: "text" },
  { key: "luminosity", label: "Luminosity class", kind: "text" },
  { key: "subclass", label: "Spectral subclass", kind: "number" },
  { key: "starMass", label: "Stellar mass", kind: "number", unit: "solar masses" },
  { key: "ageMy", label: "Star age", kind: "number", unit: "million years" },
  { key: "absMag", label: "Absolute magnitude", kind: "number" },
  { key: "landable", label: "Landable", kind: "flag" },
  { key: "terraformable", label: "Terraformable", kind: "flag" },
  { key: "atmosphere", label: "Atmosphere", kind: "text" },
  { key: "volcanism", label: "Volcanism", kind: "text" },
  { key: "gravityG", label: "Gravity", kind: "number", unit: "g" },
  { key: "temperatureK", label: "Temperature", kind: "number", unit: "K" },
  { key: "pressureAtm", label: "Pressure", kind: "number", unit: "atm" },
  { key: "radiusKm", label: "Radius", kind: "number", unit: "km" },
  { key: "massEM", label: "Mass", kind: "number", unit: "Earth masses" },
  { key: "distanceLs", label: "Distance from arrival", kind: "number", unit: "ls" },
  { key: "rings", label: "Rings", kind: "number", unit: "rings" },
  { key: "orbitDays", label: "Orbital period", kind: "number", unit: "days" },
  { key: "eccentricity", label: "Eccentricity", kind: "number" },
  { key: "inclinationDeg", label: "Inclination", kind: "number", unit: "°" },
  { key: "tidalLock", label: "Tidally locked", kind: "flag" },
  { key: "ringType", label: "Has a ring of type", kind: "choice", options: RING_TYPES },
  { key: "heliumPct", label: "Helium in the atmosphere", kind: "number", unit: "%" },
  { key: "rotationDays", label: "Rotation period", kind: "number", unit: "days" },
  { key: "axialTiltDeg", label: "Axial tilt", kind: "number", unit: "°" },
  { key: "orbitLs", label: "Orbit radius (semi-major axis)", kind: "number", unit: "ls" },
  { key: "firstDiscovered", label: "Nobody had discovered it", kind: "flag" },
  { key: "firstMapped", label: "Nobody had mapped it", kind: "flag" },
];

export const RULE_OPS: Record<RuleFieldKind, readonly { key: RuleOp; label: string }[]> = {
  number: [
    { key: "lt", label: "under" },
    { key: "le", label: "at most" },
    { key: "ge", label: "at least" },
    { key: "gt", label: "over" },
  ],
  text: [
    { key: "has", label: "contains" },
    { key: "lacks", label: "does not contain" },
  ],
  flag: [
    { key: "yes", label: "yes" },
    { key: "no", label: "no" },
  ],
  choice: [
    { key: "is", label: "is" },
    { key: "isnt", label: "is not" },
  ],
};

export const MAX_RULES = 20;
export const MAX_CONDS = 6;
const MAX_NAME = 40;
const MAX_TEXT = 40;

const FIELD = new Map(RULE_FIELDS.map((f) => [f.key, f]));

export function ruleFieldDef(key: RuleField): RuleFieldDef | undefined {
  return FIELD.get(key);
}

/** The scan fields a rule reads. Journal units: metres, seconds, m/s², pascals. */
export type RuleRecord = Partial<
  Pick<
    ExplorationScanRecord,
    | "planetClass"
    | "starType"
    | "landable"
    | "terraformState"
    | "atmosphere"
    | "volcanism"
    | "surfaceGravity"
    | "surfaceTemperature"
    | "surfacePressure"
    | "radius"
    | "massEM"
    | "distanceFromArrivalLs"
    | "rings"
    | "orbitalPeriod"
    | "eccentricity"
    | "orbitalInclination"
    | "tidalLock"
    | "subclass"
    | "luminosity"
    | "stellarMass"
    | "ageMy"
    | "absoluteMagnitude"
    | "atmosphereComposition"
    | "rotationPeriod"
    | "axialTilt"
    | "semiMajorAxis"
    | "wasDiscovered"
    | "wasMapped"
  >
>;

/** The star kinds a journal StarType answers to (STAR_KINDS keys). */
export function starKindsOf(starType: string | null | undefined): Set<string> {
  const t = (starType ?? "").trim();
  const out = new Set<string>();
  if (!t) return out;
  if (rareFamilyOfStarType(t)) out.add("rare");
  if (isSupergiantStarType(t)) out.add("supergiant");
  else if (isGiantStarType(t)) out.add("giant");
  else if (/^[OBAFGKM]$/.test(t)) out.add(t);
  else if (/^[LTY]$/.test(t)) out.add("brown");
  else if (t === "TTS" || t === "AeBe" || t === "N") out.add(t);
  else if (/^W[A-Z]*$/.test(t)) out.add("W");
  else if (/^(C|CJ|CN|CH|CHd|CS|MS|S)$/.test(t)) out.add("C");
  else if (/^D[A-Z]*$/.test(t)) out.add("D");
  else if (t === "H" || t === "SupermassiveBlackHole") out.add("H");
  return out;
}

/** The planet types a journal PlanetClass answers to (PLANET_TYPES keys). */
export function planetTypesOf(planetClass: string | null | undefined): Set<string> {
  const c = (planetClass ?? "").trim().toLowerCase().replace(/-/g, " ");
  const out = new Set<string>();
  const t = PLANET_TYPES.find((x) => x.cls === c);
  if (t) out.add(t.key);
  if (/gas giant|water giant/.test(c)) out.add("gg");
  return out;
}


function heliumOf(r: RuleRecord): number | undefined {
  const comp = r.atmosphereComposition as { Name?: unknown; Percent?: unknown }[] | undefined;
  if (!Array.isArray(comp) || !comp.length) return r.planetClass ? 0 : undefined;
  const row = comp.find((x) => String(x?.Name ?? "").toLowerCase() === "helium");
  return typeof row?.Percent === "number" ? row.Percent : 0;
}

const G0 = EARTH_G_MS2;
const ATM_PA = ATM_TO_PA;

/** The field's value in the app's units: number, text (lower case; "" for none) or flag; undefined when unknown. */
function valueOf(r: RuleRecord, f: RuleField): number | string | boolean | undefined {
  const n = (v: number | undefined, k = 1) => (typeof v === "number" && Number.isFinite(v) ? v * k : undefined);
  switch (f) {
    case "planetClass":
      return r.planetClass?.trim().toLowerCase();
    case "starType":
      return r.starType?.trim().toLowerCase();
    case "landable":
      return r.landable;
    case "terraformable":
      return r.terraformState == null ? (r.planetClass ? false : undefined) : /terraform/i.test(r.terraformState) && !/^terraformed$/i.test(r.terraformState.trim());
    case "atmosphere":
      return r.atmosphere == null ? undefined : r.atmosphere.trim().toLowerCase();
    case "volcanism":
      return r.volcanism == null ? undefined : r.volcanism.trim().toLowerCase();
    case "gravityG":
      return n(r.surfaceGravity, 1 / G0);
    case "temperatureK":
      return n(r.surfaceTemperature);
    case "pressureAtm":
      return n(r.surfacePressure, 1 / ATM_PA);
    case "radiusKm":
      return n(r.radius, 1 / 1000);
    case "massEM":
      return n(r.massEM);
    case "distanceLs":
      return n(r.distanceFromArrivalLs);
    case "rings":
      return r.rings ? r.rings.length : r.planetClass || r.starType ? 0 : undefined;
    case "orbitDays":
      return r.orbitalPeriod == null ? undefined : n(Math.abs(r.orbitalPeriod), 1 / 86_400);
    case "eccentricity":
      return n(r.eccentricity);
    case "inclinationDeg":
      return r.orbitalInclination == null ? undefined : n(Math.abs(r.orbitalInclination));
    case "tidalLock":
      return r.tidalLock;
    case "starKind":
    case "planetType":
    case "ringType":
      return undefined; // choices: check() asks choiceKeys()
    case "luminosity":
      return r.luminosity == null ? undefined : r.luminosity.trim().toLowerCase();
    case "subclass":
      return n(r.subclass);
    case "starMass":
      return n(r.stellarMass);
    case "ageMy":
      return n(r.ageMy);
    case "absMag":
      return n(r.absoluteMagnitude);
    case "heliumPct":
      return heliumOf(r);
    case "rotationDays":
      return r.rotationPeriod == null ? undefined : n(Math.abs(r.rotationPeriod), 1 / 86_400);
    case "axialTiltDeg":
      return r.axialTilt == null ? undefined : n(Math.abs(r.axialTilt), 180 / Math.PI);
    case "orbitLs":
      return n(r.semiMajorAxis, 1 / LIGHT_SECOND_METERS);
    case "firstDiscovered":
      return r.wasDiscovered == null ? undefined : !r.wasDiscovered;
    case "firstMapped":
      return r.wasMapped == null ? undefined : !r.wasMapped;
  }
}

/** A choice field's keys for the body; undefined when the body is not of the field's sort (a planet for a star kind). */
function choiceKeys(r: RuleRecord, f: RuleField): Set<string> | undefined {
  if (f === "starKind") return r.starType ? starKindsOf(r.starType) : undefined;
  if (f === "planetType") return r.planetClass ? planetTypesOf(r.planetClass) : undefined;
  if (f === "ringType") {
    if (!r.planetClass && !r.starType) return undefined;
    return new Set((r.rings ?? []).map((x) => x.ringClass.replace(/^eRingClass_/i, "").toLowerCase()));
  }
  return undefined;
}

function fmt(v: number): string {
  const a = Math.abs(v);
  return v.toLocaleString("en-US", { maximumFractionDigits: a >= 100 ? 0 : a >= 1 ? 2 : 3 });
}

/** Whether one condition holds, and the figure that made it so ("0.04 g"); null when it does not or is unknown. */
function check(r: RuleRecord, c: RuleCondition): string | null {
  const def = FIELD.get(c.field);
  if (!def) return null;
  if (def.kind === "choice") {
    const keys = choiceKeys(r, c.field);
    if (!keys) return null;
    const want = String(c.value ?? "");
    const has = keys.has(want);
    if (c.op === "is" ? !has : has) return null;
    const label = def.options?.find((o) => o.key === want)?.label ?? want;
    return `${def.label} ${c.op === "is" ? "" : "not "}${label}`.replace(/\s+/g, " ");
  }
  const v = valueOf(r, c.field);
  if (v === undefined) return null;
  if (def.kind === "flag") {
    const want = c.op === "yes";
    return v === want ? (want ? def.label : `not ${def.label.toLowerCase()}`) : null;
  }
  if (def.kind === "text") {
    const s = String(v);
    const needle = String(c.value ?? "").trim().toLowerCase();
    // "none" is the empty atmosphere / volcanism: the journal writes "".
    const has = needle === "none" ? s === "" : !!needle && s.includes(needle);
    if (c.op === "has" ? !has : has) return null;
    return `${def.label} ${s || "none"}`;
  }
  const x = typeof v === "number" ? v : NaN;
  const t = typeof c.value === "number" ? c.value : NaN;
  if (!Number.isFinite(x) || !Number.isFinite(t)) return null;
  const ok = c.op === "lt" ? x < t : c.op === "le" ? x <= t : c.op === "ge" ? x >= t : c.op === "gt" ? x > t : false;
  return ok ? `${def.label} ${fmt(x)}${def.unit ? ` ${def.unit}` : ""}` : null;
}

export type RuleKey = `rule:${string}`;

export interface RuleHit {
  key: RuleKey;
  label: string;
  why: string;
}

/** The rules a body meets, switched-on rules with at least one condition only, in the list's order. */
export function customRuleHits(r: RuleRecord, rules: readonly CustomBodyRule[]): RuleHit[] {
  const out: RuleHit[] = [];
  for (const rule of rules) {
    if (!rule.on || !rule.conds.length) continue;
    const why: string[] = [];
    let ok = true;
    for (const c of rule.conds) {
      const w = check(r, c);
      if (w == null) {
        ok = false;
        break;
      }
      why.push(w);
    }
    if (ok) out.push({ key: `rule:${rule.id}`, label: rule.name, why: why.join(", ") });
  }
  return out;
}

/** Only well-formed rules get through, at most {@link MAX_RULES} of {@link MAX_CONDS} conditions each. */
export function sanitizeCustomRules(raw: unknown): CustomBodyRule[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomBodyRule[] = [];
  const ids = new Set<string>();
  for (const x of raw.slice(0, MAX_RULES)) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) : "";
    if (!id || ids.has(id)) continue;
    const name = typeof o.name === "string" ? o.name.trim().slice(0, MAX_NAME) : "";
    const conds: RuleCondition[] = [];
    for (const c of Array.isArray(o.conds) ? o.conds.slice(0, MAX_CONDS) : []) {
      if (!c || typeof c !== "object") continue;
      const cc = c as Record<string, unknown>;
      const def = FIELD.get(cc.field as RuleField);
      if (!def || !RULE_OPS[def.kind].some((op) => op.key === cc.op)) continue;
      const op = cc.op as RuleOp;
      if (def.kind === "number") {
        if (typeof cc.value !== "number" || !Number.isFinite(cc.value)) continue;
        conds.push({ field: def.key, op, value: cc.value });
      } else if (def.kind === "text") {
        const v = typeof cc.value === "string" ? cc.value.trim().slice(0, MAX_TEXT) : "";
        if (!v) continue;
        conds.push({ field: def.key, op, value: v });
      } else if (def.kind === "choice") {
        if (!def.options?.some((x) => x.key === cc.value)) continue;
        conds.push({ field: def.key, op, value: cc.value as string });
      } else conds.push({ field: def.key, op });
    }
    ids.add(id);
    out.push({
      id,
      name: name || "My rule",
      on: o.on !== false,
      conds,
      ...(isChimeChoice(o.sound) && o.sound !== "default" ? { sound: o.sound } : {}),
    });
  }
  return out;
}
