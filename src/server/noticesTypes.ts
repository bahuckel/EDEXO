/*
  The notices service's types (notices.ts): what it asks of the store, the finds handed to it, and the service itself.
  Moved out of notices.ts unchanged (1.4.4 split); notices.ts re-exports them.
*/
import type { ColourRarity } from "../shared/rareColour.js";
import type { ExplorationScanRecord } from "../shared/types.js";
import type { EddnFind } from "../shared/eddnWatchRules.js";
import type { GreenGiantVerdict } from "../shared/greenGasGiant.js";
import type { NoticeDTO, NoticesSnapshotDTO, RecordRowDTO, NotifyPrefsDTO } from "../shared/notices.js";

export type Line = Record<string, unknown>;

/** What the service needs to know about the store, at the moment a line arrives (before it is applied). */
export interface NoticesContext {
  /** Whether the store already has a scan of this body — a re-scan is not a find. */
  isKnownBody(bodyKey: string): boolean;
  /** Every scan the commander made, for seeding the records. */
  allScans(): Iterable<ExplorationScanRecord>;
  currentSystem(): { name: string; address: number | null };
  /** Loadout `MaxJumpRange` (an empty tank), the fallback until a few jumps have been flown. */
  loadoutJumpLy?(): number | null;
  /** The full jump range as flown over the journals (shared/jumpRange.ts), when known. */
  fullJumpLy?(): number | null;
  /** EDAstro POIs in the given groups within the radius, nearest first. */
  nearbyPois?(origin: Vec3, radiusLy: number, groups: readonly string[]): NearbyPoi[];
  /** EDAstro carriers within the radius, nearest first. */
  nearbyCarriers?(origin: Vec3, radiusLy: number): NearbyCarrier[];
  /** EDAstro's galactic record for a record key, when downloaded (galacticRecords.ts). */
  galacticRecord?(key: string): { largest: { radius: number; body: string }; smallest: { radius: number; body: string } } | null;
  /** Notable stellar phenomena (EDAstro's codex file) within the radius, by system, nearest first. */
  nearbyNsps?(origin: Vec3, radiusLy: number): NearbyNsp[];
  /** The green gas giant verdict for a body being scanned (server/greenGiants.ts). */
  greenGiant?(
    rec: Pick<
      ExplorationScanRecord,
      "systemAddress" | "bodyId" | "bodyName" | "planetClass" | "surfaceTemperature" | "massEM" | "radius"
    >,
  ): GreenGiantVerdict | null;
  /**
   * The owner's photo list (his exe only, server/ownerTools.ts; shared/ownerPhotoTargets.ts): a gas giant just scanned
   * that is worth a System map photo, or null. Absent in every other build.
   */
  photoTarget?(scan: { planetClass?: string | null; surfaceTemperature?: number | null; heliumPct?: number | null; ringed?: boolean; systemAddress?: number }): { title: string; why: string } | null;
  /** The owner's repeat shots waiting in a system he just arrived in (his exe only; shared/ownerPhotoTargets.ts). */
  photoRepeats?(system: string): { body: string; why: string }[];
  /** A body the store already has, by `system:body` key — a moon's parent, for the ring features. */
  scanOf?(bodyKey: string): ExplorationScanRecord | null;
  /** Raw materials aboard (shared/jumponium.ts), null until a login line gave them. */
  rawStock?(): Record<string, number> | null;
}

export interface CodexFirstFind {
  bodyKey: string;
  systemAddress: number;
  system: string;
  body: string;
  species: string;
  speciesId: string;
  /** The colours that would be firsts; empty when the colour is unknown. */
  colours: string[];
  region: string;
}

/** A candidate whose colour is logged in few systems galaxy-wide (1.2.19, rare colours). */
export interface RareColourFind extends ColourRarity {
  bodyKey: string;
  systemAddress: number;
  system: string;
  body: string;
  species: string;
  speciesId: string;
}

export interface NearbyNsp {
  system: string;
  systemAddress: number | null;
  distanceLy: number;
  names: string[];
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export interface NearbyPoi {
  key: string;
  name: string;
  system: string;
  typeLabel: string;
  distanceLy: number;
}
export interface NearbyCarrier {
  callsign: string;
  name: string;
  system: string;
  systemAddress: number | null;
  distanceLy: number;
  lastSeenDays: number | null;
  services: readonly string[];
}

export interface NoticesService {
  prefs(): NotifyPrefsDTO;
  setPrefs(raw: unknown): NotifyPrefsDTO;
  /** Notices, newest first, read ones included. */
  list(): NoticeDTO[];
  /**
   * Marks the given ids read, or all of them; they stay, to be read again. Returns how many changed. `fromPhone`: the
   * PC-only kinds (the phone never shows them) are left as they are.
   */
  markRead(ids: readonly string[] | "all", fromPhone?: boolean): number;
  /** Marks the given ids unread again. Returns how many changed. */
  markUnread(ids: readonly string[]): number;
  /** Deletes the read ones. Returns how many went. */
  clearRead(): number;
  /**
   * Options → Notify me → "Send a test notice" (review F-5.10): one notice through the real list, so
   * the commander sees (and, with the chime on, hears) what a find looks like. A newer test replaces
   * the last one; it is never remembered as seen.
   */
  sendTest(at: string): NoticeDTO;
  /**
   * An achievement step reached live (server/achievementNotices.ts): one notice per achievement and
   * step, ever. True when it was added.
   */
  announceAchievement(a: { id: string; step: number; title: string; text: string }, at: string): boolean;
  /** A gas giant to photograph for the nudge research (server/gggResearch.ts; the developer's PC only). */
  announceGggResearch(n: { bodyKey: string; system: string; systemAddress: number; body: string; title: string; text: string }, at: string): boolean;
  /**
   * A green gas giant edexo_hud.dll's detector saw in the game's own picture (server/gggD3d11.ts; the owner's exe only):
   * once per body (or per picture key when the body is unknown), ever. True when it was added.
   */
  announceGggD3d11(
    n: { id: string; system: string; systemAddress: number | null; body: string | null; bodyKey: string | null; title: string; text: string },
    at: string,
  ): boolean;
  /**
   * Another commander's find, heard over EDDN, that one of his watch rules wants (docs/plan-01122026-eddn-watch.md):
   * once per rule and thing found, ever. True when it was added.
   */
  announceEddn(f: EddnFind): boolean;
  /** True when announceEddn already added this rule + subject (the watch drops it before its hourly cap). */
  knowsEddn(f: EddnFind): boolean;
  /** Take finds that turned out false out of the bell (read or not), with their rules' held-back counts. True when any went. */
  withdrawEddn(finds: readonly EddnFind[]): boolean;
  /** The finds of one rule held back past its hourly cap, told once the hour has closed. */
  announceEddnHeldBack(h: { ruleKey: string; label: string; count: number; hour: string }, perHour: number): boolean;
  /** A Community Goal on Frontier's list (server/communityGoals.ts): once per goal, ever. True when it was added. */
  announceCommunityGoal(g: { id: string; title: string; system: string; text: string }, at: string): boolean;
  /**
   * Candidates nobody has logged in their region ([CODEX FIRST]), from the snapshot of the system the
   * commander is in. Each species, colour and body is announced once.
   *
   * The bell follows the candidate list (owner, 2026-10-04: Crystalline Shards left the candidates
   * after a full system scan "but remain in the notices"): a [CODEX FIRST] notice for a body in
   * `evaluated` whose candidate is no longer among `finds` is withdrawn, read or not, and may be
   * announced again if the candidate comes back. True when the list changed.
   */
  announceCodexFirst(finds: readonly CodexFirstFind[], at: string, evaluated?: ReadonlySet<string>): boolean;
  /**
   * Candidates whose colour is logged in few systems galaxy-wide (1.2.19), from the snapshot of the system the
   * commander is in: once per body, species and colour, withdrawn like a codex first when the candidate leaves the
   * list. True when the list changed.
   */
  announceRareColours(finds: readonly RareColourFind[], at: string, evaluated?: ReadonlySet<string>): boolean;
  snapshot(systemAddress: number | null): NoticesSnapshotDTO;
  /** Call with each live journal line **before** the store applies it. True when a notice was added. */
  observe(line: Line, ctx: NoticesContext): boolean;
  /** The store was rebuilt: seed the records again on the next scan. */
  invalidate(): void;
  /** The ship's average jump in ly: recent jumps, else the loadout's range. */
  jumpLy(ctx: Pick<NoticesContext, "loadoutJumpLy" | "fullJumpLy">): number | null;
  /** Every type's records, the commander's and EDAstro's (Statistics → Records). */
  records(ctx: NoticesContext): RecordRowDTO[];
}
