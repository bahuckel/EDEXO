/**
 * The EDDN watch tab as a collector (owner, 2026-12-04: "The idea was not to save everything scanned, only specific
 * things with filters, like exobiology above X amount, specific star or planet types, GGGs, helium giants, so on.
 * Including first discoveries of a new codex entry for the entire game (something not yet reported for that region)
 * ... very similar to [the EDDN bio collector] in a tab"). Modelled on his standalone collector
 * (F:\Projects\eddn-bio-collector, src/rules.ts and src/body.ts; read 2026-12-04, no code copied wholesale):
 *
 * - A body heard on the relay is merged across messages (its Scan, its FSS / DSS signals and genera, organic scans,
 *   codex entries) and flattened into named **fields** ({@link EDDN_FIELDS}).
 * - **Rules** are lists of conditions over those fields, joined by all / any. A body is **kept** when any enabled
 *   *keep* rule matches it, unless an enabled *drop* rule matches it first. Everything else is forgotten when its
 *   waiting time runs out. A keep rule can also ring the bell.
 *
 * Pure: the server (server/eddn/collector.ts) works the fields out and keeps what the rules say.
 */

export type EddnFieldType = "number" | "string" | "boolean" | "list";

export interface EddnFieldDef {
  key: string;
  label: string;
  type: EddnFieldType;
  group: "place" | "planet" | "atmosphere" | "signals" | "life" | "star" | "finds" | "meta";
  hint?: string;
}

/** The vocabulary rules and the Bodies filter speak (the collector's, with EDEXO's own finds added). */
export const EDDN_FIELDS: readonly EddnFieldDef[] = [
  { key: "systemName", label: "System name", type: "string", group: "place" },
  { key: "bodyName", label: "Body name", type: "string", group: "place" },
  { key: "region", label: "Region", type: "string", group: "place", hint: "the codex region, when a codex entry named it" },
  { key: "distanceFromYouLy", label: "Distance from you (ly)", type: "number", group: "place", hint: "when it was heard" },
  { key: "distanceFromSolLy", label: "Distance from Sol (ly)", type: "number", group: "place" },
  { key: "inBubble", label: "In the Bubble", type: "boolean", group: "place", hint: "a system Frontier populated" },
  { key: "planetClass", label: "Planet class", type: "string", group: "planet", hint: "journal spelling: High metal content body, Icy body, Earthlike body, Helium gas giant, …" },
  { key: "landable", label: "Landable", type: "boolean", group: "planet" },
  { key: "gravityG", label: "Gravity (g)", type: "number", group: "planet" },
  { key: "surfaceTempK", label: "Surface temperature (K)", type: "number", group: "planet" },
  { key: "surfacePressureAtm", label: "Surface pressure (atm)", type: "number", group: "planet" },
  { key: "volcanism", label: "Volcanism", type: "string", group: "planet", hint: "journal prose; empty when none" },
  { key: "terraformState", label: "Terraform state", type: "string", group: "planet", hint: "Terraformable, Terraforming, Terraformed, or empty" },
  { key: "distanceLs", label: "Distance from arrival (ls)", type: "number", group: "planet" },
  { key: "radiusKm", label: "Radius (km)", type: "number", group: "planet" },
  { key: "massEM", label: "Mass (Earth masses)", type: "number", group: "planet" },
  { key: "ringed", label: "Has rings", type: "boolean", group: "planet" },
  { key: "atmosphere", label: "Atmosphere", type: "string", group: "atmosphere", hint: "journal prose, e.g. thin carbon dioxide atmosphere; empty when none" },
  { key: "heliumPct", label: "Helium in the atmosphere (%)", type: "number", group: "atmosphere", hint: "a gas giant's helium share" },
  { key: "bioSignals", label: "Biological signals", type: "number", group: "signals" },
  { key: "geoSignals", label: "Geological signals", type: "number", group: "signals" },
  { key: "dssMapped", label: "DSS mapped", type: "boolean", group: "signals", hint: "the genera are known" },
  { key: "genera", label: "Genera", type: "list", group: "life", hint: "named by a DSS: Bacterium, Stratum, Tussock, …" },
  { key: "species", label: "Species", type: "list", group: "life", hint: "confirmed: an organic scan or a composition scan's codex entry" },
  { key: "speciesCount", label: "Species count", type: "number", group: "life" },
  {
    key: "bioValue",
    label: "Exobiology value (credits)",
    type: "number",
    group: "life",
    hint: "the confirmed species' prices added up, five times as much while the first footfall is still free (outside the Bubble)",
  },
  { key: "bioValueTop", label: "Most valuable species (credits)", type: "number", group: "life", hint: "the dearest confirmed species' list price" },
  { key: "firstFootfallFree", label: "First footfall still free", type: "boolean", group: "life", hint: "the scan says nobody has walked there (Odyssey senders)" },
  { key: "greenGasGiant", label: "Green gas giant", type: "boolean", group: "finds", hint: "edGGG catalogue or a green codex entry" },
  { key: "greenGasGiantLikely", label: "Green gas giant (likely)", type: "boolean", group: "finds", hint: "the cloud ladder calls it likely" },
  { key: "heliumGasGiant", label: "Helium gas giant", type: "boolean", group: "finds" },
  { key: "codexEntries", label: "Codex entries", type: "list", group: "finds", hint: "every codex entry logged on it, by name" },
  {
    key: "codexNewInRegion",
    label: "Codex entry new in its region",
    type: "boolean",
    group: "finds",
    hint: "a plant nobody had reported in that region (EDSM's and EDAstro's codex data and every entry the watch has heard); star and planet types never count, nothing says where they have been seen",
  },
  { key: "starType", label: "Star type (this body)", type: "string", group: "star", hint: "for a star: M, K, G, F, A, B, O, N, H, W, AeBe, TTS, D…" },
  { key: "hostStarClass", label: "Host star class", type: "string", group: "star", hint: "the nearest star it orbits" },
  { key: "mainStarClass", label: "Main star class", type: "string", group: "star" },
  { key: "starClasses", label: "Star classes in system", type: "list", group: "star" },
  { key: "wasDiscovered", label: "Was discovered", type: "boolean", group: "meta" },
  { key: "wasMapped", label: "Was mapped", type: "boolean", group: "meta" },
  { key: "software", label: "Uploader software", type: "list", group: "meta" },
];

export type EddnFieldValue = number | string | boolean | string[] | null;
export type EddnFieldValues = Record<string, EddnFieldValue>;

export type EddnOp =
  | "eq"
  | "ne"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "contains"
  | "notContains"
  | "in"
  | "notIn"
  | "isSet"
  | "isEmpty"
  | "isTrue"
  | "isFalse";

export interface EddnOpDef {
  op: EddnOp;
  label: string;
  types: readonly EddnFieldType[];
  /** Whether the operator takes a value. */
  value: boolean;
}

export const EDDN_OPS: readonly EddnOpDef[] = [
  { op: "eq", label: "equals", types: ["number", "string", "list"], value: true },
  { op: "ne", label: "does not equal", types: ["number", "string", "list"], value: true },
  { op: "lt", label: "<", types: ["number", "list"], value: true },
  { op: "lte", label: "≤", types: ["number", "list"], value: true },
  { op: "gt", label: ">", types: ["number", "list"], value: true },
  { op: "gte", label: "≥", types: ["number", "list"], value: true },
  { op: "contains", label: "contains", types: ["string", "list"], value: true },
  { op: "notContains", label: "does not contain", types: ["string", "list"], value: true },
  { op: "in", label: "is one of (comma list)", types: ["number", "string", "list"], value: true },
  { op: "notIn", label: "is none of (comma list)", types: ["number", "string", "list"], value: true },
  { op: "isSet", label: "is known", types: ["number", "string", "boolean", "list"], value: false },
  { op: "isEmpty", label: "is unknown or empty", types: ["number", "string", "boolean", "list"], value: false },
  { op: "isTrue", label: "is true", types: ["boolean"], value: false },
  { op: "isFalse", label: "is false", types: ["boolean"], value: false },
];

export interface EddnCondition {
  field: string;
  op: EddnOp;
  value?: string;
}

export interface EddnCollectRule {
  id: string;
  name: string;
  enabled: boolean;
  /** keep: a match keeps the body; drop: a match keeps it out whatever the keep rules say (checked first). */
  action: "keep" | "drop";
  match: "all" | "any";
  conditions: EddnCondition[];
  /** A keep rule that also rings the bell when it keeps a body (the hourly limit of Options → Notify me applies). */
  notify: boolean;
  /** Bodies kept (keep rules) or kept out (drop rules) since the rule was made. */
  hits: number;
}

export const EDDN_RULES_MAX = 60;
export const EDDN_CONDITIONS_MAX = 24;

const FIELD_TYPE = new Map(EDDN_FIELDS.map((f) => [f.key, f.type]));
const OP_DEF = new Map(EDDN_OPS.map((o) => [o.op, o]));

const toNumber = (v: string | undefined): number | null => {
  if (v === undefined || v.trim() === "") return null;
  const n = Number(v.trim().replace(/[\s,_]/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** Case, spaces and hyphens do not matter ("earth-like" finds "Earthlike body"). */
const fold = (s: string): string => s.toLowerCase().replace(/[\s-]+/g, "");
const splitList = (v: string | undefined): string[] =>
  (v ?? "")
    .split(",")
    .map((s) => fold(s.trim()))
    .filter(Boolean);
const isEmptyValue = (v: EddnFieldValue | undefined): boolean =>
  v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

function compare(v: number, op: "lt" | "lte" | "gt" | "gte", want: number | null): boolean {
  if (want === null) return false;
  return op === "lt" ? v < want : op === "lte" ? v <= want : op === "gt" ? v > want : v >= want;
}

/** One condition against one body's values. An unknown value never meets a comparison. */
export function eddnConditionMet(c: EddnCondition, values: EddnFieldValues): boolean {
  const v = values[c.field] ?? null;
  if (!FIELD_TYPE.has(c.field)) return false;
  switch (c.op) {
    case "isSet":
      return !isEmptyValue(v);
    case "isEmpty":
      return isEmptyValue(v);
    case "isTrue":
      return v === true;
    case "isFalse":
      return v === false;
  }
  if (isEmptyValue(v)) return false;
  const want = fold((c.value ?? "").trim());
  if (Array.isArray(v)) {
    const items = v.map(fold);
    switch (c.op) {
      case "eq":
        return items.includes(want);
      case "ne":
        return !items.includes(want);
      case "contains":
        return items.some((s) => s.includes(want));
      case "notContains":
        return !items.some((s) => s.includes(want));
      case "in":
        return items.some((s) => splitList(c.value).includes(s));
      case "notIn":
        return !items.some((s) => splitList(c.value).includes(s));
      case "lt":
      case "lte":
      case "gt":
      case "gte":
        return compare(items.length, c.op, toNumber(c.value));
    }
    return false;
  }
  if (typeof v === "number") {
    switch (c.op) {
      case "eq":
        return v === toNumber(c.value);
      case "ne":
        return v !== toNumber(c.value);
      case "lt":
      case "lte":
      case "gt":
      case "gte":
        return compare(v, c.op, toNumber(c.value));
      case "in":
        return (c.value ?? "").split(",").some((s) => toNumber(s) === v);
      case "notIn":
        return !(c.value ?? "").split(",").some((s) => toNumber(s) === v);
    }
    return false;
  }
  if (typeof v === "boolean") return false;
  const s = fold(String(v));
  switch (c.op) {
    case "eq":
      return s === want;
    case "ne":
      return s !== want;
    case "contains":
      return s.includes(want);
    case "notContains":
      return !s.includes(want);
    case "in":
      return splitList(c.value).includes(s);
    case "notIn":
      return !splitList(c.value).includes(s);
  }
  return false;
}

export function eddnRuleMatches(rule: Pick<EddnCollectRule, "match" | "conditions">, values: EddnFieldValues): boolean {
  if (!rule.conditions.length) return false;
  return rule.match === "all"
    ? rule.conditions.every((c) => eddnConditionMet(c, values))
    : rule.conditions.some((c) => eddnConditionMet(c, values));
}

export interface EddnDecision {
  keep: boolean;
  /** The keep rules that matched (none when a drop rule did). */
  kept: string[];
  dropped: string[];
}

/** Drop rules first: one match keeps the body out. Then any keep rule keeps it. */
export function eddnDecide(rules: readonly EddnCollectRule[], values: EddnFieldValues): EddnDecision {
  const dropped = rules.filter((r) => r.enabled && r.action === "drop" && eddnRuleMatches(r, values)).map((r) => r.id);
  if (dropped.length) return { keep: false, kept: [], dropped };
  const kept = rules.filter((r) => r.enabled && r.action === "keep" && eddnRuleMatches(r, values)).map((r) => r.id);
  return { keep: kept.length > 0, kept, dropped };
}

/** A rule as sent by the tab, checked: the rule, or what is wrong with it. */
export function validateEddnRule(input: unknown, existing?: EddnCollectRule): { rule: EddnCollectRule } | { error: string } {
  const r = (input && typeof input === "object" ? input : {}) as Partial<EddnCollectRule> & { conditions?: unknown };
  const name = typeof r.name === "string" ? r.name.trim().slice(0, 80) : (existing?.name ?? "");
  if (!name) return { error: "A rule needs a name." };
  const action = r.action ?? existing?.action ?? "keep";
  if (action !== "keep" && action !== "drop") return { error: "A rule keeps or drops." };
  const match = r.match ?? existing?.match ?? "all";
  if (match !== "all" && match !== "any") return { error: "A rule matches all or any of its conditions." };
  const raw = r.conditions === undefined ? existing?.conditions : r.conditions;
  if (!Array.isArray(raw) || raw.length === 0) return { error: "A rule needs at least one condition." };
  if (raw.length > EDDN_CONDITIONS_MAX) return { error: `At most ${EDDN_CONDITIONS_MAX} conditions.` };
  const conditions: EddnCondition[] = [];
  for (const c0 of raw) {
    const c = (c0 && typeof c0 === "object" ? c0 : {}) as Partial<EddnCondition>;
    const type = FIELD_TYPE.get(String(c.field));
    if (!type) return { error: `Unknown field "${String(c.field)}".` };
    const def = OP_DEF.get(c.op as EddnOp);
    if (!def || !def.types.includes(type)) return { error: `"${String(c.op)}" does not apply to ${String(c.field)}.` };
    const value = typeof c.value === "string" ? c.value.trim().slice(0, 200) : "";
    if (def.value && !value) return { error: `${EDDN_FIELDS.find((f) => f.key === c.field)!.label} ${def.label}: give a value.` };
    if (def.value && type === "number" && c.op !== "in" && c.op !== "notIn" && toNumber(value) === null)
      return { error: `"${value}" is not a number.` };
    conditions.push(def.value ? { field: String(c.field), op: def.op, value } : { field: String(c.field), op: def.op });
  }
  return {
    rule: {
      id: existing?.id ?? (typeof r.id === "string" && /^[\w-]{1,40}$/.test(r.id) ? r.id : `r${Math.random().toString(36).slice(2, 10)}`),
      name,
      enabled: typeof r.enabled === "boolean" ? r.enabled : (existing?.enabled ?? true),
      action,
      match,
      conditions,
      notify: action === "keep" && (typeof r.notify === "boolean" ? r.notify : (existing?.notify ?? false)),
      hits: existing?.hits ?? 0,
    },
  };
}

/**
 * The rules a first start begins with (owner, 2026-12-04: "exobiology above X amount, specific star or planet types,
 * GGGs, helium giants ... first discoveries of a new codex entry"): those he named on, the rest ready to switch on.
 */
export function defaultEddnRules(): EddnCollectRule[] {
  const rule = (id: string, name: string, enabled: boolean, conditions: EddnCondition[], notify = false): EddnCollectRule => ({
    id,
    name,
    enabled,
    action: "keep",
    match: "all",
    conditions,
    notify,
    hits: 0,
  });
  return [
    rule("ggg", "Green gas giants", true, [{ field: "greenGasGiant", op: "isTrue" }], true),
    rule("helium", "Helium gas giants", true, [{ field: "heliumGasGiant", op: "isTrue" }], true),
    rule("codex-new", "Codex entries new in their region", true, [{ field: "codexNewInRegion", op: "isTrue" }], true),
    rule("bio-value", "Exobiology worth 20 million or more", true, [{ field: "bioValue", op: "gte", value: "20000000" }]),
    rule("ggg-likely", "Green gas giants (likely)", false, [{ field: "greenGasGiantLikely", op: "isTrue" }]),
    rule("elw", "Earth-like worlds", false, [{ field: "planetClass", op: "eq", value: "Earthlike body" }]),
    rule("ww", "Water worlds", false, [{ field: "planetClass", op: "eq", value: "Water world" }]),
    rule("aw", "Ammonia worlds", false, [{ field: "planetClass", op: "eq", value: "Ammonia world" }]),
    rule("rare-stars", "Wolf-Rayet, Herbig and carbon stars, black holes", false, [
      { field: "starType", op: "in", value: "W, WC, WN, WNC, WO, AeBe, C, CN, CJ, CH, CHd, CS, MS, S, H, SupermassiveBlackHole" },
    ]),
    rule("bio-many", "Six or more biological signals", false, [{ field: "bioSignals", op: "gte", value: "6" }]),
  ];
}

/* ---- What the tab and the server exchange ---- */

export interface EddnCollectRecentDTO {
  at: string;
  kind: "kept" | "updated";
  key: string;
  system: string | null;
  body: string | null;
  what: string;
  rules: string[];
  distanceLy: number | null;
  /** Where its system is, when the message said. */
  pos?: { x: number; y: number; z: number } | null;
}

export interface EddnCollectStatusDTO {
  pending: number;
  kept: number;
  keptToday: number;
  droppedByRule: number;
  recent: EddnCollectRecentDTO[];
  /** What the relay carried since the watch was switched on: per "schema event", and per uploading tool. */
  byEvent: Record<string, number>;
  bySoftware: Record<string, number>;
  rules: Pick<EddnCollectRule, "id" | "name" | "enabled" | "action" | "hits" | "notify">[];
  codexRows: number;
}

export interface EddnBodyRowDTO {
  key: string;
  system: string | null;
  body: string | null;
  /** Where its system is, when the message said. */
  pos?: { x: number; y: number; z: number } | null;
  values: EddnFieldValues;
  rules: string[];
  keptAt: string;
  lastAt: string;
}

export interface EddnCodexRowDTO {
  token: string;
  name: string;
  category: string | null;
  region: string | null;
  system: string | null;
  body: string | null;
  firstAt: string;
  lastAt: string;
  count: number;
  /** The first the ledger heard of this entry in this region (and, for a plant, not in EDSM's codex data either). */
  newInRegion: boolean;
}

export interface EddnScoreRowDTO {
  app: string;
  /**
   * EDDN's anonymous sender ids x 3 minutes (an id lasts about 3 minutes, so commanders can't be counted:
   * server/eddn/collectScoreboard.ts). One decimal.
   */
  commanderHours: number;
  events: number;
  points: number;
  /** Points per commander-hour. */
  perHour: number;
  newShare: number;
  footfallShare: number;
  bubble: number;
}
