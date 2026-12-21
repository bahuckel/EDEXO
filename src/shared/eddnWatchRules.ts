/**
 * EDDN watch, step 3 (docs/plan-01122026-eddn-watch.md §3.4-3.5; owner, 2026-12-01: "custom rules on what to follow and
 * notify you for (GGGs, Helium gas giants, custom codex entries and so on"): which of other commanders' uploads he is
 * told of. Pure: the server feeds it bodies (server/eddn/watchBodies.ts) and codex entries (watchEvents.ts) and turns
 * what it returns into notices.
 *
 * - **Ready-made rules** to tick: green gas giants (the edGGG catalogue or a green codex entry; the cloud ladder's
 *   "likely" ones as a second tick), Helium gas giants, Earth-like / water / ammonia worlds, terraformable bodies, a
 *   Wolf-Rayet, Herbig, carbon star, black hole or neutron star scanned, a K10-Type Anomaly (it spawns only near green
 *   gas giants), an NSP signal where no phenomenon is named yet, and biological signals from a number up.
 * - **His own body rules** (shared/customBodyRules.ts), the same ones the Notable card uses, run on EDDN scans too when
 *   he says so.
 * - **Codex rules**: an entry whose name holds a text ("Green Gas Giant", "Amphora", "Fumerola Aquatis").
 * - **Range**: within N ly of him, or anywhere.
 * - **At most N notices an hour per rule**; the rest of that hour is counted and told in one line.
 * - **Only new discoveries** (owner 2026-12-05: "a "is New Discovery" rule ... get only ones that are not scanned"):
 *   with it on, a body counts only when its scan says nobody had discovered it (`WasDiscovered: false`), and a codex
 *   entry only when a body of its system was heard undiscovered within EDDN_NEW_CODEX_WAIT_MS (server side).
 *
 * Defaults are the plan's proposals (§5, not yet answered): off; green and Helium gas giants ticked; anywhere; ten an
 * hour per rule.
 */
import { classifyGreenGiant, greenCodexId, isK10CodexName, K10_REGIONS } from "./greenGasGiant.js";
import { customRuleHits, type CustomBodyRule } from "./customBodyRules.js";
import { STAR_CLASSES, starClassIndex } from "./galaxyTraits.js";
import { heliumRichShare } from "./heliumRich.js";
import { boxelFrame } from "./stellarPlacement.js";
import { rareFamilyOfStarType, rareFamilyOneIn, type RareStarFamily } from "./rareStars.js";
import { starTypeLabel } from "./starTypeNames.js";

export type EddnPresetKey =
  | "ggg"
  | "gggLikely"
  | "helium"
  | "earthlike"
  | "water"
  | "ammonia"
  | "terraformable"
  | "wolfRayet"
  | "herbig"
  | "carbon"
  | "supergiant"
  | "giant"
  | "oStar"
  | "exotic"
  | "blackHole"
  | "neutron"
  | "k10"
  | "nsp"
  | "heliumRich";

/**
 * The ready-made rules. `rare`: a rare star class (shared/rareStars.ts, 1 in 150 main stars or rarer; owner
 * 2026-12-05), shown under its own heading with its share on hover.
 */
export const EDDN_PRESETS: readonly { key: EddnPresetKey; label: string; rare?: string }[] = [
  { key: "ggg", label: "Green gas giants (catalogued or a green codex entry)" },
  { key: "gggLikely", label: "Green gas giants the cloud ladder calls likely" },
  { key: "helium", label: "Helium gas giants" },
  { key: "earthlike", label: "Earth-like worlds" },
  { key: "water", label: "Water worlds" },
  { key: "ammonia", label: "Ammonia worlds" },
  { key: "terraformable", label: "Terraformable bodies" },
  { key: "wolfRayet", label: "Wolf-Rayet stars", rare: rareFamilyOneIn("wolfRayet") },
  { key: "carbon", label: "Carbon and S-type stars", rare: rareFamilyOneIn("carbon") },
  { key: "supergiant", label: "Supergiants", rare: rareFamilyOneIn("supergiant") },
  { key: "giant", label: "Red and yellow-orange giants", rare: rareFamilyOneIn("giant") },
  { key: "oStar", label: "O stars", rare: rareFamilyOneIn("oStar") },
  { key: "herbig", label: "Herbig Ae/Be stars", rare: rareFamilyOneIn("herbig") },
  { key: "blackHole", label: "Black holes", rare: rareFamilyOneIn("blackHole") },
  { key: "exotic", label: "Exotic stars", rare: rareFamilyOneIn("exotic") },
  { key: "neutron", label: "Neutron stars" },
  { key: "k10", label: "K10-Type Anomalies (they spawn only near green gas giants)" },
  { key: "nsp", label: "Notable stellar phenomena nobody has named yet (the arrival signal, where none is known)" },
  { key: "heliumRich", label: "Helium-rich boxels (a gas giant reads 31 % helium or more)" },
];

/**
 * The "Helium-rich boxels" rule (owner 2026-12-02: off by default): a gas giant reading this much helium or more marks
 * its boxel — every gas giant in a boxel reads about the same helium, and from here on a good share of its systems with
 * a gas giant hold a helium-rich one (shared/heliumRich.ts, one system read: 47 % at 31 %, 82 % at 33 %).
 */
export const EDDN_HELIUM_RICH_FROM = 31;

export interface EddnCodexRule {
  id: string;
  /** What the notice calls it; the text when left empty. */
  name: string;
  on: boolean;
  /** Matched, case-insensitively, inside the entry's English name (else its token). */
  text: string;
}

export interface EddnWatchPrefsDTO {
  on: boolean;
  presets: Record<EddnPresetKey, boolean>;
  /** Biological signals on a body from this many up; null: not watched. */
  bioMin: number | null;
  /** His own body rules (notify prefs' `customRules`) on EDDN scans too. */
  myRules: boolean;
  codexRules: EddnCodexRule[];
  /** Only within this many ly of him; null: anywhere. */
  maxLy: number | null;
  /** At most this many notices an hour per rule. */
  perHour: number;
  /** Only new discoveries: bodies nobody had discovered; codex entries in a system heard undiscovered. */
  newOnly: boolean;
}

/** A codex entry under "only new discoveries" waits this long for a body of its system heard undiscovered. */
export const EDDN_NEW_CODEX_WAIT_MS = 5 * 60_000;
/**
 * How long an NSP signal waits for a codex entry naming the phenomenon (the commander dropping at it) before it is told
 * as unnamed (server/eddn/eddnWatchNotices.ts).
 */
export const EDDN_NSP_NAME_WAIT_MS = 10 * 60_000;

export const EDDN_CODEX_RULES_MAX = 20;
export const EDDN_PER_HOUR_MAX = 100;
const TEXT_MAX = 60;

export const DEFAULT_EDDN_WATCH_PREFS: EddnWatchPrefsDTO = {
  on: false,
  presets: {
    ggg: true,
    gggLikely: false,
    helium: true,
    earthlike: false,
    water: false,
    ammonia: false,
    terraformable: false,
    wolfRayet: false,
    herbig: false,
    carbon: false,
    supergiant: false,
    giant: false,
    oStar: false,
    exotic: false,
    blackHole: false,
    neutron: false,
    k10: false,
    nsp: false,
    heliumRich: false,
  },
  bioMin: null,
  myRules: false,
  codexRules: [],
  maxLy: null,
  perHour: 10,
  newOnly: false,
};

/** A saved or sent setting made whole: what is missing or malformed keeps the previous value. */
export function mergeEddnWatchPrefs(prev: EddnWatchPrefsDTO | undefined, raw: unknown): EddnWatchPrefsDTO {
  const p: EddnWatchPrefsDTO = { ...DEFAULT_EDDN_WATCH_PREFS, ...(prev ?? {}) };
  p.presets = { ...DEFAULT_EDDN_WATCH_PREFS.presets, ...(prev?.presets ?? {}) };
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const bool = (v: unknown, cur: boolean) => (typeof v === "boolean" ? v : cur);
  const pr = r.presets && typeof r.presets === "object" ? (r.presets as Record<string, unknown>) : {};
  const presets = { ...p.presets };
  for (const { key } of EDDN_PRESETS) presets[key] = bool(pr[key], presets[key]);
  const count = (v: unknown, cur: number | null, lo: number, hi: number): number | null =>
    v === null ? null : typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : cur;
  return {
    on: bool(r.on, p.on),
    presets,
    bioMin: "bioMin" in r ? count(r.bioMin, p.bioMin, 1, 20) : p.bioMin,
    myRules: bool(r.myRules, p.myRules),
    codexRules: Array.isArray(r.codexRules) ? sanitizeCodexRules(r.codexRules) : sanitizeCodexRules(p.codexRules),
    maxLy: "maxLy" in r ? count(r.maxLy, p.maxLy, 1, 100_000) : p.maxLy,
    perHour: count(r.perHour, p.perHour, 1, EDDN_PER_HOUR_MAX) ?? p.perHour,
    newOnly: bool(r.newOnly, p.newOnly),
  };
}

function sanitizeCodexRules(raw: unknown): EddnCodexRule[] {
  if (!Array.isArray(raw)) return [];
  const out: EddnCodexRule[] = [];
  const ids = new Set<string>();
  // Every id a rule already carries is taken before any is made: a new rule's made-up id must not equal a later
  // rule's own (it would share that rule's hourly cap and notice ids).
  const given = new Set(raw.map((x) => (x && typeof x === "object" ? (x as { id?: unknown }).id : null)).filter((v): v is string => typeof v === "string"));
  for (const x of raw) {
    if (!x || typeof x !== "object" || out.length >= EDDN_CODEX_RULES_MAX) continue;
    const o = x as Record<string, unknown>;
    const text = typeof o.text === "string" ? o.text.trim().slice(0, TEXT_MAX) : "";
    let id = typeof o.id === "string" && /^[\w-]{1,40}$/.test(o.id) ? o.id : "";
    if (!text) continue;
    if (!id || ids.has(id)) {
      const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 20);
      for (let k = out.length; ; k++) {
        id = `c${k}-${slug}`;
        if (!ids.has(id) && !given.has(id)) break;
      }
    }
    ids.add(id);
    out.push({
      id,
      name: typeof o.name === "string" ? o.name.trim().slice(0, TEXT_MAX) : "",
      on: o.on !== false,
      text,
    });
  }
  return out;
}

/* --------------------------------------------------------------------------------------------- matching */

/** Light years, galactic coordinates. */
export type Pos = { x: number; y: number; z: number };

/** One body as the watch has joined it (server/eddn/watchBodies.ts), the part the rules read. */
export interface EddnBodyFacts {
  key: string;
  systemId64: string;
  system: string | null;
  body: string | null;
  pos: Pos | null;
  scan: (Parameters<typeof customRuleHits>[0] & { starType?: string; subclass?: number; heliumPct?: number }) | null;
  bio: number | null;
  /** The scan's `WasDiscovered`; null or absent: not heard yet. */
  discovered?: boolean | null;
  at: string;
  software?: string | null;
}

/** One codex entry as the watch decoded it (server/eddn/watchEvents.ts). */
export interface EddnCodexFacts {
  systemId64: string;
  system: string | null;
  bodyId: number | null;
  body: string | null;
  pos: Pos | null;
  token: string;
  /** The token made readable, for when the English name is not known. */
  name: string;
  at: string;
  software?: string | null;
}

export interface EddnFind {
  /** `preset:ggg`, `rule:<id>` (his body rule), `codex:<id>`. */
  ruleKey: string;
  label: string;
  /** What met it: "Helium gas giant", "edGGG catalogue #12", "Codex: Green Gas Giant". */
  why: string;
  /** The thing found, once per rule: the body's key, or system + body + entry for a codex entry. */
  subject: string;
  systemId64: string;
  system: string | null;
  body: string | null;
  distanceLy: number | null;
  at: string;
  software: string | null;
}

/** The bell's notice id of a find: one per rule and subject. */
export function eddnNoticeId(f: Pick<EddnFind, "ruleKey" | "subject">): string {
  return `eddn:${f.ruleKey}:${f.subject}`;
}

export interface EddnMatchContext {
  /** Where he is; null when not known (then the range is not applied). */
  here: Pos | null;
  /** His body rules (notify prefs' `customRules`). */
  customRules: readonly CustomBodyRule[];
  /** A codex token's English name (`$Codex_Ent_Green_Sudarsky_Class_I_Name;` → "Green Gas Giant"); null: unknown. */
  codexName?: (token: string) => string | null;
  /** The galaxy region at a point; null: unknown (the NSP rule's K10 hint). */
  regionAt?: (pos: Pos) => string | null;
  /** A phenomenon is already named in this system (EDAstro's codex file, or a codex entry the watch heard). */
  nspKnown?: (systemId64: string) => boolean;
}

/** An NSP's arrival signal as the watch decoded it (server/eddn/watchEvents.ts). */
export interface EddnNspFacts {
  systemId64: string;
  system: string | null;
  pos: Pos | null;
  /** In a planet's ring rather than in open space. */
  ring: boolean;
  at: string;
  software?: string | null;
}

const dist = (a: Pos | null, b: Pos | null): number | null =>
  a && b ? Math.round(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) * 10) / 10 : null;

const inRange = (prefs: EddnWatchPrefsDTO, d: number | null) => prefs.maxLy == null || d == null || d <= prefs.maxLy;

/** "Eol Prou AB-C d1" from "Eol Prou AB-C d1-23" (or "Aaesoa AA-A h12": a boxel numbered 0 has no hyphen); null otherwise. */
export function boxelNameOf(system: string | null): string | null {
  const m = system ? /^(.+ [A-Z][A-Z]-[A-Z] [a-h])((?:[0-9]+)-)?[0-9]+$/i.exec(system.trim()) : null;
  if (!m) return null;
  return m[2] ? `${m[1]}${m[2].slice(0, -1)}` : m[1]!;
}

const presetLabel = (k: EddnPresetKey) => EDDN_PRESETS.find((p) => p.key === k)!.label.replace(/ \(.*\)$/, "");

const PLANET_PRESETS: readonly [EddnPresetKey, string][] = [
  ["helium", "helium gas giant"],
  ["earthlike", "earthlike body"],
  ["water", "water world"],
  ["ammonia", "ammonia world"],
];
const STAR_PRESETS: readonly [EddnPresetKey, string][] = [
  ["wolfRayet", "W"],
  ["herbig", "AeBe"],
  ["carbon", "C"],
  ["neutron", "N"],
];

const RARE_FAMILY_PRESET: Partial<Record<RareStarFamily, EddnPresetKey>> = {
  supergiant: "supergiant",
  giant: "giant",
  oStar: "oStar",
  blackHole: "blackHole",
  exotic: "exotic",
};

/** What one body (as it now stands) meets: each switched-on rule once. Empty while the watch is off. */
export function eddnBodyFinds(b: EddnBodyFacts, prefs: EddnWatchPrefsDTO, ctx: EddnMatchContext): EddnFind[] {
  if (!prefs.on) return [];
  // Only new discoveries: the scan must say nobody had discovered it (asked again when the scan arrives).
  if (prefs.newOnly && b.discovered !== false) return [];
  const d = dist(b.pos, ctx.here);
  if (!inRange(prefs, d)) return [];
  const out: EddnFind[] = [];
  const add = (ruleKey: string, label: string, why: string) =>
    out.push({ ruleKey, label, why, subject: b.key, systemId64: b.systemId64, system: b.system, body: b.body, distanceLy: d, at: b.at, software: b.software ?? null });
  const s = b.scan;
  if (s) {
    const pc = (s.planetClass ?? "").trim().toLowerCase();
    for (const [k, cls] of PLANET_PRESETS) if (prefs.presets[k] && pc === cls) add(`preset:${k}`, presetLabel(k), s.planetClass!);
    if (prefs.presets.terraformable && /terraformable/i.test(s.terraformState ?? "")) add("preset:terraformable", presetLabel("terraformable"), `${s.planetClass ?? "body"}, terraformable`);
    if (prefs.presets.ggg || prefs.presets.gggLikely) {
      const v = classifyGreenGiant({
        planetClass: s.planetClass,
        surfaceTemperatureK: s.surfaceTemperature,
        massEM: s.massEM,
        radiusM: s.radius,
        bodyName: b.body,
      });
      if (v && (v.level === "confirmed" || v.level === "catalogued") && prefs.presets.ggg) add("preset:ggg", presetLabel("ggg"), v.why);
      else if (v && v.level === "likely" && prefs.presets.gggLikely) add("preset:gggLikely", "Green gas giant (likely)", v.why);
    }
    if (s.starType) {
      const key = STAR_CLASSES[starClassIndex(s.starType)]?.key;
      const words = starTypeLabel(s.starType, s.subclass);
      for (const [k, want] of STAR_PRESETS) if (prefs.presets[k] && key === want) add(`preset:${k}`, presetLabel(k), words);
      // The rare classes the letter keys do not tell apart (a giant is its letter) and the black holes, the supermassive one too.
      const fam = rareFamilyOfStarType(s.starType);
      const k = fam ? RARE_FAMILY_PRESET[fam] : undefined;
      if (k && prefs.presets[k]) add(`preset:${k}`, presetLabel(k), words);
    }
    if (prefs.myRules) for (const h of customRuleHits(s, ctx.customRules)) add(h.key, h.label, h.why);
    /*
      Helium-rich boxels: the thing found is the boxel, so it is told once whichever of its gas giants is heard. Not
      the pure "Helium gas giant" class (97 % helium: its own make-up, not the boxel's; live trial 2026-12-02, 52
      Herculis), and only a procedurally named system: a hand-placed one is not its boxel's.
    */
    const he = s.heliumPct;
    const boxel = boxelNameOf(b.system);
    if (prefs.presets.heliumRich && boxel && /gas giant/.test(pc) && pc !== "helium gas giant" && he != null && he >= EDDN_HELIUM_RICH_FROM) {
      const frame = boxelFrame(b.systemId64);
      const share = heliumRichShare(he, 1);
      if (frame && share != null) {
        out.push({
          ruleKey: "preset:heliumRich",
          label: "Helium-rich boxel",
          why: `${boxel}: a gas giant reads ${he.toFixed(1)} % helium; about ${Math.round(share * 100)} % of the boxel's systems with a gas giant hold a helium-rich one`,
          subject: `boxel:${frame.base}`,
          systemId64: b.systemId64,
          system: b.system,
          body: b.body,
          distanceLy: d,
          at: b.at,
          software: b.software ?? null,
        });
      }
    }
  }
  if (prefs.bioMin != null && b.bio != null && b.bio >= prefs.bioMin)
    add("preset:bio", `${prefs.bioMin}+ biological signals`, `${b.bio} biological signal${b.bio === 1 ? "" : "s"}`);
  return out;
}

/** What one codex entry meets: a green gas giant or K10 entry (presets), his codex rules. Empty while off. */
export function eddnCodexFinds(e: EddnCodexFacts, prefs: EddnWatchPrefsDTO, ctx: EddnMatchContext): EddnFind[] {
  if (!prefs.on) return [];
  const d = dist(e.pos, ctx.here);
  if (!inRange(prefs, d)) return [];
  const english = ctx.codexName?.(e.token) ?? null;
  const shown = english ?? e.name;
  const subject = `${e.systemId64}:${e.bodyId ?? "-"}:${e.token}`;
  const out: EddnFind[] = [];
  const add = (ruleKey: string, label: string, why: string) =>
    out.push({ ruleKey, label, why, subject, systemId64: e.systemId64, system: e.system, body: e.body, distanceLy: d, at: e.at, software: e.software ?? null });
  if (prefs.presets.ggg && greenCodexId(e.token)) add("preset:ggg", presetLabel("ggg"), `Codex: ${shown}`);
  if (prefs.presets.k10 && isK10CodexName(e.token)) add("preset:k10", presetLabel("k10"), `Codex: ${shown}`);
  const hay = `${english ?? ""}\n${e.name}\n${e.token}`.toLowerCase();
  for (const r of prefs.codexRules) {
    if (r.on && hay.includes(r.text.toLowerCase())) add(`codex:${r.id}`, r.name || r.text, `Codex: ${shown}`);
  }
  return out;
}

/**
 * An NSP signal where no phenomenon is named yet (owner 2026-12-21: "add the EDDN watch for NSP signals (not discovered
 * ones)"): once per system. In the Galactic Centre and Ryker's Hope it may be a K10-Type Anomaly, a green gas giant's sign.
 */
export function eddnNspFinds(e: EddnNspFacts, prefs: EddnWatchPrefsDTO, ctx: EddnMatchContext): EddnFind[] {
  if (!prefs.on || !prefs.presets.nsp || ctx.nspKnown?.(e.systemId64)) return [];
  const d = dist(e.pos, ctx.here);
  if (!inRange(prefs, d)) return [];
  const region = e.pos && ctx.regionAt ? ctx.regionAt(e.pos) : null;
  const k10 = region != null && K10_REGIONS.includes(region) ? ` (${region}: could be a K10, a green gas giant's sign)` : "";
  return [
    {
      ruleKey: "preset:nsp",
      label: presetLabel("nsp"),
      why: `NSP signal${e.ring ? " in a planet's ring" : ""}, not named yet${k10}`,
      subject: `${e.systemId64}:nsp`,
      systemId64: e.systemId64,
      system: e.system,
      body: null,
      distanceLy: d,
      at: e.at,
      software: e.software ?? null,
    },
  ];
}

/* --------------------------------------------------------------------------------------------- the hourly cap */

/** Finds that got past the cap, and the counts of those held back in an hour that has closed. */
export interface EddnGateResult {
  pass: EddnFind[];
  /** Per rule: how many were held back in the hour that just closed. */
  heldBack: { ruleKey: string; label: string; count: number; hour: string }[];
}

/**
 * At most `perHour` finds an hour per rule (clock hours, UTC). Finds beyond it are counted, and the count comes out
 * once the hour has closed (on the next find or `close()` after it), so he hears "+37 more Earth-like worlds" rather
 * than 47 lines. The same thing found again (rule + subject) is the notices' own business (their ids are remembered).
 */
export class EddnFindGate {
  private hour = "";
  private passed = new Map<string, number>();
  private held = new Map<string, { label: string; count: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  admit(finds: readonly EddnFind[], perHour: number): EddnGateResult {
    const heldBack = this.roll();
    const pass: EddnFind[] = [];
    for (const f of finds) {
      const n = this.passed.get(f.ruleKey) ?? 0;
      if (n < perHour) {
        this.passed.set(f.ruleKey, n + 1);
        pass.push(f);
      } else {
        const h = this.held.get(f.ruleKey) ?? { label: f.label, count: 0 };
        h.count++;
        this.held.set(f.ruleKey, h);
      }
    }
    return { pass, heldBack };
  }

  /** The held-back counts of an hour that has closed (call now and then, so a quiet hour still reports). */
  close(): EddnGateResult["heldBack"] {
    return this.roll();
  }

  private roll(): EddnGateResult["heldBack"] {
    const hour = new Date(this.now()).toISOString().slice(0, 13);
    if (hour === this.hour) return [];
    const out = [...this.held].map(([ruleKey, h]) => ({ ruleKey, label: h.label, count: h.count, hour: this.hour }));
    this.hour = hour;
    this.passed = new Map();
    this.held = new Map();
    return out;
  }
}
