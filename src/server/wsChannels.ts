/**
 * Slim snapshots per client kind (owner, 2026-09-13, "snapshot deltas" — the root fix for the
 * launcher's heaviness).
 *
 * One snapshot used to go to every socket: the app needs all of it, the HUD reads sixteen fields
 * and one body's candidate rows, the launcher reads five. Each socket now says what it is
 * (`{ type: "hello", channel }`) and gets a payload cut to that. The app keeps the full state, less
 * each candidate's detail, which it fetches when it opens it (`slimMatchForApp`).
 */
import { EMPTY_EXO_FILTER, bodyFootfallOf, exoFilterView, hiddenLeader, type ExoFilter } from "../shared/exoFilter.js";
import { exoBodyLine } from "../shared/exoBodyLine.js";
import { createHash } from "node:crypto";
import { lazyDetailOf } from "./lazyMatchDetail.js";
import type { AppSnapshot, BodyComputed, LazyFieldVersions } from "../shared/types.js";
import { byChance } from "../shared/candidateOrder.js";
import type { FootfallCertainty } from "../shared/footfallValue.js";

/**
 * `colonize`: a Colonize window (1.3.0) — its own events, and only the few app fields its header shows.
 * `shell`: the Colonize window's shared header and Compare's screens in its tabs (discuss item 22, 1.3.1): the app's
 * state without the big fields only Compare's own screen uses (SHELL_OMIT).
 */
export type WsChannel = "app" | "hud" | "launcher" | "colonize" | "shell";

export function parseWsChannel(v: unknown): WsChannel | null {
  return v === "app" || v === "hud" || v === "launcher" || v === "colonize" || v === "shell" ? v : null;
}

/**
 * What the shell leaves out (measured on the owner's profile 2026-10-25: 1,027 KB of state, these 1,016 KB of it):
 * the on-foot scans (501 KB; the Encyclopedia and My exobiology fetch them when opened, /api/foot-scanned), the
 * journal's system list (319 KB; Compare's header search), the bodies (115 KB, and pushed again on every scan; the
 * exobiology alerts, shown in Compare), the unsold organics' lines (46 KB; Compare's data-value breakdown) and the
 * system map (35 KB; not offered in Colonize).
 */
export const SHELL_OMIT = [
  "footScannedEntries",
  "journalSystems",
  "bodies",
  "organicPendingLines",
  "systemMap",
] as const satisfies readonly (keyof AppSnapshot)[];

/**
 * Left out of Compare's state too (UI ideas 2026-11-16 §4.7): 820 of the 1,027 KB every new socket's first frame
 * carried, to draw a header that reads neither. The on-foot scans are fetched when the Encyclopedia or My exobiology
 * opens (/api/foot-scanned), the system list when the header's search does (/api/journal-systems); `lazyVersions`
 * stamps each, so a screen showing one fetches it again when it changes.
 */
export const APP_LAZY = ["footScannedEntries", "journalSystems"] as const satisfies readonly (keyof AppSnapshot)[];

/** A stamp per list object: the two are memoised objects while their inputs stand, so each is hashed once. */
const lazyStamps = new WeakMap<object, string>();
function lazyStamp(v: unknown): string {
  if (!v || typeof v !== "object") return "none";
  let s = lazyStamps.get(v);
  if (!s) {
    const j = JSON.stringify(v);
    s = `${j.length}:${createHash("sha1").update(j).digest("base64").slice(0, 10)}`;
    lazyStamps.set(v, s);
  }
  return s;
}

export function lazyVersionsOf(snap: AppSnapshot): LazyFieldVersions {
  return { footScannedEntries: lazyStamp(snap.footScannedEntries), journalSystems: lazyStamp(snap.journalSystems) };
}

/** What a Colonize window reads off the app's state: the connection, the boot, where the ship is. */
const COLONIZE_KEYS = [
  "port",
  "mode",
  "journalBoot",
  "journalDir",
  "commanderName",
  "currentSystem",
  "currentSystemAddress",
  "currentRegion",
  "lastJournalEventIso",
  "ownerTools",
] as const satisfies readonly (keyof AppSnapshot)[];

/** Everything the HUD (`src/client/hud/`) reads off the snapshot (`d.<key>`), plus the bodies it looks up. */
const HUD_KEYS = [
  "port",
  "journalBoot",
  // The candidates section's region line is where the ship is, not the system on show (2026-10-12).
  "shipRegion",
  "exoOverlayFocusBodyKey",
  "exoOverlayFocusBody",
  // Not exoOrganicOverlay / exoMinimap: the radar has its own frame (statusTick.ts), sent once more to a new HUD
  // socket (wsHub.ts) and merged by the page (hud/main.tsx); /api/state?channel=hud adds them back for the poll.
  "statusDestination",
  // …and whether that target is his last choice (a tab or F1 / F2 after it takes over).
  "targetLeads",
  // The Scan route's distance reader: when to read (shipInSystem.ts hudReadDistance).
  "hudReadDistance",
  "jumpTarget",
  // The Discovery scan section's jump view, StartJump to FSDJump (owner 2026-12-10).
  "hyperspaceJump",
  // A route the game did not save to NavRoute.json: the Next jump section's line with the jumps left (2026-11-01).
  "navRouteUnsaved",
  "remainingJumpsInRoute",
  // The Next jump section's optional "Next boxel" line asks again when this changes (plan 2.7).
  "currentSystemAddress",
  // Its Hunt line asks again when the galaxy map's hunt starts or stops (owner 2026-12-04).
  "huntRev",
  // What a boxel run or key put on the clipboard: the Next jump section's "Copied" line (2026-10-06).
  "boxelCopied",
  // The neutron route being flown and the FSD's health: the Next jump section's lines (plan 8.5).
  "neutronLive",
  "fsdHealth",
  // What the hold makes, for "⚗ 3 Basic (you can make 1)" on that line (review 1.2.16).
  "jumponium",
  "dScanBodies",
  "liveShipFuelRange",
  "organicDataValueCredits",
  "organicPendingSampleCount",
  "explorationScanDataValueCredits",
  "includeExplorationScanDataInDataValue",
  "hudPrefs",
  "trackedAchievement",
  // The Notable and Notices overlays (2026-09-30); notices are cut down below.
  "notableBodies",
  "notices",
  "colonizeHud",
  // The Ship section (discuss item 32): the ship's damage part by part.
  "shipDamage",
  // The Carrier section (owner, 2026-11-02): his carrier's jump countdown and cooldown.
  "carrierJump",
] as const satisfies readonly (keyof AppSnapshot)[];

/** What the launcher's `applyLauncherSnapshotData` reads; its live strip polls `/api/status` on its own. */
const LAUNCHER_KEYS = [
  "port",
  // The feeder's Spansh import in the Exomastery menu follows this (1.2.20); without it every push hid it again.
  "feederEnabled",
  "journalBoot",
  "journalDir",
  "journalDirConfiguredOk",
  "journalFileCount",
  "lastJournalEventIso",
  // The HUD profiles follow the ship or vehicle the commander is in.
  "hudVessels",
] as const satisfies readonly (keyof AppSnapshot)[];

/** A body as the HUD's candidate list needs it: the journal state, the label, the rows' essentials. */
function hudFootfall(b: BodyComputed): { footfall?: FootfallCertainty } {
  const c = bodyFootfallOf(b);
  return c === "unknown" ? {} : { footfall: c };
}

/** The rows as the app lists them: by chance; those without one by the co-occurrence solver's genus order, then as delivered. */
function hudRowOrder(b: BodyComputed, rows: BodyComputed["matches"]): BodyComputed["matches"] {
  const solver = new Map((b.genusLikelihoods ?? []).map((l, i) => [l.genus, i]));
  const rank = (m: Match) => solver.get(m.entry.genusDataDir) ?? solver.size;
  return [...rows].sort((x, y) => byChance(x, y) || rank(x) - rank(y));
}

export function slimBodyForHud(
  b: BodyComputed,
  filter: ExoFilter = EMPTY_EXO_FILTER,
): Partial<BodyComputed> & { footfall?: FootfallCertainty; listPrices?: true; filtered?: HudFilteredOut } {
  const st = b.state;
  const view = exoFilterView(b, filter);
  const leader = hiddenLeader(view);
  return {
    // The five state fields the candidate list reads (HUD review 2026-12-10): not the planet's whole journal scan.
    state: {
      key: st.key,
      bodyName: st.bodyName,
      biologicalSignals: st.biologicalSignals,
      ...(st.dssComplete ? { dssComplete: true } : {}),
      ...(st.organicGenusLocks?.length ? { organicGenusLocks: st.organicGenusLocks } : {}),
    } as BodyComputed["state"],
    tabLabel: b.tabLabel,
    /*
      The body's first-footfall answer, so the HUD prices a row as the app does: ×5 once nobody has
      landed, ×1 once somebody has, the list price marked "×1 ?" while unknown. Before this the HUD
      always printed the list price beside the app's ×5 figure (Fable review 1.2, seen live 2026-10-01).
      Left out while unknown, the common case; the HUD reads a missing one as unknown.
    */
    ...hudFootfall(b),
    // His ×5 tick in the filter window is out: list prices.
    ...(filter.footfallPrices ? {} : { listPrices: true as const }),
    // The "Unknown plant" rows (shared/unknownPlants.ts), as the app lists them.
    ...(b.unknownPlants?.length ? { unknownPlants: b.unknownPlants } : {}),
    // What his filter leaves out of the rows below, for the line that says so.
    ...(view.hidden.length || !view.match
      ? {
          filtered: {
            count: view.hidden.length,
            ...(leader ? { leader } : {}),
            ...(view.match ? {} : { noMatch: true as const }),
            ...(view.bodyReason ? { reason: view.bodyReason } : {}),
          },
        }
      : {}),
    matches: hudRowOrder(b, view.shown).map((m) => ({
      entry: {
        id: m.entry.id,
        displayName: m.entry.displayName,
        genus: m.entry.genus,
        // Rarity and new-codex marks for the candidate rows (guild tester, 2026-09-30): the tier only.
        ...(m.entry.rarity ? { rarity: { tier: m.entry.rarity.tier } } : {}),
      },
      ...(m.regionRarity?.found && m.regionRarity.tier
        ? { regionRarity: { region: m.regionRarity.region, found: true, tier: m.regionRarity.tier } }
        : {}),
      ...(m.codexNew ? { codexNew: true } : {}),
      ...(m.codexFirst ? { codexFirst: true } : {}),
      // The owner's build only: this plant still needs a photograph.
      ...(m.photoWanted ? { photoWanted: m.photoWanted } : {}),
      // Whole percents, as the app prints them.
      ...(typeof m.presenceProbabilityPercent === "number" && Number.isFinite(m.presenceProbabilityPercent)
        ? { presenceProbabilityPercent: Math.round(m.presenceProbabilityPercent) }
        : {}),
      priceCredits: m.priceCredits,
      unlikely: m.unlikely,
      organicAnalysisComplete: m.organicAnalysisComplete,
      ...(m.organicSold ? { organicSold: true } : {}),
      // A species he sampled here is a candidate, banner and all, as in the app (sampledDespiteUnlikely.test.ts).
      ...(m.sampledHere ? { sampledHere: true } : {}),
    })) as unknown as BodyComputed["matches"],
  };
}

/** What the filter hides on a body, as the HUD's candidate list says it. */
export interface HudFilteredOut {
  /** Likely candidates left out. */
  count: number;
  /** The likeliest of them, "Bacterium Aurasus 95 %". */
  leader?: string;
  /** Nothing here matches the filter. */
  noMatch?: true;
  /** The body rule that leaves the whole body out. */
  reason?: string;
}

type Match = BodyComputed["matches"][number];

/** Same test as the client's `exomasteryDetailHasContent`: is there anything for the modal to draw? */
function detailHasContent(d: Match["exomasteryDetail"]): boolean {
  if (!d) return false;
  if ((d.stats?.length ?? 0) > 0) return true;
  if ((d.atmosphereClimateStats?.length ?? 0) > 0) return true;
  return (d.compositionGroups ?? []).some((g) => g.rows.length > 0);
}

/*
  The habitat detail of each candidate (distributions with their bins, per body and species) and its
  "other matching details" cards are ~95 % of a rich system's `bodies` — 3.1 of 3.3 MB for 56
  candidates — and are only read when the commander opens a card's habitat modal or its drawer (UI
  review P1b, 2026-09-29). The app channel leaves them out and marks the match with `lazyDetail`; the
  card fetches them from `/api/match-detail` when it needs them. `v` is a hash of what was left out,
  so the match still changes on the wire when only its detail does and the card fetches it again.
*/
function slimMatchForApp(m: Match, bodyKey: string): Match {
  const lazy = lazyDetailOf(m);
  if (lazy) {
    // Its detail is built when read (lazyMatchDetail.ts): copy the row around it, and stamp it by its token,
    // built or not, so the stamp does not move when /api/match-detail builds it.
    const rest: Record<string, unknown> = {};
    for (const k of Object.keys(m)) {
      if (k === "exomasteryDetail" || k === "exomasteryVarietyHints" || k === "otherMatchDetailCards")
        continue;
      rest[k] = (m as unknown as Record<string, unknown>)[k];
    }
    const otherCards = m.otherMatchDetailCards?.length ?? 0;
    return {
      ...(rest as unknown as Match),
      lazyDetail: {
        body: bodyKey,
        habitat: lazy.habitat,
        otherCards,
        v: detailHash(lazy.token, m.exomasteryVarietyHints, m.otherMatchDetailCards),
      },
    };
  }
  if (
    m.exomasteryDetail === undefined &&
    m.exomasteryVarietyHints === undefined &&
    m.otherMatchDetailCards === undefined
  ) {
    return m;
  }
  const { exomasteryDetail, exomasteryVarietyHints: _hints, otherMatchDetailCards, ...rest } = m;
  const habitat = detailHasContent(exomasteryDetail);
  const otherCards = otherMatchDetailCards?.length ?? 0;
  if (!habitat && otherCards === 0) return rest;
  return {
    ...rest,
    lazyDetail: {
      body: bodyKey,
      habitat,
      otherCards,
      v: detailHash(exomasteryDetail, _hints, otherMatchDetailCards),
    },
  };
}

/*
  The version stamp of what was left out, once per set of detail objects. Serialising and hashing
  the detail of every candidate on every push was the biggest part of a refresh (profiled
  2026-10-01, ~19 ms a push on his journals); the body cache hands back the same objects while a
  body is unchanged, so the stamp is kept against them and made again only when one is new.
*/
const NONE = {};
const hashMemo = new WeakMap<object, WeakMap<object, WeakMap<object, string>>>();
function detailHash(detail: unknown, hints: unknown, cards: unknown): string {
  const k = (x: unknown): object => (x !== null && typeof x === "object" ? x : NONE);
  let byHints = hashMemo.get(k(detail));
  if (!byHints) hashMemo.set(k(detail), (byHints = new WeakMap()));
  let byCards = byHints.get(k(hints));
  if (!byCards) byHints.set(k(hints), (byCards = new WeakMap()));
  let v = byCards.get(k(cards));
  if (v === undefined) {
    v = createHash("sha1")
      .update(JSON.stringify([detail, hints, cards]))
      .digest("base64")
      .slice(0, 10);
    // Only object keys are safe to remember: a missing part shares NONE with every other body.
    if (k(detail) !== NONE || k(hints) !== NONE || k(cards) !== NONE) byCards.set(k(cards), v);
  }
  return v;
}

export function slimBodyForApp(b: BodyComputed): BodyComputed {
  return { ...b, matches: b.matches.map((m) => slimMatchForApp(m, b.state.key)) };
}

/** The detail the app channel left out, looked up in a full snapshot; null when the match is gone. */
export function findMatchDetail(
  snap: AppSnapshot,
  bodyKey: string,
  speciesId: string,
): Pick<Match, "exomasteryDetail" | "exomasteryVarietyHints" | "otherMatchDetailCards"> | null {
  const bodies = [...(snap.bodies ?? []), ...(snap.exoOverlayFocusBody ? [snap.exoOverlayFocusBody] : [])];
  for (const b of bodies) {
    if (b.state.key !== bodyKey) continue;
    const m = b.matches.find((x) => x.entry.id === speciesId);
    if (m) {
      return {
        exomasteryDetail: m.exomasteryDetail ?? null,
        exomasteryVarietyHints: m.exomasteryVarietyHints ?? null,
        otherMatchDetailCards: m.otherMatchDetailCards ?? null,
      };
    }
  }
  return null;
}

/** The app channel's fields with `bodies` still as computed: the socket push slims only the bodies it sends. */
export function appFieldsBodiesUnslimmed(snap: AppSnapshot): Partial<AppSnapshot> {
  const out: Partial<AppSnapshot> = {
    ...snap,
    exoOverlayFocusBody: snap.exoOverlayFocusBody ? slimBodyForApp(snap.exoOverlayFocusBody) : snap.exoOverlayFocusBody,
    lazyVersions: lazyVersionsOf(snap),
  };
  for (const k of APP_LAZY) delete out[k];
  return out;
}

export function slimSnapshotForChannel(snap: AppSnapshot, channel: WsChannel): Partial<AppSnapshot> {
  if (channel === "shell") {
    const out: Record<string, unknown> = { ...snap, lazyVersions: lazyVersionsOf(snap) };
    for (const k of SHELL_OMIT) delete out[k];
    if (snap.exoOverlayFocusBody) out.exoOverlayFocusBody = slimBodyForApp(snap.exoOverlayFocusBody);
    return out as Partial<AppSnapshot>;
  }
  if (channel === "app") {
    return { ...appFieldsBodiesUnslimmed(snap), bodies: snap.bodies ? snap.bodies.map(slimBodyForApp) : snap.bodies };
  }
  const out: Record<string, unknown> = {};
  const keys: readonly (keyof AppSnapshot)[] =
    channel === "hud" ? HUD_KEYS : channel === "colonize" ? COLONIZE_KEYS : LAUNCHER_KEYS;
  for (const k of keys) out[k] = snap[k];
  if (channel === "hud") {
    /*
      The bodies the HUD looks up (hud/sections/candidates.tsx resolveListBody): the targeted one and the focus, not
      every bio body of the system with its scan (HUD review 2026-12-10).
    */
    const dest = snap.statusDestination;
    const destKey = dest && dest.bodyId > 0 && dest.name ? `${dest.systemAddress}:${dest.bodyId}` : null;
    const focusKey = snap.exoOverlayFocusBodyKey ?? null;
    const filter = snap.exoFilter ?? EMPTY_EXO_FILTER;
    // The body the HUD's list is about: the target while it leads, else the focus.
    const onShow = destKey && snap.targetLeads !== false ? destKey : focusKey;
    out.exoBodyLine = exoBodyLine(snap.bodies ?? [], filter, snap.uiBodyOrder ?? [], onShow);
    out.bodies = (snap.bodies ?? []).filter((b) => b.state.key === destKey || b.state.key === focusKey).map((b) => slimBodyForHud(b, filter));
    if (snap.exoOverlayFocusBody) out.exoOverlayFocusBody = slimBodyForHud(snap.exoOverlayFocusBody, filter);
    // The HUD shows the newest few and a count; the whole unread list and the chime settings stay with the app.
    if (snap.notices) {
      const unread = snap.notices.items.filter((n) => !n.read);
      // recordMarks: the Notable section's record medals (review 2026-12-10: lost when the slice was cut).
      out.notices = { items: unread.slice(0, 5), unread: unread.length, recordMarks: snap.notices.recordMarks } as unknown as AppSnapshot["notices"];
    }
    // What the jump section reads of the hold (injections, AFMU refills): not the Guardian sites, 24 of the frame's 40 kB.
    const jp = snap.jumponium;
    if (jp) out.jumponium = { known: jp.known, tiers: jp.tiers, afmu: jp.afmu, afmTiers: jp.afmTiers } as AppSnapshot["jumponium"];
  }
  return out as Partial<AppSnapshot>;
}
