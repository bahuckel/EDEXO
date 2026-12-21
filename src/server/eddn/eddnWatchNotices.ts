/**
 * EDDN watch, step 3's wiring (docs/plan-01122026-eddn-watch.md §3.4-3.5): what the watch hears (server/eddn/eddnWatch.ts)
 * through his rules (shared/eddnWatchRules.ts) and the hourly cap, into the bell's list (server/notices.ts kind "eddn").
 * A body is asked again each time news of it arrives (its signals after its scan), and each rule tells of it once:
 * the notice ids are remembered.
 */
import {
  eddnBodyFinds,
  eddnCodexFinds,
  eddnNspFinds,
  EddnFindGate,
  DEFAULT_EDDN_WATCH_PREFS,
  EDDN_NEW_CODEX_WAIT_MS,
  EDDN_NSP_NAME_WAIT_MS,
  type EddnFind,
  type EddnWatchPrefsDTO,
  type Pos,
} from "../../shared/eddnWatchRules.js";
import type { CustomBodyRule } from "../../shared/customBodyRules.js";
import { existsSync, readFileSync } from "node:fs";
import { writeFileAtomic } from "../atomicWrite.js";
import type { WatchBody } from "./watchBodies.js";
import type { NspSignalEvent, WatchEvent } from "./watchEvents.js";
import { isNspCodexName } from "../../shared/nspOutlook.js";

export interface EddnWatchNoticeSink {
  prefs(): { eddnWatch?: EddnWatchPrefsDTO; customRules?: CustomBodyRule[] };
  announceEddn(f: EddnFind): boolean;
  /** True when the bell has already told of this rule + subject (it is not told again, so it takes no hourly slot). */
  knowsEddn?(f: EddnFind): boolean;
  announceEddnHeldBack(h: { ruleKey: string; label: string; count: number; hour: string }, perHour: number): boolean;
  withdrawEddn?(finds: readonly EddnFind[]): boolean;
}

export interface EddnWatchNotices {
  onBody(b: WatchBody): void;
  onCodex(e: Extract<WatchEvent, { kind: "codex" }>): void;
  /** An NSP signal: told once its system has gone EDDN_NSP_NAME_WAIT_MS without a codex entry naming the phenomenon. */
  onNsp(e: NspSignalEvent): void;
  /** A find from elsewhere (the collector's "ring the bell" keep rules): through the same repeat check and hourly cap. */
  announce(f: EddnFind): void;
  /** Tell the held-back counts of an hour that has closed, even if no find came after it. */
  tick(): void;
  /** The last finds that reached the bell, newest first (the Options panel's list; kept across restarts). */
  finds(): EddnFind[];
  /** Take finds that turned out false out of the list and the bell; how many went. */
  withdraw(isFalse: (f: EddnFind) => boolean): number;
}

/** How many finds the list keeps (plan §3.5). */
export const EDDN_FINDS_MAX = 500;

export function createEddnWatchNotices(opts: {
  notices: EddnWatchNoticeSink;
  /** Where he is (light years); null when not known. */
  here: () => Pos | null;
  /** A codex token's English name, else null. */
  codexName?: (token: string) => string | null;
  /** The galaxy region at a point, else null (the NSP rule's K10 hint). */
  regionAt?: (pos: Pos) => string | null;
  /** A phenomenon already named in this system before the watch heard of it (EDAstro's codex file). */
  nspKnown?: (systemId64: string) => boolean;
  /** Something new in the bell's list: send it to the clients. */
  push: () => void;
  now?: () => number;
  /** Where the finds list is kept (`edexo-eddn-finds.json` beside the notices); none: memory only. */
  filePath?: string;
}): EddnWatchNotices {
  const gate = new EddnFindGate(opts.now);
  const now = opts.now ?? Date.now;
  /*
    "Only new discoveries" for codex entries: a codex line says nothing of discovery, so an entry counts as new when a
    body of its system is heard undiscovered (WasDiscovered false) within EDDN_NEW_CODEX_WAIT_MS, before or after it
    (a codex entry usually comes just before its scan). Both maps are bounded.
  */
  const newSystems = new Map<string, number>();
  const pending = new Map<string, { find: EddnFind; at: number }[]>();
  const NEW_SYSTEMS_MAX = 5000;
  const PENDING_MAX = 500;
  const markNew = (sys: string) => {
    newSystems.delete(sys);
    newSystems.set(sys, now());
    if (newSystems.size > NEW_SYSTEMS_MAX) newSystems.delete(newSystems.keys().next().value!);
  };
  const seenNew = (sys: string) => {
    const at = newSystems.get(sys);
    return at != null && now() - at <= EDDN_NEW_CODEX_WAIT_MS;
  };
  const expirePending = () => {
    const t = now();
    for (const [sys, v] of pending) {
      const live = v.filter((w) => t - w.at <= EDDN_NEW_CODEX_WAIT_MS);
      if (live.length) pending.set(sys, live);
      else pending.delete(sys);
    }
  };
  /*
    NSP signals wait EDDN_NSP_NAME_WAIT_MS for the codex entry of the commander who drops at the phenomenon: one that
    gets named is not told. Systems the watch heard an NSP codex entry for are kept (bounded) so a later arrival there
    is not told either.
  */
  const nspNamed = new Map<string, number>();
  const nspWaiting = new Map<string, { find: EddnFind; at: number }>();
  const NSP_NAMED_MAX = 20_000;
  const nameNsp = (sys: string) => {
    nspWaiting.delete(sys);
    nspNamed.delete(sys);
    nspNamed.set(sys, now());
    if (nspNamed.size > NSP_NAMED_MAX) nspNamed.delete(nspNamed.keys().next().value!);
  };
  const nspKnown = (sys: string) => nspNamed.has(sys) || (opts.nspKnown?.(sys) ?? false);
  const releaseNsp = () => {
    const t = now();
    const due: EddnFind[] = [];
    for (const [sys, w] of nspWaiting) {
      if (t - w.at < EDDN_NSP_NAME_WAIT_MS) continue;
      nspWaiting.delete(sys);
      if (!nspKnown(sys)) due.push(w.find);
    }
    if (due.length) tell(due);
  };
  let list: EddnFind[] = [];
  if (opts.filePath && existsSync(opts.filePath)) {
    try {
      const j = JSON.parse(readFileSync(opts.filePath, "utf8")) as { finds?: unknown };
      if (Array.isArray(j.finds))
        list = j.finds.filter((f): f is EddnFind => !!f && typeof f === "object" && typeof (f as EddnFind).ruleKey === "string").slice(0, EDDN_FINDS_MAX);
    } catch {
      /* a list that cannot be read starts empty: it is a convenience, the notices are the record */
    }
  }
  const keep = (f: EddnFind) => {
    list.unshift(f);
    if (list.length > EDDN_FINDS_MAX) list.length = EDDN_FINDS_MAX;
    persist();
  };
  const persist = () => {
    if (!opts.filePath) return;
    try {
      writeFileAtomic(opts.filePath, `${JSON.stringify({ finds: list })}\n`, "utf8");
    } catch {
      /* best effort */
    }
  };
  const prefs = () => opts.notices.prefs().eddnWatch ?? DEFAULT_EDDN_WATCH_PREFS;
  const ctx = () => ({ here: opts.here(), customRules: opts.notices.prefs().customRules ?? [], codexName: opts.codexName, regionAt: opts.regionAt, nspKnown });
  const tell = (finds: EddnFind[]) => {
    const p = prefs();
    // Repeats of what already reached the bell (more news of the same body, another commander's codex entry for the
    // same thing) are dropped before the cap: otherwise they fill the rule's hour and hold back real new finds.
    const known = opts.notices.knowsEddn;
    const fresh = known ? finds.filter((f) => !known.call(opts.notices, f)) : finds;
    if (!fresh.length) return;
    const { pass, heldBack } = gate.admit(fresh, p.perHour);
    let added = false;
    for (const f of pass) {
      if (!opts.notices.announceEddn(f)) continue;
      added = true;
      keep(f);
    }
    for (const h of heldBack) added = opts.notices.announceEddnHeldBack(h, p.perHour) || added;
    if (added) opts.push();
  };
  return {
    onBody(b) {
      const p = prefs();
      if (!p.on) return;
      // A system is "new" by a fresh undiscovered scan: not by a later commander's signals on a body scanned hours ago
      // (the window keeps the flag for two hours; review 2026-12-05 night).
      const lastScan = b.scanAts?.at(-1);
      const freshScan = lastScan != null && Date.parse(b.lastAt) - Date.parse(lastScan) <= EDDN_NEW_CODEX_WAIT_MS;
      if (b.discovered === false && freshScan) {
        markNew(b.systemId64);
        const waiting = pending.get(b.systemId64);
        if (waiting) {
          pending.delete(b.systemId64);
          const t = now();
          const live = waiting.filter((w) => t - w.at <= EDDN_NEW_CODEX_WAIT_MS).map((w) => w.find);
          if (live.length) tell(live);
        }
      }
      const finds = eddnBodyFinds(
        {
          key: b.key,
          systemId64: b.systemId64,
          system: b.system,
          body: b.body,
          pos: b.pos,
          scan: b.scan,
          bio: b.bio,
          discovered: b.discovered,
          at: b.lastAt,
          software: b.software,
        },
        p,
        ctx(),
      );
      if (finds.length) tell(finds);
    },
    onCodex(e) {
      const p = prefs();
      if (!p.on) return;
      if (isNspCodexName(e.token)) nameNsp(e.systemId64);
      const finds = eddnCodexFinds(
        { systemId64: e.systemId64, system: e.system, bodyId: e.bodyId, body: e.body, pos: e.pos, token: e.token, name: e.name, at: e.at, software: e.software },
        p,
        ctx(),
      );
      if (!finds.length) return;
      if (!p.newOnly || seenNew(e.systemId64)) return void tell(finds);
      // Wait for a body of this system heard undiscovered (or drop it after EDDN_NEW_CODEX_WAIT_MS).
      expirePending();
      // Each entry waits its own five minutes (review 2026-12-05 night: one added late used to expire with the first).
      const cur = pending.get(e.systemId64);
      const at = now();
      if (cur) cur.push(...finds.map((find) => ({ find, at })));
      else if (pending.size < PENDING_MAX) pending.set(e.systemId64, finds.map((find) => ({ find, at })));
    },
    onNsp(e) {
      const p = prefs();
      if (!p.on) return;
      releaseNsp();
      if (nspWaiting.has(e.systemId64)) return;
      const [find] = eddnNspFinds({ systemId64: e.systemId64, system: e.system, pos: e.pos, ring: e.ring, at: e.at, software: e.software }, p, ctx());
      if (find && nspWaiting.size < PENDING_MAX) nspWaiting.set(e.systemId64, { find, at: now() });
    },
    announce(f) {
      tell([f]);
    },
    tick() {
      expirePending();
      releaseNsp();
      const p = prefs();
      let added = false;
      for (const h of gate.close()) added = opts.notices.announceEddnHeldBack(h, p.perHour) || added;
      if (added) opts.push();
    },
    finds: () => list,
    withdraw(isFalse) {
      const gone = list.filter(isFalse);
      if (!gone.length) return 0;
      list = list.filter((f) => !isFalse(f));
      persist();
      // No push: it runs at start-up, before any client is connected (and before ctx.push exists).
      opts.notices.withdrawEddn?.(gone);
      return gone.length;
    },
  };
}
