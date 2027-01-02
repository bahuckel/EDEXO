import type { LanLink } from "../lanLinks.js";
import type { JournalHistoryPreset } from "../journalHistoryPreset.js";
import type { PollRatesDTO } from "../pollRates.js";
import type { RadarRadiusDTO } from "../radarRadius.js";
import type { ExoDataAlertDTO } from "./body.js";
import type { JumpTargetSource } from "./scan.js";
import type { HudVesselsDTO } from "../hudVessels.js";

/** GET /api/app/update — the running version and the newest release on GitHub. */
export interface UpdateInfoDTO {
  current: string;
  /** Newest published version, or null when GitHub has not answered yet. */
  latest: string | null;
  /** True only when `latest` is a higher version than `current`. */
  newer: boolean;
  /** That release's page for this form of the app (single exe or zip), on github.com. */
  pageUrl: string | null;
  publishedAt: string | null;
  form: "portable" | "zip" | "appimage";
  /** When GitHub was last asked (ISO), null before the first try. */
  checkedAt: string | null;
  /** Why the last try failed; the last good `latest` is kept. */
  error: string | null;
  /** Downloading the newer release for an install on restart (appUpdater.ts); absent on old servers. */
  download?: UpdateDownloadDTO;
}

/** The launcher's updater: the newer release downloaded and checked, waiting for a restart. */
export interface UpdateDownloadDTO {
  /** False where this copy cannot replace itself (a source run, the console builds): link only. */
  supported: boolean;
  state: "idle" | "downloading" | "ready" | "error";
  /** The version being downloaded or ready. */
  version: string | null;
  received: number;
  total: number | null;
  error: string | null;
}

/** GET /api/app/whats-new — release notes since the version last seen (server/whatsNew.ts). */
export interface WhatsNewDTO {
  /** True when this start has notes the commander has not closed yet. */
  pending: boolean;
  current: string;
  /** Notes are for the releases after this version; null for this version's only. */
  from: string | null;
  /** Newest first; empty when GitHub could not be asked (`error`) or lists none. */
  releases: { version: string; publishedAt: string | null; pageUrl: string; notes: string }[];
  error: string | null;
}

/**
 * Feeder state for the Options panel.
 *
 * The feeder is a maintainer tool: its 250 MB corpus of raw EDSM sample packs never ships, so on a
 * normal install `available` is false and the panel is not rendered at all. Where it is present, the
 * panel answers one question — is the data the app ranks with the data the corpus actually holds?
 */
export interface FeederStatusDTO {
  /** False when there is no corpus on this machine; the panel hides itself. */
  available: boolean;
  corpusDir: string | null;
  /**
   * The path the owner set in Options, or null when none is remembered.
   *
   * The two search locations are relative to `PROJECT_ROOT`, which in a packaged build is the
   * install directory — so a corpus that lives beside the *repository* was unreachable and the
   * feeder reported itself unavailable no matter what was on disk. This is the escape.
   */
  configuredCorpusDir: string | null;
  /** Everywhere the app looked, in order, so an unavailable feeder can say why rather than just hide. */
  searchedDirs: string[];
  /**
   * Counts that need the feeder's SQLite store, taken from the snapshot its CLI writes rather than
   * by opening the store here — that would pull a WASM SQLite build into the shipped server.
   * Null until the feeder has run once on this machine.
   */
  snapshot: {
    writtenAtIso: string;
    lastCommand: string;
    uniqueSystems: number;
    uniquePlanets: number;
    uniqueSightings: number;
    corpusSpecies: number;
    cumulativeCsvRows: number;
  } | null;
  /** Species with sample packs on disk — what a rebuild would read. Computed live. */
  hydratedSpecies: number;
  speciesRows: number;
  speciesRowsWithProfile: number;
  /** Total size of the installed profiles, so the shipped-data cost is visible. */
  profileBytes: number;
  /**
   * Profiles built from fewer bodies than the corpus already holds — the actionable list, truncated
   * for display. {@link behindCount} and {@link behindOccurrences} are the real totals, because a
   * truncated list that reports its own length understates the problem it exists to show.
   */
  behind: { species: string; profileSamples: number; corpusOccurrences: number }[];
  behindCount: number;
  /** Observed bodies the corpus holds that no installed profile has been built from. */
  behindOccurrences: number;
  /** Corpus species with no row in the app's species tree, listed rather than guessed at. */
  unmatchedCorpusLabels: string[];
}

/** Shown in the UI while the initial journal folder merge (or a full resync) runs. */
export interface JournalBootProgressDTO {
  /** 0–100, best-effort progress. */
  percent: number;
  phase: "starting" | "listing" | "merging" | "watching";
  filesDone: number;
  filesTotal: number;
  message: string;
}

/** A commander the journals name (per-commander profiles, 1.3.1). */
export interface CommanderRefDTO {
  fid: string;
  name: string;
}

/**
 * Whose data the app shows, and who the game is playing (per-commander profiles, 1.3.1). `list` is every commander
 * the journals name, the one who played last first; `game` is the commander of a session still running (null when
 * the game is closed or at the main menu); `canSwitch`: this server can be started again for another commander (the
 * desktop app), else switching needs a restart by hand.
 */
export interface CommandersDTO {
  active: CommanderRefDTO | null;
  game: CommanderRefDTO | null;
  list: (CommanderRefDTO & { files: number })[];
  canSwitch: boolean;
}

export interface AppStatusDTO {
  /** Per-commander profiles (1.3.1). */
  commanders?: CommandersDTO;
  mode: "server" | "client";
  bindHost: string;
  port: number;
  /** The links for other devices, the LAN's first, already carrying `?k=` when {@link lanKeyRequired}. */
  lanLinks: LanLink[];
  /** True when non-loopback clients must present the access key. Only ever true in server mode. */
  lanKeyRequired: boolean;
  /**
   * The launcher's "LAN access" switch (owner, 2026-10-01): `saved` is the choice, `active` what this
   * run listens on (a change applies at the next start). Null where the switch does not decide: the
   * dev server, the console builds, client mode, or an explicit --host / --lan.
   */
  lanAccess: { saved: boolean; active: boolean } | null;
  journalDir: string;
  journalDirConfiguredOk: boolean;
  journalPath: string | null;
  journalFileCount: number;
  journalHistoryPreset: JournalHistoryPreset;
  lastJournalEventIso: string | null;
  commanderName: string | null;
  journalBoot: JournalBootProgressDTO | null;
  /** The launcher hides the feeder's Spansh dump import unless this is on (1.2.20). */
  feederEnabled?: boolean;
  /** As AppSnapshot.hudVessels. */
  hudVessels?: HudVesselsDTO | null;
  /**
   * The launcher's live strip, cheap store reads only (no snapshot rebuild): where the commander
   * is and what is unsold. All optional so older status payloads still parse.
   */
  live?: {
    systemName: string | null;
    bodyName: string | null;
    /** FSS biological signal count on that body, when known. */
    bioSignals: number | null;
    organicDataValueCredits: number | null;
    organicPendingSampleCount: number;
    /** The next jump, mirrored for the strip. See AppSnapshot.jumpTarget for `source`. */
    jumpTarget: { starSystem: string; starClass: string; arrived: boolean; source: JumpTargetSource } | null;
  };
  /**
   * Species rows carrying a `conditions` key nothing in the app reads — see `conditionKeyAudit`.
   *
   * Empty for the shipped data, and a test keeps it that way. It is surfaced here because the only
   * other report was a `console.warn`, and a packaged Electron build has no console: the owner went
   * looking for it in the app folder and in `%APPDATA%` and found nothing, which is the correct
   * outcome of writing a warning to a stream nobody can read. A hand-edited genus file is the case
   * this exists for, and `/api/status` is somewhere a commander can actually look.
   */
  speciesDataWarnings: string[];
  /**
   * Windows had reserved the port the app wanted, so it listens on another one (server/listenPort.ts): the
   * launcher says so, since phone links and bookmarks need the new address. Absent or null when it did not move.
   */
  portNote?: string | null;
  /**
   * The two live-file poll intervals and their bounds, so the launcher's inputs can never offer a
   * value the server would clamp. Optional: an older launcher against a newer server, or the
   * reverse, simply hides the row. See `shared/pollRates.ts`.
   */
  pollRates?: PollRatesDTO;
  /** The sample radar's radius and its bounds, for the Overlay panel's control. */
  radarRadius?: RadarRadiusDTO;
}

/** See AppSnapshot.sharedExomastery. */
export interface SharedExomasteryDTO {
  folder: string;
  files: {
    file: string;
    kind: "exomastery" | "codex" | null;
    commander: string | null;
    fid: string | null;
    entries: number;
    skipped?: string;
  }[];
  /** Finds from other commanders (merged, duplicates counted once). */
  finds: number;
  /** Finds your own backup files hold. */
  ownBackupFinds: number;
  /** Other commanders who contributed. */
  commanders: number;
  /** Other commanders' finds that break a species gate — shown under the mail icon. */
  alerts: ExoDataAlertDTO[];
}

/** Options > Snapshot images: extra lines on a branded panel snapshot. */
export interface PhotoStampPrefs {
  commander: boolean;
  system: boolean;
  timestamp: boolean;
}

/** GET /api/feeder/import-dump/status — the Spansh export import started from the launcher. */
export interface ImportDumpStatusDTO {
  running: boolean;
  file: string | null;
  apply: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** The importer's human report (same text the CLI prints), once finished. */
  report: string | null;
  error: string | null;
  failures?: number;
  matched?: number;
  changed?: number;
  /** The last import that finished without error (persisted across runs). */
  lastImport?: { file: string; finishedAt: string; fileMtimeIso: string | null; apply: boolean } | null;
  /** mtime of the file the status was asked about (`?file=`), or of `lastImport.file`; null when unreadable. */
  fileMtimeIso?: string | null;
  /** True when that file is the last-imported one and has been rewritten since (owner, 2026-09-13: one-click re-import). */
  newerOnDisk?: boolean;
}

/** What the launcher's HUD settings modal writes; every field optional, unknown keys dropped. */
export interface HudPrefsDTO {
  theme?: { preset?: string; accent?: string; text?: string };
  scale?: number;
  /** The panel fill's opacity, 0.1–1 (text and lines stay solid). */
  opacity?: number;
  candOrder?: "likelihood" | "value";
  /** Exo candidates' scanned species (3/3): in the order above, first, or left out (owner, 2026-11-05). */
  candScanned?: "place" | "top" | "hidden";
  /** Exo candidates: the most rows shown, 1–30 (default 9). */
  candMax?: number;
  /** Exo candidates: the species being sampled always first (default on). */
  candActiveTop?: boolean;
  region?: boolean;
  audio?: boolean;
  /** Compact overlays: no explanatory lines, only the readings (guild tester, 2026-09-30). */
  compact?: boolean;
  /** Every letter a capital, as on the game's own panels (default off). */
  caps?: boolean;
  /** Only when relevant: HUD sections with nothing to show step aside (guild tester, 2026-09-30). */
  relevant?: boolean;
  /** HUD type (owner, 2026-10-04): Original (default), Title Background, Elite Style. */
  hudType?: "original" | "title" | "elite";
  /** "HUD Overlay by EDEXO" above or below each HUD (owner, 2026-10-09); off by default. */
  credit?: "off" | "top" | "bottom";
  /** "Next boxel" line under the Next jump HUD (plan 2.7). */
  nextBoxel?: boolean;
  /** "Info grid for next system" under the Next jump HUD's route line (default off). */
  nextDice?: boolean;
  /** The fuel bar at a neutron route's refuel stop: how much to scoop (2026-10-29; default on). */
  refuelBar?: boolean;
  /** The radar stays open while flying near a planet, not only on it; closes in supercruise (owner, 2026-11-04; default off). */
  radarAlways?: boolean;
  /**
   * Read the ship's pitch off the game's HUD for the screen marker (owner, 2026-11-04; default off): a local capture of
   * the game's monitor, read every 2 s while there are plants to point at; falls back to the estimate when unread.
   */
  pitchReader?: boolean;
  /**
   * Read the target's distance off the game's HUD for the Scan route (plan 1.3.8; default off): the same local capture,
   * four times a second while the Scan route tab shows, in supercruise with a body of the current system targeted.
   */
  distanceReader?: boolean;
  /**
   * Read the numbers on the game's HUD through EDEXO's DLL in the game (default off): pitch, roll, heading, coordinates,
   * height, gravity and the target's distance (server/hudRead.ts). On only with the cockpit HUD, the two above only without.
   */
  dllReader?: boolean;
  /**
   * The HUD colours the pitch reader expects (owner 2026-11-06): the game's default, or the GUIColour matrix in
   * GraphicsConfigurationOverride.xml. The distance reader learns the colour from the screen (any HUD, EDHM's too).
   */
  hudColour?: "default" | "xml";
  /** Colonize HUD (1.3.0): the followed site's materials with bars (default on). */
  czNeeds?: boolean;
  /** Colonize HUD: the other sites being built (default on). */
  czSites?: boolean;
  /** Colonize HUD: keep finished lines, last and green (default off: they leave the HUD). */
  czFinished?: boolean;
  /** Elite Style's tilt, degrees, -35..35 (positive: the right edge goes into the screen). */
  tilt?: number;
  /** Elite Style's angle as a turn (3D, "swinging door") or a slant (flat, same width). */
  tiltMode?: "turn" | "slant";
  /** Elite Style's slant, degrees, -15..15 (positive: rising to the right). */
  slant?: number;
  /** The dark shadow behind the Elite Style, 0 (none) to 1. */
  shadow?: number;
  /**
   * The HUD sections open in the app, in the launcher's stack order (owner, 2026-10-15: the phone shows what the app
   * has enabled, in its order). Absent when the launcher cannot tell (not in Electron).
   */
  sections?: string[];
}

/** The session log: what happened since the app started, for the modal and the Markdown copy. */
export interface SessionLogDTO {
  systems: { name: string; at: string; jumpLy: number | null }[];
  landings: { body: string; system: string; at: string; firstFootfall: boolean; key: string | null }[];
  samples: {
    species: string;
    body: string;
    system: string;
    at: string;
    listCredits: number | null;
    mult: 1 | 5;
    credits: number | null;
  }[];
  sales: { at: string; items: number; credits: number }[];
  firstFootfalls: number;
}
