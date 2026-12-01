/**
 * EDDN watch, step 3's wiring (docs/plan-01122026-eddn-watch.md §3.4-3.5): what the watch hears (server/eddn/eddnWatch.ts)
 * through his rules (shared/eddnWatchRules.ts) and the hourly cap, into the bell's list (server/notices.ts kind "eddn").
 * A body is asked again each time news of it arrives (its signals after its scan), and each rule tells of it once:
 * the notice ids are remembered.
 */
import {
  eddnBodyFinds,
  eddnCodexFinds,
  EddnFindGate,
  DEFAULT_EDDN_WATCH_PREFS,
  type EddnFind,
  type EddnWatchPrefsDTO,
  type Pos,
} from "../../shared/eddnWatchRules.js";
import type { CustomBodyRule } from "../../shared/customBodyRules.js";
import type { WatchBody } from "./watchBodies.js";
import type { WatchEvent } from "./watchEvents.js";

export interface EddnWatchNoticeSink {
  prefs(): { eddnWatch?: EddnWatchPrefsDTO; customRules?: CustomBodyRule[] };
  announceEddn(f: EddnFind): boolean;
  announceEddnHeldBack(h: { ruleKey: string; label: string; count: number; hour: string }, perHour: number): boolean;
}

export interface EddnWatchNotices {
  onBody(b: WatchBody): void;
  onCodex(e: Extract<WatchEvent, { kind: "codex" }>): void;
  /** Tell the held-back counts of an hour that has closed, even if no find came after it. */
  tick(): void;
}

export function createEddnWatchNotices(opts: {
  notices: EddnWatchNoticeSink;
  /** Where he is (light years); null when not known. */
  here: () => Pos | null;
  /** A codex token's English name, else null. */
  codexName?: (token: string) => string | null;
  /** Something new in the bell's list: send it to the clients. */
  push: () => void;
  now?: () => number;
}): EddnWatchNotices {
  const gate = new EddnFindGate(opts.now);
  const prefs = () => opts.notices.prefs().eddnWatch ?? DEFAULT_EDDN_WATCH_PREFS;
  const ctx = () => ({ here: opts.here(), customRules: opts.notices.prefs().customRules ?? [], codexName: opts.codexName });
  const tell = (finds: EddnFind[]) => {
    const p = prefs();
    const { pass, heldBack } = gate.admit(finds, p.perHour);
    let added = false;
    for (const f of pass) added = opts.notices.announceEddn(f) || added;
    for (const h of heldBack) added = opts.notices.announceEddnHeldBack(h, p.perHour) || added;
    if (added) opts.push();
  };
  return {
    onBody(b) {
      const p = prefs();
      if (!p.on) return;
      const finds = eddnBodyFinds(
        { key: b.key, systemId64: b.systemId64, system: b.system, body: b.body, pos: b.pos, scan: b.scan, bio: b.bio, at: b.lastAt },
        p,
        ctx(),
      );
      if (finds.length) tell(finds);
    },
    onCodex(e) {
      const p = prefs();
      if (!p.on) return;
      const finds = eddnCodexFinds(
        { systemId64: e.systemId64, system: e.system, bodyId: e.bodyId, body: e.body, pos: e.pos, token: e.token, name: e.name, at: e.at, software: e.software },
        p,
        ctx(),
      );
      if (finds.length) tell(finds);
    },
    tick() {
      const p = prefs();
      let added = false;
      for (const h of gate.close()) added = opts.notices.announceEddnHeldBack(h, p.perHour) || added;
      if (added) opts.push();
    },
  };
}
