/**
 * "Notify me when I find X" (guild tester report, 2026-09-30; owner's answers the same day).
 *
 * Notices are the app's own messages about what the commander found: a notable body, a personal
 * record, a notable stellar phenomenon. They land in the mail icon's list and stay there until marked
 * read, and every one names the system and the body, because he may be several jumps on by the time
 * he looks. Never an OS notification; the one sound is an opt-in chime for records.
 */
import { isTerraformableState } from "./terraformState.js";
import { BODY_FEATURES, defaultFeaturePrefs, type BodyFeatureKey } from "./bodyFeatures.js";
import { sanitizeCustomRules, type CustomBodyRule } from "./customBodyRules.js";
import { POI_GROUP_OPTIONS, type PoiGroup } from "./gecCategories.js";
import { CARRIER_SERVICE_OPTIONS } from "./carrierServices.js";
import type { InjectionTier } from "./jumponium.js";
import { DEFAULT_EDDN_WATCH_PREFS, mergeEddnWatchPrefs, type EddnWatchPrefsDTO } from "./eddnWatchRules.js";
import { starTypeLabel } from "./starTypeNames.js";
import { RARE_STAR_FAMILIES, type RareStarFamily } from "./rareStars.js";
import {
  CHIME_OCCASIONS,
  DEFAULT_CHIME_FOR,
  DEFAULT_CHIME_SOUND,
  DEFAULT_CHIME_VOLUME,
  isChimeChoice,
  isChimeSound,
  type ChimeChoice,
  type ChimeOccasion,
  type ChimeSound,
} from "./noticeSounds.js";

/**
 * `achievement`: a bronze, silver or gold reached since the app started (owner, 2026-10-05). `cg`: a Community Goal
 * on Frontier's list, announced once (server/communityGoals.ts; owner, 2026-10-16).
 */
export type NoticeKind = "notable" | "record" | "nsp" | "poi" | "carrier" | "codex" | "achievement" | "jumponium" | "cg" | "eddn";

/** Kinds shown only on the PC the app runs on, never on a paired phone (owner 2026-12-01: the EDDN watch's). */
export function noticeIsPcOnly(n: { kind: string }): boolean {
  return n.kind === "eddn";
}

export interface NoticeDTO {
  id: string;
  /** ISO time of the journal line that raised it. */
  at: string;
  kind: NoticeKind;
  title: string;
  text: string;
  system: string;
  systemAddress: number | null;
  /** Short body label (`A 2`), when the notice is about a body. */
  body: string | null;
  bodyKey: string | null;
  /** A notable stellar phenomenon that was a new codex entry. */
  codexNew?: boolean;
  /** Read: kept to be read again (owner, 2026-09-30), shown dimmed; unread ones count on the bell. */
  read?: boolean;
}

/** The body types the Notable card flags, plus Helium gas giants (owner, 2026-09-30). */
export type NotableKind = "earthlike" | "water" | "ammonia" | "terraformable" | "helium" | "green";

export const NOTABLE_KINDS: readonly { key: NotableKind; label: string }[] = [
  { key: "earthlike", label: "Earth-like worlds" },
  { key: "water", label: "Water worlds" },
  { key: "ammonia", label: "Ammonia worlds" },
  { key: "terraformable", label: "Other terraformable bodies" },
  { key: "helium", label: "Helium gas giants" },
  { key: "green", label: "Green gas giants" },
];

export interface NotifyPrefsDTO {
  notable: Record<NotableKind, boolean>;
  /**
   * Rare star classes (shared/rareStars.ts, 1 in 150 main stars or rarer; owner 2026-12-05: "add them to notable
   * bodies"): a new scan of one comes to the mail icon and shows on the Notable card. On by default, as the bodies are.
   */
  rareStars: Record<RareStarFamily, boolean>;
  /** Largest and smallest radius per star type and per planet class. */
  records: boolean;
  /** The chime, on this PC's app window only: on or off for every occasion. Off by default. */
  chime: boolean;
  /** Which chime (shared/noticeSounds.ts; plan 1.4.5 §4k): the loud one until he picks another. */
  chimeSound: ChimeSound;
  /** Its volume, 0 to 100 % (owner 2026-12-05: "add a volume slider"). */
  chimeVolume: number;
  /** What rings for each occasion: off, the chosen sound, or a sound of its own (shared/noticeSounds.ts). */
  chimeFor: Record<ChimeOccasion, ChimeChoice>;
  /** A notable stellar phenomenon in the system (FSS signal, then its type from the codex). */
  nsp: boolean;
  /** A candidate plant here that nobody has logged in the region yet ([CODEX FIRST]; owner, 2026-09-30). */
  codexFirst: boolean;
  /**
   * Keep a [CODEX FIRST] candidate in the list at 1 % or less, tinted red with a [?] (owner,
   * 2026-10-09). Off: it goes to the unlikely list like any low row would. On by default.
   */
  codexFirstLowChance: boolean;
  /**
   * A candidate here whose colour has been logged in 10 systems or fewer galaxy-wide (EDAstro's codex; 1.2.19). On by
   * default.
   */
  rareColours: boolean;
  /** Points of interest and carriers within a few jumps (owner, 2026-09-30). */
  nearby: NearbyPrefsDTO;
  /** Body features (shared/bodyFeatures.ts): Notable card and notices. All off until chosen. */
  features: Record<BodyFeatureKey, boolean>;
  /** His own notable-body rules (shared/customBodyRules.ts; owner, 2026-11-02): Notable card and notices like a feature. */
  customRules: CustomBodyRule[];
  /** A scanned body rich in a Laboratory material, FSD injection or AFM refill (shared/jumponium.ts, 1.2.16). */
  jumponium: JumponiumNotifyPrefsDTO;
  /**
   * A new Community Goal, from Frontier's public list asked hourly (server/communityGoals.ts). On by default: the
   * request carries nothing about the commander (owner, 2026-10-16).
   */
  communityGoals: boolean;
  /**
   * EDDN watch (docs/plan-01122026-eddn-watch.md; owner, 2026-12-01: "integrate the EDDN listener as a toggle-able
   * option in settings for 1.4.3"): other commanders' public uploads, read from the EDDN relay. Off by default: on, it
   * opens an outbound connection (nothing is sent). Absent in settings saved before it: off.
   */
  eddnWatch?: EddnWatchPrefsDTO;
}

export type { EddnWatchPrefsDTO };

/** The EDDN watch as it stands (server/eddn/eddnWatch.ts), for the Options panel's status line. */
export interface EddnWatchStatusDTO {
  on: boolean;
  state: "off" | "connecting" | "connected" | "reconnecting";
  /** When it was switched on (ISO); null while off. */
  since: string | null;
  /** Frames from the relay since switched on, and in the last minute. */
  frames: number;
  perMinute: number;
  /** Events kept, by kind (the rest of the relay is dropped on the schema check). */
  kept: { scan: number; signals: number; organic: number; codex: number; nsp: number };
  /** Bodies held in the merge window. */
  bodies: number;
  lastFrameAt: string | null;
  lastError: string | null;
}

/**
 * Off until chosen (owner, 2026-10-13: "should be disabled by default … custom for basic/standard/premium"). The
 * elements watched are those of the ticked injections' recipes; with `onlyShort`, only those the commander holds
 * fewer than `target` of (all of them while the stock is unknown). "Rich" is the top tenth of landable bodies for
 * that element.
 */
export interface JumponiumNotifyPrefsDTO {
  on: boolean;
  /** FSD injection tiers gathered for. */
  tiers: Record<InjectionTier, boolean>;
  /** AFM refill tiers gathered for (owner, 2026-10-14: the Laboratory); off for a setting saved before them. */
  afm: Record<InjectionTier, boolean>;
  onlyShort: boolean;
  target: number;
}

export const JUMPONIUM_TARGET_MAX = 300;

export type CarrierNoticeMode = "off" | "every" | "services";

export interface NearbyPrefsDTO {
  /** The radius, in the ship's average jumps: 1 to 10. */
  jumps: number;
  /** EDAstro POI groups to announce. All off until chosen ("opt-in for everything"). */
  poiGroups: Record<PoiGroup, boolean>;
  /** Carriers, only beyond {@link CARRIER_NOTICE_MIN_FROM_SOL_LY} of Sol: none, every one, or those with a service below. */
  carriers: CarrierNoticeMode;
  /** EDAstro service keys; a carrier offering any one of them counts. */
  carrierServices: string[];
  /** Notable stellar phenomena from EDAstro's codex file (an 855 MB opt-in download). Off until chosen. */
  nsp: boolean;
}

/** Carriers are news only out in the black (owner: "over 2000 ly from the bubble"). */
export const CARRIER_NOTICE_MIN_FROM_SOL_LY = 2000;
export const NEARBY_JUMPS_MIN = 1;
export const NEARBY_JUMPS_MAX = 10;

const ALL_POI_OFF = Object.fromEntries(POI_GROUP_OPTIONS.map((g) => [g.key, false])) as Record<PoiGroup, boolean>;

export const DEFAULT_NOTIFY_PREFS: NotifyPrefsDTO = {
  notable: { earthlike: true, water: true, ammonia: true, terraformable: true, helium: true, green: true },
  rareStars: Object.fromEntries(RARE_STAR_FAMILIES.map((f) => [f.key, true])) as Record<RareStarFamily, boolean>,
  records: true,
  chime: false,
  chimeSound: DEFAULT_CHIME_SOUND,
  chimeVolume: DEFAULT_CHIME_VOLUME,
  chimeFor: { ...DEFAULT_CHIME_FOR },
  nsp: true,
  codexFirst: true,
  codexFirstLowChance: true,
  rareColours: true,
  nearby: {
    jumps: 5,
    poiGroups: { ...ALL_POI_OFF },
    carriers: "off",
    carrierServices: ["vistagenomics", "exploration", "refuel"],
    nsp: false,
  },
  features: defaultFeaturePrefs(),
  customRules: [],
  jumponium: {
    on: false,
    tiers: { basic: true, standard: true, premium: true },
    afm: { basic: true, standard: true, premium: true },
    onlyShort: true,
    target: 30,
  },
  communityGoals: true,
  eddnWatch: DEFAULT_EDDN_WATCH_PREFS,
};

/** Only known keys and booleans get through; anything else keeps its current value. */
export function mergeNotifyPrefs(prev: NotifyPrefsDTO, raw: unknown): NotifyPrefsDTO {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const bool = (v: unknown, cur: boolean) => (typeof v === "boolean" ? v : cur);
  const n = r.notable && typeof r.notable === "object" ? (r.notable as Record<string, unknown>) : {};
  const notable = { ...prev.notable };
  for (const { key } of NOTABLE_KINDS) notable[key] = bool(n[key], prev.notable[key]);
  const cf = r.chimeFor && typeof r.chimeFor === "object" ? (r.chimeFor as Record<string, unknown>) : {};
  const chimeFor = { ...DEFAULT_CHIME_FOR, ...(prev.chimeFor ?? {}) };
  for (const { key } of CHIME_OCCASIONS) if (isChimeChoice(cf[key])) chimeFor[key] = cf[key] as ChimeChoice;
  const rs = r.rareStars && typeof r.rareStars === "object" ? (r.rareStars as Record<string, unknown>) : {};
  const rareStars = { ...DEFAULT_NOTIFY_PREFS.rareStars, ...(prev.rareStars ?? {}) };
  for (const { key } of RARE_STAR_FAMILIES) rareStars[key] = bool(rs[key], rareStars[key]);
  const nr = r.nearby && typeof r.nearby === "object" ? (r.nearby as Record<string, unknown>) : {};
  const pn = prev.nearby ?? DEFAULT_NOTIFY_PREFS.nearby;
  const pg = nr.poiGroups && typeof nr.poiGroups === "object" ? (nr.poiGroups as Record<string, unknown>) : {};
  const poiGroups = { ...ALL_POI_OFF, ...pn.poiGroups };
  for (const g of POI_GROUP_OPTIONS) poiGroups[g.key] = bool(pg[g.key], poiGroups[g.key]);
  const jumpsRaw = typeof nr.jumps === "number" && Number.isFinite(nr.jumps) ? Math.round(nr.jumps) : pn.jumps;
  const known = new Set(CARRIER_SERVICE_OPTIONS.map((o) => o.key));
  const fr = r.features && typeof r.features === "object" ? (r.features as Record<string, unknown>) : {};
  const features = { ...defaultFeaturePrefs(), ...prev.features };
  for (const f of BODY_FEATURES) features[f.key] = bool(fr[f.key], features[f.key]);
  return {
    notable,
    rareStars,
    records: bool(r.records, prev.records),
    chime: bool(r.chime, prev.chime),
    chimeSound: isChimeSound(r.chimeSound) ? r.chimeSound : (prev.chimeSound ?? DEFAULT_CHIME_SOUND),
    chimeVolume:
      typeof r.chimeVolume === "number" && Number.isFinite(r.chimeVolume)
        ? Math.min(100, Math.max(0, Math.round(r.chimeVolume)))
        : (prev.chimeVolume ?? DEFAULT_CHIME_VOLUME),
    chimeFor,
    nsp: bool(r.nsp, prev.nsp),
    codexFirst: bool(r.codexFirst, prev.codexFirst ?? true),
    codexFirstLowChance: bool(r.codexFirstLowChance, prev.codexFirstLowChance ?? true),
    rareColours: bool(r.rareColours, prev.rareColours ?? true),
    nearby: {
      jumps: Math.min(NEARBY_JUMPS_MAX, Math.max(NEARBY_JUMPS_MIN, jumpsRaw)),
      poiGroups,
      carriers: nr.carriers === "off" || nr.carriers === "every" || nr.carriers === "services" ? nr.carriers : pn.carriers,
      carrierServices: Array.isArray(nr.carrierServices)
        ? nr.carrierServices.filter((s): s is string => typeof s === "string" && known.has(s))
        : [...pn.carrierServices],
      nsp: bool(nr.nsp, pn.nsp ?? false),
    },
    features,
    customRules: Array.isArray(r.customRules) ? sanitizeCustomRules(r.customRules) : sanitizeCustomRules(prev.customRules),
    jumponium: mergeJumponiumPrefs(prev.jumponium ?? DEFAULT_NOTIFY_PREFS.jumponium, r.jumponium),
    communityGoals: bool(r.communityGoals, prev.communityGoals ?? true),
    eddnWatch: mergeEddnWatchPrefs(prev.eddnWatch, r.eddnWatch),
  };
}

function mergeJumponiumPrefs(prevRaw: JumponiumNotifyPrefsDTO, raw: unknown): JumponiumNotifyPrefsDTO {
  // A shape from before (1.2.16 test builds: `mode`) is not carried over: off by default means off.
  const d = DEFAULT_NOTIFY_PREFS.jumponium;
  const prev = typeof prevRaw?.on === "boolean" && prevRaw.tiers ? prevRaw : d;
  const r0 = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  // The old shape (`mode`) as a whole is dropped, its target too (review 1.2.16).
  const r = "mode" in r0 && !("on" in r0) && !("tiers" in r0) ? {} : r0;
  const bool = (v: unknown, cur: boolean) => (typeof v === "boolean" ? v : cur);
  const tr = r.tiers && typeof r.tiers === "object" ? (r.tiers as Record<string, unknown>) : {};
  const ar = r.afm && typeof r.afm === "object" ? (r.afm as Record<string, unknown>) : {};
  // A setting saved before the AFM refills: they start off, so nothing new is announced unasked.
  const prevAfm = prev.afm ?? (prev === d ? d.afm : { basic: false, standard: false, premium: false });
  const t = typeof r.target === "number" && Number.isFinite(r.target) ? Math.round(r.target) : prev.target;
  return {
    on: bool(r.on, prev.on),
    tiers: {
      basic: bool(tr.basic, prev.tiers.basic),
      standard: bool(tr.standard, prev.tiers.standard),
      premium: bool(tr.premium, prev.tiers.premium),
    },
    afm: {
      basic: bool(ar.basic, prevAfm.basic),
      standard: bool(ar.standard, prevAfm.standard),
      premium: bool(ar.premium, prevAfm.premium),
    },
    onlyShort: bool(r.onlyShort, prev.onlyShort),
    target: Math.min(JUMPONIUM_TARGET_MAX, Math.max(1, t)),
  };
}

/**
 * Which notable type a planet is, or null. Same rules as the Notable card, plus the Helium gas giant
 * — exactly that class: "Helium rich gas giant" is common and does not count.
 */
export function notableKindFor(planetClass: string | null | undefined, terraformState?: string | null): NotableKind | null {
  const pc = (planetClass ?? "").trim();
  const norm = pc.toLowerCase().replace(/\s+/g, " ");
  if (!pc) return null;
  if (norm === "earthlike body" || (norm.includes("earth") && norm.includes("like"))) return "earthlike";
  if (norm.includes("ammonia world")) return "ammonia";
  if (norm.includes("water") && norm.includes("world")) return "water";
  if (norm === "helium gas giant") return "helium";
  if (isTerraformableState(terraformState)) return "terraformable";
  return null;
}

/* ---- personal records ---------------------------------------------------------------------- */

export type RecordSubject = "star" | "planet";

/** One record a body broke, kept for good (a later, bigger one does not take the mark away). */
export interface RecordMarkDTO {
  bodyKey: string;
  systemAddress: number;
  bodyId: number;
  system: string;
  body: string;
  subject: RecordSubject;
  /** Journal StarType or PlanetClass. */
  type: string;
  which: "largest" | "smallest";
  /** Journal Radius, metres. */
  radius: number;
  /** The record it beat, metres. */
  previous: number;
  at: string;
}

const SOLAR_RADIUS_M = 695_700_000;

/** Stars in solar radii (km below a hundredth — neutron stars are twenty kilometres across), planets in km. */
export function formatRadius(metres: number, subject: RecordSubject): string {
  if (subject === "star" && metres >= SOLAR_RADIUS_M / 100) {
    return `${(metres / SOLAR_RADIUS_M).toLocaleString("en-US", { maximumFractionDigits: 3 })} R☉`;
  }
  return `${Math.round(metres / 1000).toLocaleString("en-US")} km`;
}

export { starTypeLabel };

export function recordTypeLabel(subject: RecordSubject, type: string): string {
  return subject === "star" ? starTypeLabel(type) : type;
}

/** "Largest Water world you have found — 7,234 km (was 6,900 km)". */
export function recordText(m: Pick<RecordMarkDTO, "subject" | "type" | "which" | "radius" | "previous">): string {
  return (
    `${m.which === "largest" ? "Largest" : "Smallest"} ${recordTypeLabel(m.subject, m.type)} you have found — ` +
    `${formatRadius(m.radius, m.subject)} (was ${formatRadius(m.previous, m.subject)})`
  );
}

/** GET /api/settings/notify: the settings, plus what the radius works out to right now. */
export interface NotifySettingsDTO {
  prefs: NotifyPrefsDTO;
  /** The ship's average jump, ly (recent jumps, else the loadout's range); null before either is known. */
  jumpLy: number | null;
  poiDataReady: boolean;
  carrierDataReady: boolean;
  /** The EDDN watch's connection and counters; absent where the build has none. */
  eddn?: EddnWatchStatusDTO;
}

/** One type's records: the commander's own and, when downloaded, EDAstro's (Statistics → Records). */
export interface RecordRowDTO {
  key: string;
  subject: RecordSubject;
  /** Journal StarType or PlanetClass. */
  type: string;
  label: string;
  /** How many of this type the commander has scanned. */
  count: number;
  largest: { radius: number; body: string };
  smallest: { radius: number; body: string };
  galactic: { largest: { radius: number; body: string }; smallest: { radius: number; body: string } } | null;
}

/** What the mail icon's list and the body marks need from the server. */
export interface NoticesSnapshotDTO {
  /** Notices, newest first: unread and read (read ones carry `read: true`). */
  items: NoticeDTO[];
  /** How many are unread (the HUD channel sends only the newest few unread items). */
  unread?: number;
  chime: boolean;
  /** Which chime rings (shared/noticeSounds.ts); absent from an older server: the loud one. */
  chimeSound?: ChimeSound;
  /** Its volume, 0-100; absent: 100. */
  chimeVolume?: number;
  /** What rings for each occasion; absent from an older server: records only. */
  chimeFor?: Partial<Record<ChimeOccasion, ChimeChoice>>;
  /** His own rules' chimes by rule id, those with a chime of their own or off. */
  chimeForRule?: Record<string, ChimeChoice>;
  /** Records broken by bodies of the system on screen. */
  recordMarks: RecordMarkDTO[];
}
