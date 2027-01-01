/**
 * A neutron route being flown (plan 8.5, owner 2026-10-13): after each jump that lands on one of the route's stops,
 * the next stop goes to the clipboard (the boxel run's delivery, F6 copies it again), and the HUD's Next jump card
 * says what to do where the ship is: scoop here, supercharge here, or scoop a star on the way.
 *
 * Started from the galaxy map's Neutron tab ("Fly this route") with the plan's stops, kept in
 * `edexo-neutron-live.json` so a long trip survives a restart, and ended by "Stop", by arriving at the last stop, or
 * by starting a boxel run (the clipboard has one owner at a time).
 *
 * The game plots the normal jumps between two stops itself, so a jump into a system that is not a stop changes
 * nothing: the stop on the clipboard is still the one to fly to — while the ship stays near the way there. Once it
 * is well off it ({@link NeutronLive.offRoute}), the route is planned again from where the ship is to the
 * destinations not reached yet (owner, 2026-10-13: "always taking into consideration your current location").
 */
import { appendFileSync, existsSync, readFileSync, statSync, unlinkSync } from "node:fs";
import type { BetweenStopDTO, NeutronLiveDTO } from "../shared/dto/neutron.js";
import { routeProgress } from "../shared/routeProgress.js";
import { writeFileAtomic } from "./atomicWrite.js";
import { distToSegment, type HopFuelT } from "./neutronRouteModel.js";

export type { NeutronLiveDTO };

export interface LiveHop {
  name: string;
  x: number;
  y: number;
  z: number;
  kind: "start" | "neutron" | "waypoint";
  /** Jumps from the stop before, and whether the first of them is supercharged. */
  jumps: number;
  boosted: number;
  /** Scoop this system's own star here (ls from arrival); to half a tank only, when `refuelHalf`. */
  refuel: boolean;
  refuelHalf?: boolean;
  scoopLs: number | null;
  /** The normal jumps before this stop need a scoopable star on the way. */
  scoopOnWay: boolean;
  /** "Use Jumponium": the FSD injections planned for the normal jumps to this stop (one jump fewer). */
  inject?: { tier: "basic" | "standard" | "premium"; count: number } | null;
  /** The plan's fuel here in jumps, on arrival and on leaving (neutronRoute.ts NeutronHop); absent in older routes. */
  fuelArrive?: number;
  fuelLeave?: number;
  /** The unboosted range the jumps to this stop are planned with (ly); absent on older routes. */
  rangeLy?: number;
  /** The stars on the way from the stop before, `jumps` - 1 of them: Spansh's, where it names them (spanshRoute.ts). */
  way?: BetweenStopDTO[];
  /**
   * The plan's jumps of fuel left and the FSD's health there, and the system's address: shown in the Neutron drawer's
   * list of the stops ahead (review 2026-11-05: after a re-plot it had lost them). Absent on Spansh and older routes.
   */
  jumpsLeft?: number;
  fsdHealth?: number;
  address?: number;
  /**
   * A predicted neutron star nobody has logged (server/predictedNeutrons.ts): how likely it is one, 0-1. Checked
   * against the game's star class when he targets it or jumps to it ({@link NeutronLive.checkStar}).
   */
  chance?: number;
  /** The neutron star here is not where the ship arrives: star `body`, this far on (secondNeutrons.ts). */
  second?: { ls: number; body: string };
  /** Known from a plotted route, not from a visit: no scan of it has been sent in (server/newerNeutrons.ts). */
  routeOnly?: boolean;
  /** The plan's fuel here in tonnes (neutronRouteModel.ts); absent where the drive is not known. */
  fuelT?: HopFuelT;
}

/** The commander's own stops (not the neutron stars between) and the ship the route was planned for. */
export interface LivePlan {
  targets: { name: string; x: number; y: number; z: number }[];
  rangeLy: number;
  /** Planned with FSD injections: a re-plot from where the ship went keeps them. */
  useJumponium?: boolean;
  /** Planned with refuels to half a tank: a re-plot keeps them. */
  halfTank?: boolean;
  /** The share of the tank kept as a reserve (neutronRoute.ts `reserve`): a re-plot keeps it. */
  reserve?: number;
  /** The supercharge it was planned with (×4 / ×6), kept by a re-plot; absent: the ship's own. */
  boost?: number;
  /** Planned with predicted neutron stars from this chance (0.5-0.99): a re-plot keeps them. */
  predicted?: { minChance: number };
  /** Systems he marked not neutron stars before flying (addresses as text): the route leaves them out from the start. */
  exclude?: string[];
}

/**
 * The route's FSD health from the stop reached on, worked out again from the drive as the journals say it is now
 * (owner 2026-12-04: the galaxy map still showed 66 % for a route planned before the Mk II's wear was known, while
 * the game said 98 %). A plan keeps the health it was planned with; the drive's health and its wear change after it
 * (a Loadout, a repair, a better figure). The stops behind keep what they had. Without a health or a wear: as planned.
 */
export function hopsWithFsdHealth(hops: LiveHop[], at: number, health: number | null, wear: number | null): LiveHop[] {
  if (health == null || wear == null) return hops;
  let h = health;
  return hops.map((hop, k) => {
    if (k < at) return hop;
    if (k > at && hop.boosted) h = Math.max(0, h - wear * hop.boosted);
    return { ...hop, fsdHealth: h };
  });
}

/** Whose jumps move the route on: the ship's (FSDJump), or the commander's fleet carrier's (a Spansh carrier route). */
export type LiveFollow = "ship" | "carrier";

export interface NeutronLive {
  start(hops: LiveHop[], here: Here, plan?: LivePlan | null, follow?: LiveFollow): string | null;
  /** Whose jumps the route follows; null with no route. */
  follows(): LiveFollow | null;
  /** The destinations not reached yet and the plan's ship, for planning again from here; null without a plan. */
  remaining(): LivePlan | null;
  /** The ship is far off the way from the stop reached to the next (more than twice its range, 100 ly at least). */
  offRoute(here: Here): boolean;
  /**
   * A new plan from where the ship is (hops[0] = here) to `targets`: the next stop is copied, unless it is the one
   * already on the clipboard (a re-plot for the fuel often keeps it).
   */
  replace(hops: LiveHop[], targets: LivePlan["targets"]): string | null;
  /** Planning again from here is under way (the HUD says so), and why, when it is not the ship leaving the route. */
  setReplanning(on: boolean, why?: string | null): void;
  /**
   * A re-plot found no fuel-safe neutron way from here and kept the route: the HUD says to scoop a star; cleared by
   * the next route, re-plot or stop reached.
   */
  setNoFuelWay(on: boolean): void;
  /**
   * The stop reached last, the one after, whether the ship is in that stop's system, and whether the HUD says to scoop
   * ({@link setNoFuelWay}); null with no route.
   */
  position(here: Here): { at: number; hop: LiveHop; next: LiveHop | null; onStop: boolean; noFuelWay?: boolean } | null;
  /** Bumped with every new route, for the galaxy map to draw the new one. */
  version(): number;
  /** Ends the route; `why` goes to the log (who stopped it). */
  stop(why?: string): void;
  active(): boolean;
  /** The route being flown, for the drawer to show and the map to draw again. */
  hops(): LiveHop[] | null;
  /** Copies the next stop again (F6). */
  copyNext(): string | null;
  /** An FSDJump landed here: copies the next stop when this is a stop of the route. */
  onJump(here: Here): string | null;
  view(here: Here): NeutronLiveDTO | null;
  /**
   * The game named a system's star class (FSDTarget when he targets it, StartJump when he jumps to it): when it is a
   * predicted neutron star ahead on the route, whether it is one. Not one: it joins the systems the route leaves out
   * ({@link notNeutron}) and the HUD says so until the next jump; the caller plans again. Null: no such stop, or one
   * already checked.
   */
  checkStar(system: { address: number | null; name: string | null }, starClass: string): { hop: LiveHop; neutron: boolean } | null;
  /** He says a predicted stop ahead is not a neutron star (the drawer's ✗): as {@link checkStar} with no class. */
  flagWrong(address: number): LiveHop | null;
  /** He says a predicted stop ahead is one (the drawer's ✓): checked, so the HUD stops giving its chance. */
  confirm(address: number): LiveHop | null;
  /** The systems found not to be neutron stars on this route (addresses as text): a re-plot leaves them out. */
  notNeutron(): string[];
  /** The predicted stops found to be neutron stars, by the game or by him (addresses, else names, as text). */
  checked(): string[];
  /**
   * The range the route goes by from now on (ly): the ship's, when it fell under the one planned (neutronJumpGuard.ts).
   * A re-plot from here takes it.
   */
  setRange(rangeLy: number): void;
  /**
   * The game plotted more jumps to the next stop than the plan has for it (neutronJumpGuard.ts): on the HUD until the
   * next jump, a new route or a plot that fits. Null clears it.
   */
  setPlotCheck(check: PlotCheck | null): void;
}

/** The game's plot to the next stop against the plan's jumps for it. */
export interface PlotCheck {
  name: string;
  game: number;
  planned: number;
}

export type Here = { name: string | null; pos: { x: number; y: number; z: number } | null };

function parseTargets(raw: unknown): LivePlan["targets"] {
  if (!Array.isArray(raw)) return [];
  const out: LivePlan["targets"] = [];
  const ok = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  for (const r of raw.slice(0, 20) as Record<string, unknown>[]) {
    if (!r || !ok(r.x) || !ok(r.y) || !ok(r.z)) continue;
    out.push({
      name: String(r.name ?? "Stop").slice(0, 80),
      x: r.x as number,
      y: r.y as number,
      z: r.z as number,
    });
  }
  return out;
}

/** A plan a client sent: its destinations and range; null when it is not one. */
export function parseLivePlan(raw: unknown): LivePlan | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return null;
  const targets = parseTargets(r.targets);
  const rangeLy = typeof r.rangeLy === "number" && r.rangeLy >= 5 && r.rangeLy <= 500 ? r.rangeLy : null;
  const boost = r.boost === 4 || r.boost === 6 ? r.boost : undefined;
  const reserve = typeof r.reserve === "number" && r.reserve > 0 && r.reserve <= 0.5 ? r.reserve : undefined;
  const p = r.predicted as { minChance?: unknown } | null | undefined;
  const minChance =
    p && typeof p === "object" && typeof p.minChance === "number" && p.minChance >= 0.5 && p.minChance <= 0.99
      ? p.minChance
      : null;
  const exclude = Array.isArray(r.exclude)
    ? r.exclude.filter((k): k is string => typeof k === "string" && /^\d{1,20}$/.test(k)).slice(0, 500)
    : [];
  return targets.length && rangeLy
    ? {
        targets,
        rangeLy,
        useJumponium: r.useJumponium === true,
        ...(r.halfTank === true ? { halfTank: true } : {}),
        ...(boost ? { boost } : {}),
        ...(reserve ? { reserve } : {}),
        ...(minChance != null ? { predicted: { minChance } } : {}),
        ...(exclude.length ? { exclude } : {}),
      }
    : null;
}

const MAX_HOPS = 5000;
/** Stops come from the neutron index at 1/32 ly; a system's StarPos is exact to 1/32 too. */
const SAME_PLACE_LY = 0.1;

const sameSystem = (h: LiveHop, here: Here): boolean => {
  if (here.name && h.name.toLowerCase() === here.name.toLowerCase()) return true;
  const p = here.pos;
  return (
    !!p &&
    Math.abs(p.x - h.x) < SAME_PLACE_LY &&
    Math.abs(p.y - h.y) < SAME_PLACE_LY &&
    Math.abs(p.z - h.z) < SAME_PLACE_LY
  );
};

function parseInject(v: unknown): LiveHop["inject"] {
  const o = v as { tier?: unknown; count?: unknown } | null;
  if (!o || typeof o !== "object") return null;
  const tier = o.tier === "basic" || o.tier === "standard" || o.tier === "premium" ? o.tier : null;
  const count = typeof o.count === "number" && Number.isFinite(o.count) ? Math.round(o.count) : 0;
  return tier && count >= 1 && count <= 99 ? { tier, count } : null;
}

function parseSecond(raw: unknown): Pick<LiveHop, "second"> {
  const { ls, body } = (raw ?? {}) as { ls?: unknown; body?: unknown };
  if (typeof ls !== "number" || !(ls >= 0) || !Number.isFinite(ls) || typeof body !== "string" || !body.trim()) return {};
  return { second: { ls, body: body.trim().slice(0, 8) } };
}

/** A stretch's stars: all of them, or none. */
function parseWay(raw: unknown, jumps: number): Pick<LiveHop, "way"> {
  if (!Array.isArray(raw) || !raw.length || raw.length !== jumps - 1) return {};
  const way: BetweenStopDTO[] = [];
  for (const r of raw as Partial<Record<keyof BetweenStopDTO, unknown>>[]) {
    const [x, y, z, ly] = [r?.x, r?.y, r?.z, r?.ly];
    if (typeof r?.name !== "string" || !r.name.trim() || ![x, y, z, ly].every((v) => typeof v === "number" && Number.isFinite(v))) return {};
    way.push({ name: r.name.trim().slice(0, 80), x: x as number, y: y as number, z: z as number, ly: ly as number });
  }
  return { way };
}

function parseFuelT(raw: unknown): Pick<LiveHop, "fuelT"> {
  const { left, used, jump } = (raw ?? {}) as Record<keyof HopFuelT, unknown>;
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  return ok(left) && ok(used) && ok(jump) ? { fuelT: { left, used, jump } } : {};
}

/** The stops a client sent, checked; null when they are not a route. */
export function parseLiveHops(raw: unknown): LiveHop[] | null {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_HOPS) return null;
  const out: LiveHop[] = [];
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r !== "object") return null;
    const x = num(r.x);
    const y = num(r.y);
    const z = num(r.z);
    const name = typeof r.name === "string" ? r.name.trim().slice(0, 80) : "";
    if (x == null || y == null || z == null || !name) return null;
    const kind = r.kind === "start" || r.kind === "neutron" || r.kind === "waypoint" ? r.kind : "waypoint";
    const fuelArrive = num(r.fuelArrive);
    const fuelLeave = num(r.fuelLeave);
    const jumpsLeft = num(r.jumpsLeft);
    const fsdHealth = num(r.fsdHealth);
    const address = num(r.address);
    const chance = num(r.chance);
    const rangeLy = num(r.rangeLy);
    const jumps = Math.max(0, Math.round(num(r.jumps) ?? 0));
    out.push({
      name,
      x,
      y,
      z,
      kind,
      jumps,
      boosted: num(r.boosted) ? 1 : 0,
      refuel: r.refuel === true,
      ...(r.refuelHalf === true ? { refuelHalf: true } : {}),
      scoopLs: num(r.scoopLs),
      scoopOnWay: r.scoopOnWay === true,
      inject: parseInject(r.inject),
      ...(fuelArrive != null && fuelArrive >= 0 && fuelLeave != null && fuelLeave >= 0 ? { fuelArrive, fuelLeave } : {}),
      ...(rangeLy != null && rangeLy >= 1 && rangeLy <= 500 ? { rangeLy } : {}),
      ...(jumpsLeft != null && jumpsLeft >= 0 ? { jumpsLeft } : {}),
      ...(fsdHealth != null && fsdHealth >= 0 && fsdHealth <= 1 ? { fsdHealth } : {}),
      ...(address != null && Number.isSafeInteger(address) && address > 0 ? { address } : {}),
      ...(chance != null && chance > 0 && chance < 1 && kind === "neutron" ? { chance } : {}),
      ...(r.routeOnly === true ? { routeOnly: true } : {}),
      ...parseSecond(r.second),
      ...parseFuelT(r.fuelT),
      ...parseWay(r.way, jumps),
    });
  }
  return out;
}

/** The route log's size before its older half is dropped. */
const LOG_MAX_BYTES = 256 * 1024;

/** The route log (`edexo-neutron-live.log` beside the route): a UTC time and a line, its newer half kept past 256 KB. */
export function neutronLiveLogger(file: string, now: () => Date = () => new Date()): (line: string) => void {
  return (line) => {
    appendFileSync(file, `${now().toISOString()} ${line.replace(/[\r\n]+/g, " ")}\n`, "utf8");
    if (statSync(file).size > LOG_MAX_BYTES) {
      const text = readFileSync(file, "utf8");
      const cut = text.indexOf("\n", text.length / 2);
      writeFileAtomic(file, text.slice(cut + 1), "utf8");
    }
  };
}

export function createNeutronLive(opts: {
  filePath: string | null;
  deliver: (name: string) => void;
  /** Called when a route starts: the boxel run ends (one owner of the clipboard). */
  onStart?: () => void;
  /** The last stop reached: what the route put on the HUD goes, as with Stop. */
  onDone?: () => void;
  now?: () => string;
  /** Where the commander's carrier is, for a carrier route's view (plan 1.3.6). */
  carrierHere?: () => Here;
  /**
   * One line per change of the route being flown: started, re-plotted, a stop reached, arrived, stopped and by whom,
   * read at start-up (owner 2026-12-04: a route vanished at a middle stop with nothing to say why).
   */
  log?: (line: string) => void;
}): NeutronLive {
  const now = opts.now ?? (() => new Date().toISOString());
  const log = (line: string) => {
    try {
      opts.log?.(line);
    } catch {
      /* a log that cannot be written changes nothing */
    }
  };
  let st = load(opts.filePath);
  if (opts.filePath && existsSync(opts.filePath))
    log(st ? `read at start-up: ${st.hops.length} hops, at stop ${st.at} (${st.hops[st.at]?.name ?? "?"})` : "the route's file could not be read at start-up");
  const where = () => (st ? `stop ${st.at}/${st.hops.length - 1} (${st.hops[st.at]?.name ?? "?"})` : "no route");
  let done: { destination: string; carrier?: boolean } | null = null;
  let replanning = false;
  let replanWhy: string | null = null;
  let noFuelWay = false;
  let version = 1;
  // The last predicted stop found not to be a neutron star: on the HUD until the next jump.
  let notice: { name: string; starClass: string | null } | null = null;
  // The game's plot to the next stop needs more jumps than planned: on the HUD until the next jump.
  let plotCheck: PlotCheck | null = null;

  const persist = (): void => {
    if (!opts.filePath) return;
    try {
      if (!st) {
        if (existsSync(opts.filePath)) unlinkSync(opts.filePath);
        return;
      }
      writeFileAtomic(opts.filePath, `${JSON.stringify({ formatVersion: 1, ...st })}\n`, "utf8");
    } catch {
      /* kept in memory; the next change tries again */
    }
  };

  const copyNext = (): string | null => {
    const next = st?.hops[st.at + 1];
    if (!next) return null;
    opts.deliver(next.name);
    return next.name;
  };

  return {
    start(hops, here, plan, follow) {
      opts.onStart?.();
      done = null;
      /*
        Where the ship is on the route: the first stop it is in (a re-plan from mid-route), else the start. The first:
        a route that comes back through its start later began at the last one and skipped every stop before it (review
        2026-11-10 B12).
      */
      let at = 0;
      for (let i = 0; i <= hops.length - 2; i++)
        if (sameSystem(hops[i]!, here)) {
          at = i;
          break;
        }
      // The same system again right after it is no stop to fly to: the ship is there.
      while (at < hops.length - 2 && sameSystem(hops[at + 1]!, here)) at++;
      st = {
        hops,
        at,
        startedAt: now(),
        plan: plan ?? null,
        ...(follow === "carrier" ? { follow: "carrier" as const } : {}),
        // Marked not neutron stars before flying: left out of every re-plot from the start.
        ...(plan?.exclude?.length ? { notNeutron: [...plan.exclude] } : {}),
      };
      // A re-plot of the route before is not this route's: it neither shows nor lands here (version below).
      replanning = false;
      replanWhy = null;
      noFuelWay = false;
      notice = null;
      plotCheck = null;
      version++;
      persist();
      log(`started: ${hops.length} hops, ${hops[0]?.name ?? "?"} to ${hops[hops.length - 1]?.name ?? "?"}, at stop ${at}${follow === "carrier" ? ", carrier" : ""}`);
      return copyNext();
    },
    remaining() {
      if (!st?.plan) return null;
      // Each destination ends a leg with a "waypoint" hop; those at or before the stop reached are behind.
      const passed = st.hops.slice(1, st.at + 1).filter((h) => h.kind === "waypoint").length;
      const targets = st.plan.targets.slice(passed);
      return targets.length
        ? {
            targets,
            rangeLy: st.plan.rangeLy,
            useJumponium: st.plan.useJumponium === true,
            ...(st.plan.halfTank ? { halfTank: true } : {}),
            ...(st.plan.boost ? { boost: st.plan.boost } : {}),
            ...(st.plan.reserve ? { reserve: st.plan.reserve } : {}),
            ...(st.plan.predicted ? { predicted: st.plan.predicted } : {}),
          }
        : null;
    },
    checkStar(system, starClass) {
      if (!st) return null;
      const address = system.address != null ? String(system.address) : null;
      const name = system.name?.toLowerCase() ?? null;
      const i = st.hops.findIndex(
        (h, k) =>
          k > st!.at &&
          h.chance != null &&
          ((address != null && h.address != null && String(h.address) === address) || (name != null && h.name.toLowerCase() === name)),
      );
      if (i < 0) return null;
      const hop = st.hops[i]!;
      const key = String(hop.address ?? hop.name);
      if (st.checked?.includes(key) || st.notNeutron?.includes(key)) return null;
      const neutron = starClass === "N";
      if (neutron) st.checked = [...(st.checked ?? []), key];
      else {
        st.notNeutron = [...(st.notNeutron ?? []), key];
        notice = { name: hop.name, starClass: starClass || null };
      }
      persist();
      return { hop, neutron };
    },
    flagWrong(address) {
      if (!st) return null;
      const i = st.hops.findIndex((h, k) => k > st!.at && h.chance != null && h.address === address);
      if (i < 0) return null;
      const hop = st.hops[i]!;
      const key = String(address);
      if (!st.notNeutron?.includes(key)) st.notNeutron = [...(st.notNeutron ?? []), key];
      notice = { name: hop.name, starClass: null };
      persist();
      return hop;
    },
    confirm(address) {
      if (!st) return null;
      const key = String(address);
      // A ✓ undoes an earlier ✗ (a misclick): the next re-plots may use it again (review R13).
      if (st.notNeutron?.includes(key)) {
        st.notNeutron = st.notNeutron.filter((k) => k !== key);
        persist();
      }
      const i = st.hops.findIndex((h, k) => k > st!.at && h.chance != null && h.address === address);
      if (i < 0) return null;
      if (!st.checked?.includes(key)) st.checked = [...(st.checked ?? []), key];
      persist();
      return st.hops[i]!;
    },
    setRange(rangeLy) {
      if (!st?.plan || !(rangeLy >= 5 && rangeLy <= 500)) return;
      st.plan = { ...st.plan, rangeLy };
      persist();
    },
    setPlotCheck(check) {
      plotCheck = check && st ? { ...check } : null;
    },
    notNeutron: () => [...(st?.notNeutron ?? [])],
    checked: () => [...(st?.checked ?? [])],
    offRoute(here) {
      if (!st || !here.pos || replanning) return false;
      const cur = st.hops[st.at]!;
      const next = st.hops[st.at + 1];
      if (!next || sameSystem(cur, here)) return false;
      const r = st.plan?.rangeLy ?? 50;
      return distToSegment(here.pos, cur, next) > Math.max(2 * r, 100);
    },
    replace(hops, targets) {
      if (!st) return null;
      const was = st.hops[st.at + 1]?.name ?? null;
      st = { ...st, hops, at: 0, plan: st.plan ? { ...st.plan, targets } : null };
      noFuelWay = false;
      plotCheck = null;
      version++;
      persist();
      log(`re-plotted: ${hops.length} hops from ${hops[0]?.name ?? "?"} to ${hops[hops.length - 1]?.name ?? "?"}`);
      const next = hops[1]?.name ?? null;
      return next != null && next === was ? next : copyNext();
    },
    setReplanning(on, why = null) {
      replanning = on;
      replanWhy = on ? why : null;
    },
    setNoFuelWay(on) {
      noFuelWay = on && st != null;
    },
    position(here) {
      if (!st) return null;
      const hop = st.hops[st.at]!;
      return { at: st.at, hop, next: st.hops[st.at + 1] ?? null, onStop: sameSystem(hop, here), noFuelWay };
    },
    version: () => version,
    stop(why) {
      if (st) log(`stopped at ${where()}: ${why ?? "no reason given"}`);
      st = null;
      done = null;
      plotCheck = null;
      replanning = false;
      replanWhy = null;
      noFuelWay = false;
      version++;
      persist();
    },
    active: () => st != null,
    follows: () => (st ? (st.follow ?? "ship") : null),
    hops: () => st?.hops ?? null,
    copyNext,
    onJump(here) {
      done = null;
      notice = null;
      plotCheck = null;
      if (!st) return null;
      // The first stop after the one reached that this system is (a stop skipped by a longer plot still counts).
      let hit = -1;
      for (let i = st.at + 1; i < st.hops.length; i++)
        if (sameSystem(st.hops[i]!, here)) {
          hit = i;
          break;
        }
      if (hit < 0) return null;
      noFuelWay = false;
      if (hit === st.hops.length - 1) {
        done = { destination: st.hops[hit]!.name, ...(st.follow === "carrier" ? { carrier: true } : {}) };
        st = null;
        // A new version: the galaxy map clears the line (review 1.2.16: it stayed after arrival).
        version++;
        persist();
        log(`arrived: ${done.destination} (stop ${hit})`);
        opts.onDone?.();
        return null;
      }
      st.at = hit;
      persist();
      log(`reached ${where()}`);
      return copyNext();
    },
    view(shipHere) {
      const carrier = st?.follow === "carrier" || (!st && done?.carrier === true);
      const here = carrier ? (opts.carrierHere?.() ?? shipHere) : shipHere;
      if (!st) {
        if (!done) return null;
        return {
          at: 0,
          total: 0,
          next: null,
          nextJumps: 0,
          nextBoosted: false,
          onStop: true,
          refuelHere: false,
          refuelHalf: false,
          scoopLs: null,
          superchargeHere: false,
          scoopOnWay: false,
          nextInject: null,
          done: true,
          replanning: false,
          destination: done.destination,
          ...(carrier ? { carrier: true } : {}),
        };
      }
      const cur = st.hops[st.at]!;
      const next = st.hops[st.at + 1] ?? null;
      const onStop = sameSystem(cur, here);
      // A predicted next stop not yet checked: how likely it is a neutron star.
      const unchecked = next?.chance != null && !st.checked?.includes(String(next.address ?? next.name));
      return {
        at: st.at,
        total: st.hops.length - 1,
        next: next?.name ?? null,
        ...(unchecked ? { nextChance: next!.chance } : {}),
        ...(notice ? { notNeutron: notice } : {}),
        ...(plotCheck ? { plotTooLong: plotCheck } : {}),
        nextJumps: next?.jumps ?? 0,
        nextBoosted: !!next?.boosted,
        nextInject: next?.inject ?? null,
        onStop,
        refuelHere: onStop && cur.refuel,
        refuelHalf: onStop && cur.refuel && cur.refuelHalf === true,
        scoopLs: onStop && cur.refuel ? cur.scoopLs : null,
        superchargeHere: onStop && !!next?.boosted,
        ...(onStop && next?.boosted && cur.second ? { superchargeAt: cur.second } : {}),
        scoopOnWay: !!next?.scoopOnWay,
        done: false,
        replanning,
        ...(replanning && replanWhy ? { replanWhy } : {}),
        ...(noFuelWay && !replanning ? { noFuelWay: true } : {}),
        destination: st.hops[st.hops.length - 1]!.name,
        ...(carrier ? { carrier: true } : {}),
        ...(!carrier && !st.hops.some((h) => h.kind === "neutron") ? { noNeutrons: true } : {}),
        progress: routeProgress(st.hops, st.at),
      };
    },
  };
}

/** A list of system keys (addresses or names) from the file, checked. */
const keys = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((k): k is string => typeof k === "string").slice(0, 500) : undefined;

function load(filePath: string | null): {
  hops: LiveHop[];
  at: number;
  startedAt: string;
  plan: LivePlan | null;
  follow?: "carrier";
  /** Predicted stops found not to be neutron stars, and the ones found to be (system address, else name). */
  notNeutron?: string[];
  checked?: string[];
} | null {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as {
      hops?: unknown;
      at?: unknown;
      startedAt?: unknown;
      plan?: unknown;
      follow?: unknown;
      notNeutron?: unknown;
      checked?: unknown;
    };
    const hops = parseLiveHops(raw.hops);
    if (!hops) return null;
    const at =
      typeof raw.at === "number" && Number.isInteger(raw.at)
        ? Math.max(0, Math.min(hops.length - 2, raw.at))
        : 0;
    return {
      hops,
      at,
      startedAt: typeof raw.startedAt === "string" ? raw.startedAt : "",
      plan: parseLivePlan(raw.plan),
      ...(raw.follow === "carrier" ? { follow: "carrier" as const } : {}),
      ...(keys(raw.notNeutron)?.length ? { notNeutron: keys(raw.notNeutron) } : {}),
      ...(keys(raw.checked)?.length ? { checked: keys(raw.checked) } : {}),
    };
  } catch {
    return null;
  }
}
