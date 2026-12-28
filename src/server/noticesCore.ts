/*
  The notices service's state (notices.ts) as one explicit object, and what every announcer shares: adding a notice
  under the list's limit, withdrawing stale ones, saving, and reading `edexo-notices.json`. Moved out of the
  createNoticesService closure unchanged (1.4.4 split); the closure's locals are the fields of NoticesCore.
*/
import { existsSync, readFileSync } from "node:fs";
import type { JumpRangeState } from "../shared/jumpRange.js";
import type { GreenCodexMatcher } from "../shared/greenCodexMatch.js";
import { DEFAULT_NOTIFY_PREFS, mergeNotifyPrefs, type NoticeDTO, type NotifyPrefsDTO, type RecordMarkDTO } from "../shared/notices.js";
import { setAsideUnreadable, writeFileAtomic } from "./atomicWrite.js";
import type { Best } from "./noticesRecords.js";
import type { Line } from "./noticesTypes.js";

export interface NoticesFile {
  formatVersion: 1;
  prefs: NotifyPrefsDTO;
  items: NoticeDTO[];
  seen: string[];
  records: RecordMarkDTO[];
}

/** One service's state: what createNoticesService used to keep in its closure. */
export interface NoticesCore {
  readonly filePath: string | null;
  readonly now: () => number;
  readonly state: NoticesFile;
  readonly seen: Set<string>;
  bests: Map<string, Best> | null;
  /** The gathering of the bests under way (noticesRecords.ts `seedAhead`), while it still counts. */
  seeding: object | null;
  nspDrop: { systemAddress: number | null; system: string; atMs: number } | null;
  /** An NSP signal of the system being jumped to: the game writes about half of them ahead of the line that arrives there. */
  nspAhead: Line | null;
  /** The ship's system position from the last jump or Location line (the NSP notice's region), null until one. */
  pos: { x: number; y: number; z: number } | null;
  /** Inside the void cross after the last jump; null until the first jump of the session (which only sets it). */
  voidInside: boolean | null;
  /** This session's jumps, when the journals' estimate is not passed in. */
  readonly jumps: JumpRangeState;
  /*
    Green gas giants confirmed by the codex: the codex line names the ship's body, not the scanned one
    (2026-10-08), so the notice waits for the gas giant scanned with it (shared/greenCodexMatch.ts).
  */
  readonly greenCodex: GreenCodexMatcher;
}

export const MAX_ITEMS = 200;
const MAX_SEEN = 20_000;

export function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
/** A journal line's StarPos as a point, or null. */
export function starPosOf(line: Record<string, unknown>): { x: number; y: number; z: number } | null {
  const p = Array.isArray(line.StarPos) ? (line.StarPos as unknown[]) : null;
  return p && p.length >= 3 && p.slice(0, 3).every((v) => typeof v === "number" && Number.isFinite(v))
    ? { x: p[0] as number, y: p[1] as number, z: p[2] as number }
    : null;
}
export function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** `Blatrimpe 14 e` in `Blatrimpe` → `14 e`. */
export function shortBodyName(bodyName: string, system: string): string {
  const b = bodyName.trim();
  const s = system.trim();
  if (s && b.toLowerCase().startsWith(s.toLowerCase() + " ")) return b.slice(s.length).trim();
  return b;
}

export function save(c: NoticesCore): void {
  if (!c.filePath) return;
  c.state.seen = [...c.seen].slice(-MAX_SEEN);
  try {
    writeFileAtomic(c.filePath, `${JSON.stringify(c.state, null, 1)}\n`, "utf8");
  } catch {
    /* best effort: the list is a convenience, the journal is the record */
  }
}

/**
 * A per-body notice (id `prefix…`) whose body was looked at again (`evaluated`) and is no longer among `keep` leaves
 * the bell, read or not, and may come back. True when one left.
 */
export function withdrawStale(c: NoticesCore, prefix: string, evaluated: ReadonlySet<string>, keep: ReadonlySet<string>): boolean {
  const { state, seen } = c;
  const before = state.items.length;
  state.items = state.items.filter((n) => {
    const gone = n.id.startsWith(prefix) && n.bodyKey != null && evaluated.has(n.bodyKey) && !keep.has(n.id);
    if (gone) seen.delete(n.id);
    return !gone;
  });
  return state.items.length !== before;
}

export function add(c: NoticesCore, n: NoticeDTO): boolean {
  const { state, seen } = c;
  if (seen.has(n.id)) return false;
  seen.add(n.id);
  state.items.unshift(n);
  // Over the limit: the oldest read ones go first, then the oldest of other commanders' finds (EDDN watch, up to
  // 100 an hour per rule: they must not push out his own unread notices), then the oldest.
  const oldest = (pick: (x: NoticeDTO) => boolean | undefined) => {
    for (let k = state.items.length - 1; k >= 0; k--) if (pick(state.items[k]!)) return k;
    return -1;
  };
  while (state.items.length > MAX_ITEMS) {
    let i = oldest((x) => x.read);
    if (i < 0) i = oldest((x) => x.kind === "eddn");
    state.items.splice(i >= 0 ? i : state.items.length - 1, 1);
  }
  return true;
}

export function load(filePath: string | null): NoticesFile {
  const fresh: NoticesFile = {
    formatVersion: 1,
    prefs: structuredClone(DEFAULT_NOTIFY_PREFS),
    items: [],
    seen: [],
    records: [],
  };
  if (!filePath || !existsSync(filePath)) return fresh;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Partial<NoticesFile>;
    return {
      formatVersion: 1,
      prefs: mergeNotifyPrefs(fresh.prefs, raw.prefs),
      items: Array.isArray(raw.items) ? raw.items.filter((n) => n && typeof n.id === "string").slice(0, MAX_ITEMS) : [],
      seen: Array.isArray(raw.seen) ? raw.seen.filter((x): x is string => typeof x === "string") : [],
      records: Array.isArray(raw.records) ? raw.records.filter((r) => r && typeof r.bodyKey === "string") : [],
    };
  } catch {
    /*
      A broken file costs the unread list, not the app — but it is set aside, not overwritten by the
      next save: it holds the commander's notify settings, and those were silently reset to the
      defaults (code review 2026-10-10, A5). Kept as `.unreadable-<time>` to recover by hand.
    */
    setAsideUnreadable(filePath);
    return fresh;
  }
}
