/** The Session log's full journal list (server/journalLog.ts, GET /api/journal-log). */

/** The icon group of an event; 1.4.7 puts an image per event in the same slot. */
export type JournalLogCategory =
  | "travel"
  | "scan"
  | "bio"
  | "dock"
  | "combat"
  | "comms"
  | "mission"
  | "trade"
  | "money"
  | "ship"
  | "materials"
  | "onfoot"
  | "carrier"
  | "game"
  | "media"
  | "other";

export interface JournalLogRowDTO {
  /** The line's file and place in it: the key for the live list and for opening the line. */
  id: string;
  /** The line's own timestamp (UTC ISO). */
  at: string;
  event: string;
  /** The event in words ("Docking Granted"). */
  label: string;
  /** What it says; for a list (signals, species, items) the lead before it. */
  text: string;
  /** The list, which the window shortens to fit one line ("(+12 others)"). */
  items?: string[];
  cat: JournalLogCategory;
  /** The icon of this line (client/sessionLogIcons.tsx); "" = its kind's glyph. */
  icon: string;
}

export interface JournalLogPageDTO {
  rows: JournalLogRowDTO[];
  /** Go on from here for older rows; null at the start of the range. */
  cursor: string | null;
  /** The range read (UTC ISO); `from` is the session's start for "this session". */
  from: string | null;
  to: string | null;
  /** Journal files in the folder, and lines looked at for this page. */
  files: number;
  scanned: number;
  /** Where the newest journal ended when the page was read: the live list asks for the lines after it. */
  head: string | null;
}

/** The rows written since the window's newest one (GET /api/journal-log/newer). */
export interface JournalLogNewerDTO {
  rows: JournalLogRowDTO[];
  /** The newest row's file is gone (the folder changed): read the page again. */
  reset: boolean;
  /** Where to ask from next time. */
  head: string | null;
  /** A login was written since: a new game session began, whether or not its row passes the search. */
  login?: boolean;
}

/** One line in full (GET /api/journal-log/line). */
export interface JournalLogLineDTO {
  id: string;
  fields: Record<string, unknown>;
}

/** The cards above the list, for the whole period (GET /api/journal-log/stats). */
export interface JournalLogStatsDTO {
  from: string | null;
  to: string | null;
  /** Systems jumped to, each once; jumps, every one. */
  systems: number;
  jumps: number;
  landings: number;
  firstFootfalls: number;
  /** Species analysed (third scan), each once per body, and their price-list value (x5 on a first footfall). */
  analysed: number;
  analysedValue: number;
  /** Organic data sold, value and bonus. */
  sold: number;
}
