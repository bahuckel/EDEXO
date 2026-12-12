/** The Session log's full journal list (server/journalLog.ts, GET /api/journal-log). */
export interface JournalLogRowDTO {
  /** The line's own timestamp (UTC ISO). */
  at: string;
  event: string;
  /** The event in words ("Docking Granted"). */
  label: string;
  text: string;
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
}
