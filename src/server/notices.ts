/**
 * The notices behind the mail icon (shared/notices.ts has the what and why).
 *
 * Fed with **live** journal lines only, before the store applies them — the historical replay never
 * reaches it, so a first run or a re-merge cannot flood the list. Each line is looked at for:
 *
 * - `Scan` of a body not seen before: a notable type (Earth-like, water, ammonia, terraformable,
 *   Helium gas giant), and a personal record — the largest or smallest radius of its star type or
 *   planet class among everything the commander has scanned. The bests are seeded from the store
 *   the first time a scan needs them, silently; only a record broken live is announced and marked.
 * - A notable stellar phenomenon: the FSS signal (`$Fixed_Event_Life_…`, type Codex) says one is in
 *   the system, and the `CodexEntry` that follows a drop at it names it.
 * - Green gas giants (shared/greenGasGiant.ts): a scan that is a candidate, a codex entry that
 *   confirms one, a K10-Type Anomaly that says one is in the system. And the body features the
 *   commander switched on (shared/bodyFeatures.ts), plus the void cross on a jump.
 * - `FSDJump`: points of interest (EDAstro's catalogue, if fetched) and, beyond 2,000 ly of Sol,
 *   carriers, within N of the ship's average jumps. Each POI is announced once, ever; a carrier once
 *   per system it is parked in. At most three of each per jump, nearest first, so switching a group
 *   on in a crowded area does not bury the list.
 *
 * Kept in `edexo-notices.json` beside the user settings: the unread list, the ids already announced
 * (so the same body never comes back after being read), the records, and the settings.
 */
import { rareColourPhrase } from "../shared/rareColour.js";
import { eddnNoticeId } from "../shared/eddnWatchRules.js";
import { emptyJumpRange } from "../shared/jumpRange.js";
import { createGreenCodexMatcher } from "../shared/greenCodexMatch.js";
import { mergeNotifyPrefs, noticeIsPcOnly, type NoticeDTO } from "../shared/notices.js";
// The service's state is one object (noticesCore.ts) and each kind of line has its own module (1.4.4 split).
import { add, load, save, starPosOf, withdrawStale, str, type NoticesCore } from "./noticesCore.js";
import { onScan } from "./noticesScan.js";
import { jumpLy, onJump } from "./noticesNearby.js";
import { greenCodexConfirmed, onCodex, onGreenCodex, onNspSignal } from "./noticesCodex.js";
import { NSP_SIGNAL } from "../shared/greenGasGiant.js";
import { recordRows } from "./noticesRecords.js";
import type { CodexFirstFind, NoticesService, RareColourFind } from "./noticesTypes.js";

export type {
  NoticesContext,
  CodexFirstFind,
  RareColourFind,
  NearbyNsp,
  Vec3,
  NearbyPoi,
  NearbyCarrier,
  NoticesService,
  OwnerExtraNotice,
} from "./noticesTypes.js";
export { shortBodyName } from "./noticesCore.js";
export { versusGalactic } from "./noticesRecords.js";

function rareColourId(f: RareColourFind): string {
  return `rarecolour:${f.bodyKey}:${f.speciesId}:${f.colour.toLowerCase()}`;
}

function codexFirstId(f: CodexFirstFind): string {
  return `codexfirst:${f.bodyKey}:${f.speciesId}:${f.colours.join("+").toLowerCase()}`;
}

export function createNoticesService(opts: {
  filePath: string | null;
  now?: () => number;
}): NoticesService {
  const now = opts.now ?? Date.now;
  const state = load(opts.filePath);
  const c: NoticesCore = {
    filePath: opts.filePath,
    now,
    state,
    seen: new Set(state.seen),
    bests: null,
    nspDrop: null,
    pos: null,
    voidInside: null,
    jumps: emptyJumpRange(),
    greenCodex: createGreenCodexMatcher(),
  };
  const { seen } = c;

  return {
    prefs: () => state.prefs,
    setPrefs(raw) {
      state.prefs = mergeNotifyPrefs(state.prefs, raw);
      save(c);
      return state.prefs;
    },
    list: () => state.items,
    markRead(ids, fromPhone = false) {
      const pick = ids === "all" ? null : new Set(ids);
      let changed = 0;
      for (const n of state.items) {
        if (n.read || (pick && !pick.has(n.id)) || (fromPhone && noticeIsPcOnly(n))) continue;
        n.read = true;
        changed++;
      }
      if (changed) save(c);
      return changed;
    },
    markUnread(ids) {
      const pick = new Set(ids);
      let changed = 0;
      for (const n of state.items) {
        if (!n.read || !pick.has(n.id)) continue;
        delete n.read;
        changed++;
      }
      if (changed) save(c);
      return changed;
    },
    announceCodexFirst(finds, at, evaluated) {
      if (!state.prefs.codexFirst) return false;
      let added = false;
      if (evaluated?.size) added = withdrawStale(c, "codexfirst:", evaluated, new Set(finds.map(codexFirstId)));
      for (const f of finds) {
        const what = f.colours.length ? `${f.species} (${f.colours.join(" or ")})` : f.species;
        added =
          add(c, {
            id: codexFirstId(f),
            at,
            kind: "codex",
            title: `Codex first possible: ${what}`,
            text: `${f.body} in ${f.system} — nobody has logged it in ${f.region} yet (EDSM)`,
            system: f.system,
            systemAddress: f.systemAddress,
            body: f.body,
            bodyKey: f.bodyKey,
          }) || added;
      }
      if (added) save(c);
      return added;
    },
    announceRareColours(finds, at, evaluated) {
      if (!state.prefs.rareColours) return false;
      let added = false;
      if (evaluated?.size) added = withdrawStale(c, "rarecolour:", evaluated, new Set(finds.map(rareColourId)));
      for (const f of finds) {
        added =
          add(c, {
            id: rareColourId(f),
            at,
            kind: "codex",
            title: `Rare colour possible: ${f.species} (${f.colour})`,
            text: `${f.body} in ${f.system} — ${rareColourPhrase(f)} (EDAstro)`,
            system: f.system,
            systemAddress: f.systemAddress,
            body: f.body,
            bodyKey: f.bodyKey,
          }) || added;
      }
      if (added) save(c);
      return added;
    },
    sendTest(at) {
      const n: NoticeDTO = {
        id: `test:${at}`,
        at,
        // A record, so the chime rings when it is on: the one notice kind that has a sound.
        kind: "record",
        title: "Test notice",
        text: "This is how a find appears. Mark it read, or clear read notices, to remove it.",
        system: "",
        systemAddress: null,
        body: null,
        bodyKey: null,
      };
      state.items = [n, ...state.items.filter((x) => !x.id.startsWith("test:"))];
      save(c);
      return n;
    },
    announceAchievement(a, at) {
      const added = add(c, {
        id: `achievement:${a.id}:${a.step}`,
        at,
        kind: "achievement",
        title: a.title,
        text: a.text,
        system: "",
        systemAddress: null,
        body: null,
        bodyKey: null,
      });
      if (added) save(c);
      return added;
    },
    announceCommunityGoal(g, at) {
      if (!state.prefs.communityGoals) return false;
      const added = add(c, {
        id: `cg:${g.id}`,
        at,
        kind: "cg",
        title: `Community Goal: ${g.title}`,
        text: g.text,
        system: g.system,
        systemAddress: null,
        body: null,
        bodyKey: null,
      });
      if (added) save(c);
      return added;
    },
    announceEddn(f) {
      const where = f.body ?? f.system ?? "a system";
      const far = f.distanceLy != null ? `, ${Math.round(f.distanceLy).toLocaleString("en-US")} ly from you` : "";
      const addr = Number(f.systemId64);
      const added = add(c, {
        id: eddnNoticeId(f),
        at: f.at,
        kind: "eddn",
        title: `Seen on EDDN: ${f.label}`,
        text: `${f.why}, ${where}${far}${f.software ? ` (uploaded with ${f.software})` : ""}`,
        system: f.system ?? "",
        systemAddress: Number.isSafeInteger(addr) ? addr : null,
        body: f.body && f.system && f.body.startsWith(f.system) ? f.body.slice(f.system.length).trim() || null : f.body,
        // A body find's subject is its key; a codex find's is `<id64>:<body>:<entry>`; a boxel's is `boxel:<n>`.
        bodyKey: /^\d+:\d+(?=:|$)/.exec(f.subject)?.[0] ?? null,
      });
      if (added) save(c);
      return added;
    },
    knowsEddn(f) {
      return seen.has(eddnNoticeId(f));
    },
    withdrawEddn(finds) {
      const ids = new Set(finds.map(eddnNoticeId));
      // The rule's "N more held back" counts were made of the same false finds (owner 2026-12-04: "12 more for Codex
      // entries new in their region" stayed after its finds went).
      const held = [...new Set(finds.map((f) => `eddn-held:${f.ruleKey}:`))];
      const before = state.items.length;
      state.items = state.items.filter((n) => !ids.has(n.id) && !held.some((p) => n.id.startsWith(p)));
      if (state.items.length === before) return false;
      save(c);
      return true;
    },
    announceEddnHeldBack(h, perHour) {
      if (!h.count) return false;
      const added = add(c, {
        id: `eddn-held:${h.ruleKey}:${h.hour}`,
        // The injected clock (plan-1.4.4 §9c), as every other notice of this service.
        at: new Date(now()).toISOString(),
        kind: "eddn",
        title: `Seen on EDDN: ${h.count.toLocaleString("en-US")} more for ${h.label}`,
        text: `Held back after ${perHour} in the hour from ${h.hour.slice(11, 13)}:00 UTC (the watch's hourly limit per rule).`,
        system: "",
        systemAddress: null,
        body: null,
        bodyKey: null,
      });
      if (added) save(c);
      return added;
    },
    announceOwnerExtra(n, at) {
      // Ids of its own: never one that could stand on a journal notice ("ggg:...").
      if (!n.id.startsWith("ggg-")) return false;
      const added = add(c, { ...n, at, kind: "notable" });
      if (added) save(c);
      return added;
    },
    clearRead() {
      const before = state.items.length;
      state.items = state.items.filter((n) => !n.read);
      const gone = before - state.items.length;
      if (gone) save(c);
      return gone;
    },
    snapshot(systemAddress) {
      return {
        items: state.items,
        unread: state.items.filter((n) => !n.read).length,
        chime: state.prefs.chime,
        chimeSound: state.prefs.chimeSound,
        chimeVolume: state.prefs.chimeVolume,
        chimeFor: state.prefs.chimeFor,
        chimeForRule: Object.fromEntries((state.prefs.customRules ?? []).filter((r) => r.sound && r.sound !== "default").map((r) => [r.id, r.sound!])),
        recordMarks:
          systemAddress == null || !state.prefs.records
            ? []
            : state.records.filter((r) => r.systemAddress === systemAddress),
      };
    },
    observe(line, ctx) {
      let changed = greenCodexConfirmed(c, line, ctx);
      switch (line.event) {
        case "Scan":
          changed = onScan(c, line, ctx);
          break;
        case "FSSSignalDiscovered":
          changed = onNspSignal(c, line, ctx);
          break;
        case "SupercruiseDestinationDrop":
          if (NSP_SIGNAL.test(str(line.Type))) {
            const cur = ctx.currentSystem();
            const atMs = Date.parse(str(line.timestamp));
            c.nspDrop = { systemAddress: cur.address, system: cur.name, atMs: Number.isFinite(atMs) ? atMs : now() };
          }
          break;
        case "CodexEntry": {
          const green = onGreenCodex(c, line, ctx);
          changed = onCodex(c, line) || green;
          break;
        }
        case "Location":
          c.pos = starPosOf(line);
          break;
        case "FSDJump":
        case "CarrierJump":
          c.nspDrop = null;
          c.pos = starPosOf(line);
          changed = onJump(c, line, ctx);
          // The owner's repeat shots (his exe only): the bodies are scanned already, so arrival is the cue.
          if (ctx.photoRepeats) {
            const sys = str(line.StarSystem);
            const at = str(line.timestamp) || new Date(c.now()).toISOString();
            for (const r of ctx.photoRepeats(sys)) {
              changed =
                add(c, {
                  id: `photo-repeat:${r.body.toLowerCase()}`,
                  at,
                  kind: "notable",
                  title: `Photo ★: repeat shot of ${r.body}`,
                  text: `${r.body} — ${r.why}`,
                  system: sys,
                  systemAddress: typeof line.SystemAddress === "number" ? line.SystemAddress : null,
                  body: null,
                  bodyKey: null,
                }) || changed;
            }
          }
          break;
      }
      if (changed) save(c);
      return changed;
    },
    invalidate() {
      c.bests = null;
    },
    jumpLy: (ctx) => jumpLy(c, ctx),
    records: (ctx) => recordRows(c, ctx),
  };
}
