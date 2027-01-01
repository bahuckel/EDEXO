import { Fragment, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { FlaskConical, Zap } from "lucide-react";
import type { HudSnapshot } from "../types";
import { api, esc } from "../core";
import { pref } from "../theme";
import { FuelPump, Head, type HudSection } from "../parts";
import type { BoxelHeliumDTO } from "@shared/dto/expedition";
import { heliumShort } from "@shared/heliumWords";
import { liveProgressShort } from "@shared/routeProgress";
import { fsdPercent } from "@shared/fsdWear";
import { isGiantStarType, starTypeLabel, starTypeShort } from "@shared/starTypeNames";
import { scoopableStarType } from "@shared/stellarScoop";
import type { NextJumpDiceCell, NextJumpDiceDTO } from "@shared/nextJumpDice";

/* ============================================================== Next jump ==================== */
/*
  StarClass from `StartJump`. Scoopable main-sequence classes are the game's KGBFOAM rule; the
  rest earns a yellow triangle (no fuel there), a black hole a red one, a neutron star a blue one
  for those who boost. Everything else the journal can write (white dwarfs, T Tauri, Herbig,
  Wolf-Rayet, carbon stars) is simply "not scoopable".
*/
export function starKind(cls: string | null | undefined): { kind: string; label: string; note: string } {
  const c = String(cls || "").toUpperCase();
  if (!c) return { kind: "unknown", label: "?", note: "Star class unknown" };
  if (c === "H" || c === "SUPERMASSIVEBLACKHOLE")
    return {
      kind: "hole",
      label: c === "H" ? "Black hole" : "Supermassive black hole",
      note: "Black hole — no scoop, drop out early",
    };
  if (c === "N") return { kind: "neutron", label: "Neutron star", note: "Neutron star — jet cone boost, no scoop" };
  // Giants and supergiants scoop like their letter (shared/stellarScoop.ts scoopableStarType); named in words.
  const raw = String(cls);
  if (isGiantStarType(raw) && scoopableStarType(raw)) return { kind: "scoop", label: starTypeLabel(raw), note: "Scoopable" };
  if (/^[KGBFOAM]$/.test(c)) return { kind: "scoop", label: c + " class", note: "Scoopable" };
  return { kind: "noscoop", label: isGiantStarType(raw) ? starTypeLabel(raw) : c, note: "Not scoopable" };
}

type JumpTarget = NonNullable<HudSnapshot["jumpTarget"]> & {
  source?: string;
  discoveredByYou?: boolean;
  likelyFirstFootfall?: boolean | null;
  firstFootfallBy?: "edexo-api" | "edsm" | "journal" | null;
};

/** Who answered a first-footfall verdict, as the HUD writes it (owner 2026-12-12). */
export function footfallByName(by: "edexo-api" | "edsm" | "journal" | null | undefined): string | null {
  return by === "edexo-api" ? "EDEXO-API" : by === "edsm" ? "EDSM" : by === "journal" ? "your journals" : null;
}

/*
  Who has been to the system ahead (owner, 2026-10-06; it read "nobody has been here"): Undiscovered in
  light green, Discovered in dark orange-red, Discovered by you in blue, each with a shadow so it reads
  on a green-tinted custom HUD. Undiscovered / Discovered come from EDEXO-API while it is online, else EDSM (server/firstFootfallLookup.ts:
  no answer yet shows nothing); "by you" from the commander's journals. Only before arriving.
*/
function Discovered({ jt }: { jt: JumpTarget | null }) {
  let label: string | null = null;
  let kind = "";
  // Who answered (owner 2026-12-12): EDEXO-API or EDSM after Undiscovered / Discovered; "by you" needs no source.
  const by = footfallByName(jt?.firstFootfallBy);
  if (jt && jt.starSystem && !jt.arrived) {
    if (jt.discoveredByYou) {
      label = "Discovered by you";
      kind = "you";
    } else if (jt.likelyFirstFootfall === true) {
      label = "Undiscovered";
      kind = "new";
    } else if (jt.likelyFirstFootfall === false) {
      label = "Discovered";
      kind = "known";
    }
  }
  const from = label && kind !== "you" && by ? by : null;
  return (
    <div
      className={"jump__disc" + (kind ? " jump__disc--" + kind : "")}
      data-f="disc"
      hidden={!label}
      title={from ? `${label}: answered by ${from}` : undefined}
    >
      {label || ""}
      {from ? <span className="jump__disc-by"> · {from}</span> : null}
    </div>
  );
}

/*
  The plotted route is flown to its end. Not between two stops of a neutron route: each is plotted on its own, and the
  line below the card names the next. A boxel run has no end of its own: every system plotted in it is a destination.
*/
function atDestination(d: HudSnapshot): boolean {
  const jt = d.jumpTarget;
  if (!jt?.arrived || !jt.destination) return false;
  return !d.neutronLive || !!d.neutronLive.done;
}

/*
  "Next boxel" (plan 2.7, 2026-10-11): the expedition planner's best boxel within 500 ly by first-footfall
  credits per jump, one line under the jump. Off unless chosen in the launcher (edexoHudNextBoxel), like the
  credit line. Asked once per system the ship is in, with light=1: it never makes the server load the galaxy
  index for a HUD line. A failed ask (no position yet, a server error) is asked again after half a minute.
*/
type Boxel = { name: string; distanceLy: number; evPerJump: number };
const nextBoxel: { key: string | null; boxel: Boxel | null; failedAt: number } = { key: null, boxel: null, failedAt: 0 };
const boxelListeners = new Set<() => void>();
let boxelRev = 0;
function askNextBoxel(key: string): void {
  const retry = nextBoxel.failedAt && Date.now() - nextBoxel.failedAt > 30000;
  if (!key || (key === nextBoxel.key && !retry)) return;
  nextBoxel.key = key;
  nextBoxel.failedAt = 0;
  const changed = () => {
    boxelRev++;
    for (const l of boxelListeners) l();
  };
  // As the dice (review 2026-12-11 H3): a failure counts only for the system still asked, and wakes the line later.
  const failed = () => {
    if (nextBoxel.key !== key) return;
    nextBoxel.failedAt = Date.now();
    setTimeout(changed, 30_500);
  };
  fetch(api("/api/expedition/field?radius=500&limit=1&light=1"), { cache: "no-store" })
    .then((r) => {
      if (!r.ok) failed();
      return r.ok ? (r.json() as Promise<{ boxels?: { name?: string; code?: string; distanceLy: number; evPerJump: number }[] }>) : null;
    })
    .then((j) => {
      if (nextBoxel.key !== key) return;
      const b = j && j.boxels && j.boxels[0];
      nextBoxel.boxel = b ? { name: b.name || b.code + " boxel", distanceLy: b.distanceLy, evPerJump: b.evPerJump } : null;
      changed();
    })
    .catch(failed);
}
const millions = (v: number) =>
  v >= 1e9 ? (v / 1e9).toFixed(1) + " B" : v >= 1e6 ? (v / 1e6).toFixed(1) + " M" : Math.round(v / 1e3) + " k";

function NextBoxel({ d }: { d: HudSnapshot }) {
  useSyncExternalStore(
    (l) => {
      boxelListeners.add(l);
      return () => boxelListeners.delete(l);
    },
    () => boxelRev,
  );
  const on = pref("edexoHudNextBoxel", "0") === "1";
  const key = d.currentSystemAddress != null ? String(d.currentSystemAddress) : "";
  useLayoutEffect(() => {
    if (on) askNextBoxel(key);
  });
  const b = on ? nextBoxel.boxel : null;
  return (
    <div className="jump__boxel" data-f="boxel" hidden={!b}>
      {b ? (
        <>
          <span className="jump__boxel-k">Next boxel</span> {b.name}{" "}
          <span className="jump__boxel-v">
            {Math.round(b.distanceLy)} ly · {millions(b.evPerJump)}/jump
          </span>
        </>
      ) : null}
    </div>
  );
}

/*
  The hunt (owner 2026-11-24, plan-1.4.0 §6.2: "the same list on the 3D map and the HUD"): the last whole-galaxy hunt
  started in the galaxy map's Expedition drawer, its best boxel from where the ship is now (/api/expedition/hunt).
  Shown only once a hunt was run; asked once per system and every 30 seconds, so a new or stopped hunt shows without
  a jump (owner 2026-12-04: the line stayed after the plan was cleared).
*/
type Hunt = {
  label: string;
  boxel: { name: string; distanceLy: number; matches: number; spansh?: { known: number; found?: number }; helium?: BoxelHeliumDTO } | null;
  /** The drawer's "Known bodies" answer (2026-12-13): its best body from where the ship is now. */
  body?: { name: string; system: string; distanceLy: number; valueCr: number; footfall: "open" | "unknown" } | null;
};
/** "94.9 M" / "850 k" credits. */
const crWords = (cr: number) => (cr >= 1e6 ? `${(cr / 1e6).toFixed(1)} M` : `${Math.round(cr / 1e3)} k`);
const HUNT_EVERY_MS = 30_000;
const hunt: { key: string | null; at: number; value: Hunt | null } = { key: null, at: 0, value: null };
const huntListeners = new Set<() => void>();
let huntRev = 0;
/**
 * Asks again for a new system, or when the snapshot's hunt revision moved (started or stopped: owner 2026-12-04, the
 * line stayed after "Stop the HUD hunt"), or after HUNT_EVERY_MS (a second of slack, so a timer tick is never
 * skipped by a few milliseconds).
 */
function askHunt(system: string, rev: number): void {
  const key = `${system}|${rev}`;
  if (!system || (key === hunt.key && Date.now() - hunt.at < HUNT_EVERY_MS - 1_000)) return;
  hunt.key = key;
  hunt.at = Date.now();
  fetch(api("/api/expedition/hunt"), { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<{ hunt?: Hunt | null }>) : null))
    .then((j) => {
      hunt.value = j?.hunt ?? null;
      huntRev++;
      for (const l of huntListeners) l();
    })
    .catch(() => undefined);
}

function NextHunt({ d }: { d: HudSnapshot }) {
  useSyncExternalStore(
    (l) => {
      huntListeners.add(l);
      return () => huntListeners.delete(l);
    },
    () => huntRev,
  );
  const key = d.currentSystemAddress != null ? String(d.currentSystemAddress) : "";
  const rev = d.huntRev ?? 0;
  useLayoutEffect(() => {
    askHunt(key, rev);
  });
  // A HUD that is not redrawn (nothing new in the journal) still asks again now and then.
  useEffect(() => {
    const t = setInterval(() => askHunt(key, rev), HUNT_EVERY_MS);
    return () => clearInterval(t);
  }, [key, rev]);
  const h = hunt.value;
  const b = h?.boxel ?? null;
  const k = h?.body ?? null;
  return (
    <div className="jump__boxel" data-f="hunt" hidden={!b && !k}>
      {h && k ? (
        <>
          <span className="jump__boxel-k">Hunt</span> {k.name}{" "}
          <span className="jump__boxel-v">
            {k.distanceLy < 0.5 ? "here" : `${Math.round(k.distanceLy).toLocaleString("en-US")} ly`} ·{" "}
            {k.footfall === "open" ? `${crWords(k.valueCr)} CR ${h.label}` : `≈${crWords(k.valueCr)} CR · walked on: unknown`}
          </span>
        </>
      ) : h && b ? (
        <>
          <span className="jump__boxel-k">Hunt</span> {b.name}{" "}
          <span className="jump__boxel-v">
            {Math.round(b.distanceLy).toLocaleString("en-US")} ly ·{" "}
            {b.helium ? heliumShort(b.helium) : `≈${b.matches < 10 ? b.matches.toFixed(1) : Math.round(b.matches)} ${h.label}`}
            {b.spansh?.found ? ` · ${b.spansh.found} found` : ""}
          </span>
        </>
      ) : null}
    </div>
  );
}

/*
  Boxel scanning (owner, 2026-10-06): what the boxel run or the F6 / F8 / F9 keys put on the clipboard,
  since a key press in the game shows nothing else — paste it in the galaxy map.
*/
function BoxelCopied({ d }: { d: HudSnapshot }) {
  const c = d.boxelCopied as { name?: string; run?: boolean; source?: string } | null | undefined;
  return (
    <div className="jump__copied" data-f="copied" hidden={!c || !c.name}>
      {c && c.name ? (
        <>
          <span className="jump__copied-k">Copied</span> {c.name}
          {c.source === "neutron" ? (
            <>
              {" "}
              <span className="jump__copied-run">
                {d.neutronLive?.carrier
                  ? "· carrier route: paste it in the carrier's galaxy map"
                  : `· neutron route: ${reachText(d.neutronLive, c.name)}`}
              </span>
            </>
          ) : c.run ? (
            <>
              {" "}
              <span className="jump__copied-run">· boxel run</span>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/*
  The neutron route being flown (plan 8.5, server/neutronLive.ts): which stop of how many, what to do where the ship
  is — scoop the system's own star, supercharge — and the stop after (on the clipboard). The game plots the normal
  jumps between two stops itself; "scoop on the way" when they are more than a tank.
*/
/*
  How to reach the route's next stop in the galaxy map (owner, 2026-12-04: "we need to SHOW the person that he needs to
  plot route instead of targeting, because right now its not clear at all"): more than one jump away (a first stop
  several normal jumps off, or past one supercharged jump) it must be plotted, or the game has nothing to fly; one jump
  away it is targeted, not plotted (the game can refuse a full-range plot on a part tank: Spansh's advice, 2026-10-28).
  The clipboard line said "target it, don't plot" for every stop, also for a first stop 5 jumps away (his Sirius →
  Nova Aquila No 3 with no charge).
*/
export function reachText(n: HudSnapshot["neutronLive"], name?: string): string {
  const jumps = n && !n.done && n.next && (name == null || n.next === name) ? n.nextJumps : 1;
  return jumps > 1 ? "plot a route to it (" + jumps + " jumps), don't just target it" : "target it, don't plot";
}

/* "Use Jumponium" (1.2.16): the FSD injections planned for the stretch to the next stop, one per normal jump. */
const INJECT_NAME: Record<string, string> = { basic: "Basic", standard: "Standard", premium: "Premium" };

/* Planned from what is aboard since 1.2.17; this still says so when the hold makes fewer (review 1.2.16). */
function injectStock(d: HudSnapshot, inj: { tier: string; count: number }): string {
  const j = d.jumponium;
  if (!j || !j.known || !j.tiers) return "";
  const t = j.tiers.filter((x) => x.tier === inj.tier)[0];
  return t && t.count < inj.count ? " (you can make " + t.count + ")" : "";
}

function NeutronLive({ d }: { d: HudSnapshot }) {
  const n = d.neutronLive;
  if (!n)
    return <div className="jump__neutron" data-f="neutron" hidden />;
  if (n.done)
    return (
      <div className="jump__neutron" data-f="neutron">
        <span className="jump__neutron-k">{n.carrier ? "Carrier route" : "Route"}</span> done · {n.destination}
      </div>
    );
  if (n.replanning)
    return (
      <div className="jump__neutron" data-f="neutron">
        <span className="jump__neutron-k">Neutron</span> {n.replanWhy ?? "off the route"} · re-plotting from here…
      </div>
    );
  const todo: ReactNode[] = [];
  // A predicted neutron stop the game showed is not one (owner, 2026-11-29): said until the next jump.
  if (n.notNeutron)
    todo.push(
      <span key="notneutron" className="jump__neutron-do jump__neutron-do--warn">
        {n.notNeutron.name}{" "}
        {n.notNeutron.starClass ? "is not a neutron star (class " + starTypeShort(n.notNeutron.starClass) + ")" : "flagged as not a neutron star"}
        : re-plotted without it
      </span>,
    );
  // The game's plot to the next stop takes more jumps than the plan has (owner, 2026-11-30: a "lock"): until the next jump.
  if (n.plotTooLong)
    todo.push(
      <span key="plotlong" className="jump__neutron-do jump__neutron-do--warn">
        The game plots {n.plotTooLong.game} jumps to {n.plotTooLong.name}, the plan {n.plotTooLong.planned}: set routes to
        Fastest, or check your jump range
      </span>,
    );
  // A re-plot found no fuel-safe neutron way from here (a refuel missed): the route stays until the tank is fuller.
  if (n.noFuelWay)
    todo.push(
      <span key="nofuel" className="jump__neutron-do jump__neutron-do--fuel">
        <FuelPump level="red" />
        Too little fuel for a neutron way from here: scoop a star nearby, the route re-plots after
      </span>,
    );
  if (n.refuelHere)
    todo.push(
      <span key="fuel" className="jump__neutron-do jump__neutron-do--fuel">
        <FuelPump level="yellow" />
        {n.refuelHalf ? "Scoop to half a tank here" : "Scoop here"}
        {n.scoopLs != null ? " (" + Math.round(n.scoopLs).toLocaleString("en-US") + " ls)" : ""}
      </span>,
    );
  // Not where the ship arrives: which star, and how far.
  const boostAt = n.superchargeAt ? "at star " + n.superchargeAt.body + " (" + Math.round(n.superchargeAt.ls) + " ls)" : "here";
  if (n.superchargeHere)
    todo.push(
      /*
        The next stop past one supercharged jump (owner, 2026-11-30: a 484 ly hop on ×4 could not be made by targeting
        it): after the supercharge the game must plot the normal jumps, so it is plotted, not targeted.
      */
      n.nextJumps > 1 ? (
        <span
          key="boost"
          className="jump__neutron-do jump__neutron-do--boost"
          title={"The next stop is past one supercharged jump: supercharge, then plot to it in the galaxy map; the game plans the " + (n.nextJumps - 1) + " normal jump" + (n.nextJumps === 2 ? "" : "s") + " after"}
        >
          <Zap className="jump__ico" aria-hidden="true" />
          {"Supercharge " + boostAt + ", then plot (" + n.nextJumps + " jumps)"}
        </span>
      ) : (
        <span
          key="boost"
          className="jump__neutron-do jump__neutron-do--boost"
          title="Then target the next stop in the galaxy map, don't plot to it: the game can refuse to plot a full-range jump on a part tank (Spansh's advice, 2026-10-28)"
        >
          <Zap className="jump__ico" aria-hidden="true" />
          {"Supercharge " + boostAt + ", then target (don't plot)"}
        </span>
      ),
    );
  // No supercharge here: still say how to reach the next stop, plotted or targeted (owner, 2026-12-04).
  if (!n.superchargeHere && n.next && !n.carrier)
    todo.push(
      n.nextJumps > 1 ? (
        <span
          key="reach"
          className="jump__neutron-do jump__neutron-do--plot"
          title={"The next stop is " + n.nextJumps + " jumps away: paste it in the galaxy map and click Plot route. Set target alone gives the game one jump, which cannot reach it."}
        >
          {"Plot route to it (" + n.nextJumps + " jumps), not Set target"}
        </span>
      ) : (
        <span
          key="reach"
          className="jump__neutron-do"
          title="The next stop is one jump away: target it in the galaxy map, don't plot to it (the game can refuse to plot a full-range jump on a part tank)"
        >
          Target it (one jump), don't plot
        </span>
      ),
    );
  return (
    <div className={"jump__neutron" + (todo.length ? " jump__neutron--act" : "")} data-f="neutron">
      <span className="jump__neutron-k">
        {/* A Spansh carrier route follows his carrier (plan 1.3.6): the next stop is for the carrier's map. */}
        {n.carrier ? "Carrier" : n.noNeutrons ? "Route" : "Neutron"} {liveProgressShort(n)}
      </span>{" "}
      {todo.map((t, i) => (
        <Fragment key={i}>
          {i ? " " : null}
          {t}
        </Fragment>
      ))}
      {todo.length ? " " : null}
      {n.next ? (
        <span className="jump__neutron-next">
          › {n.next}
          {n.nextChance != null ? (
            <span
              className="jump__neutron-predicted"
              title="A predicted neutron star nobody has logged. EDEXO checks it when you target it in the galaxy map, and plots again without it if it is not one."
            >
              {" · ≈ neutron " + Math.round(n.nextChance * 100) + " %"}
            </span>
          ) : null}
          {n.nextJumps > 1 ? " · " + n.nextJumps + " jumps" : ""}
          {n.scoopOnWay ? " · scoop on the way" : ""}
          {n.nextInject ? (
            <>
              {" · "}
              <FlaskConical className="jump__ico" aria-hidden="true" />
              {n.nextInject.count + " " + INJECT_NAME[n.nextInject.tier] + injectStock(d, n.nextInject)}
            </>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/*
  At a refuel stop of the route being flown (owner, 2026-10-29): the tank as a bar, green where the fuel takes the
  ship to the next refuel and every supercharge before it still reaches (server/neutronFuelWindow.ts), and the fuel
  aboard as it fills. On unless switched off in the launcher (edexoHudRefuelBar).
*/
const tons = (t: number) => (Math.round(t * 10) / 10).toLocaleString("en-US") + " t";

function RefuelBar({ d }: { d: HudSnapshot }) {
  const w = d.neutronLive?.refuelWindow;
  if (!w || pref("edexoHudRefuelBar", "1") !== "1") return <div className="jump__refuel" data-f="refuel" hidden />;
  const pct = (t: number) => Math.max(0, Math.min(100, (t / w.tankT) * 100));
  const fullOk = w.maxT >= w.tankT - 0.05;
  const now = w.nowT;
  const state = now == null ? "" : now < w.minT - 0.05 ? "low" : now > w.maxT + 0.05 ? "high" : "ok";
  const status =
    state === "low"
      ? tons(w.minT - now!) + " more"
      : state === "high"
        ? "over " + tons(w.maxT) + ": too heavy"
        : state === "ok"
          ? "enough"
          : "";
  const stops = w.toStop === 1 ? "the next stop" : "the next " + w.toStop + " stops";
  return (
    <div
      className="jump__refuel"
      data-f="refuel"
      title={
        "At least " +
        tons(w.minT) +
        " to reach " +
        stops +
        (fullOk ? "; a full tank is fine" : "; above " + tons(w.maxT) + " the ship is too heavy for a planned supercharge")
      }
    >
      <div className="jump__refuel-txt">
        {fullOk ? "Scoop to " + tons(w.minT) + " or more" : "Scoop to " + tons(w.minT) + " – " + tons(w.maxT)}
        {" of " + tons(w.tankT)}
        {status ? <span className={"jump__refuel-st jump__refuel-st--" + state}>{" · " + status}</span> : null}
      </div>
      <div className="jump__refuel-bar" aria-hidden="true">
        <span className="jump__refuel-zone" style={{ left: pct(w.minT) + "%", width: pct(w.maxT) - pct(w.minT) + "%" }} />
        {now != null ? <span className={"jump__refuel-fill jump__refuel-fill--" + state} style={{ width: pct(now) + "%" }} /> : null}
      </div>
    </div>
  );
}

/* An AFMU fitted (the Laboratory, 1.2.16): it repairs the FSD in flight; how many refills the hold makes. */
function afmuHint(d: HudSnapshot): string {
  const j = d.jumponium;
  if (!j || !j.afmu || !j.afmu.length) return "";
  let refills = 0;
  for (const t of j.afmTiers || []) refills += t.count || 0;
  return " (AFMU fitted" + (j.known ? " · " + refills + " refill" + (refills === 1 ? "" : "s") + " makeable" : "") + ")";
}

/*
  The FSD's health (plan 8.4): the last Loadout's, less the supercharges since. Under 80 % in red — further jumps
  before a repair are not recommended (owner, 2026-10-13); while a neutron route is flown, shown always.
*/
function FsdHealth({ d }: { d: HudSnapshot }) {
  const f = d.fsdHealth;
  if (!f || (!f.warn && !d.neutronLive)) return <div className="jump__fsd" data-f="fsd" hidden />;
  return (
    <div className={"jump__fsd" + (f.warn ? " jump__fsd--warn" : "")} data-f="fsd">
      <span className="jump__neutron-k">FSD</span> {(f.estimate ? "~" : "") + fsdPercent(f.health) + " %"}
      {f.warn ? " · repair before more supercharges" + afmuHint(d) : ""}
    </div>
  );
}

/*
  The route strip under the card (owner, 2026-09-13): the next hops as star-class letters in the
  KGBFOAM colours, a fuel pump on the star where the tank says to scoop — yellow to plan on it,
  red when skipping it means running dry. A pump and `+N` when that star is beyond the hops shown.

  An imperative island, like the radar: the strip is built, then hops are dropped off its end until it fits one
  row (owner, 2026-09-14), which needs the laid-out widths. React renders the element and nothing in it.
*/
export function fuelPumpHtml(level: string): string {
  return (
    '<svg class="hop__fuel hop__fuel--' +
    level +
    '" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v15M4 20h12M7 7h6v4H7zM15 10h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0v-7l-2.5-2.5"/></svg>'
  );
}
type Nav = NonNullable<NonNullable<HudSnapshot["liveShipFuelRange"]>["navRoute"]>;
type Hop = Nav["ahead"][number];

export function renderRouteStrip(d: HudSnapshot, el: HTMLElement): void {
  const nav = d.liveShipFuelRange && d.liveShipFuelRange.navRoute;
  const hops = nav && nav.ahead ? nav.ahead : [];
  if (!nav || !hops.length) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  /*
    The red pump that is not on a hop ahead goes first (owner, 2026-10-12: at the end of the line it
    "does not really show you where you should refuel"): on the star the ship is at when that is the
    last one the tank reaches, or "!" when no scoopable star is in reach at all.
  */
  let html = "";
  if (nav.refuelInHops === 0 && nav.refuelLevel !== "none") {
    html +=
      '<span class="hop hop--beyond hop--here' +
      // Red text only with the red pump (review 1.2.16: a yellow pump sat beside a red "here").
      (nav.refuelLevel === "red" ? " hop--dry" : "") +
      '" title="' +
      (nav.refuelLevel === "red"
        ? "Scoop here: past this star the tank runs dry with no star to scoop"
        : "Scoop here: the furthest scoopable star this tank reaches") +
      '">' +
      fuelPumpHtml(nav.refuelLevel) +
      'here</span><span class="hop__sep" aria-hidden="true">››</span>';
  } else if (nav.refuelInHops == null && nav.refuelLevel === "red") {
    html +=
      '<span class="hop hop--beyond hop--dry" title="No scoopable star within reach on this tank">' +
      fuelPumpHtml("red") +
      '!</span><span class="hop__sep" aria-hidden="true">››</span>';
  }
  for (let i = 0; i < hops.length; i++) {
    const h = hops[i]!;
    const k = starKind(h.starClass);
    /*
      The arrow's colour says what EDEXO-API (while it is online) or EDSM knows about the system it points at (owner, 2026-09-24):
      orange = someone has been there, electric blue = no record at all, grey = no answer.
      The arrow only — the hop keeps the star-class colour, which is the fuel question.
    */
    const ff = h.likelyFirstFootfall;
    const sepClass = ff === true ? " hop__sep--first" : ff === false ? "" : " hop__sep--unknown";
    const byName = footfallByName(h.firstFootfallBy);
    const sepTitle =
      ff == null && h.firstFootfallNote
        ? ' title="' + esc(h.firstFootfallNote) + '"'
        : ff != null && byName
          ? ' title="' + esc((ff ? "Nobody has been there" : "Someone has been there") + " (" + byName + ")") + '"'
          : "";
    html +=
      (i ? '<span class="hop__sep' + sepClass + '"' + sepTitle + ' aria-hidden="true">››</span>' : "") +
      '<span class="hop hop--' +
      k.kind +
      '" title="' +
      esc(h.starSystem + " — " + k.label + (ff === true ? " — nobody has been here" : "") + (ff != null && byName ? " (" + byName + ")" : "")) +
      '">' +
      esc(starTypeShort(h.starClass) || "?") +
      (h.refuel && h.refuel !== "none" ? fuelPumpHtml(h.refuel) : "") +
      "</span>";
  }
  if (nav.refuelInHops != null && nav.refuelInHops > hops.length && nav.refuelLevel !== "none") {
    html +=
      '<span class="hop__sep" aria-hidden="true">››</span><span class="hop hop--beyond" title="Scoop in ' +
      nav.refuelInHops +
      ' jumps">' +
      fuelPumpHtml(nav.refuelLevel) +
      "+" +
      (nav.refuelInHops - hops.length) +
      "</span>";
  }
  el.innerHTML = html;
  el.hidden = false;
  fitRouteStrip(el, hops);
}

/**
 * One row, no wrapping (owner, 2026-09-14): drop hops off the end until the strip fits its width. If the pump's
 * hop is cut, a "+N" with the pump takes the last place so the scoop is never lost. Writes back how many hops
 * survived (`data-shown` of `data-of`) — the row's own answer, which depends on the HUD's width and scale.
 */
export function fitRouteStrip(el: HTMLElement, hops: Hop[]): number {
  let pumpIdx = -1;
  for (let i = 0; i < hops.length; i++) if (hops[i]!.refuel && hops[i]!.refuel !== "none") pumpIdx = i;
  let guard = 0;
  let shown = el.querySelectorAll(".hop:not(.hop--beyond)").length;
  while (el.scrollWidth > el.clientWidth + 1 && guard++ < 60) {
    const kids = el.children;
    if (kids.length < 3) break;
    // remove the last hop and the separator before it
    el.removeChild(kids[kids.length - 1]!);
    if (el.lastElementChild && el.lastElementChild.classList.contains("hop__sep")) el.removeChild(el.lastElementChild);
    shown = el.querySelectorAll(".hop:not(.hop--beyond)").length;
    if (pumpIdx >= shown && !el.querySelector(".hop--beyond")) {
      const tail = document.createElement("span");
      tail.className = "hop hop--beyond";
      tail.title = "Scoop in " + (pumpIdx + 1) + " jumps";
      tail.innerHTML = fuelPumpHtml(hops[pumpIdx]!.refuel) + "+" + (pumpIdx + 1 - shown);
      const sep = document.createElement("span");
      sep.className = "hop__sep";
      sep.setAttribute("aria-hidden", "true");
      sep.textContent = "››";
      el.appendChild(sep);
      el.appendChild(tail);
    }
  }
  shown = el.querySelectorAll(".hop:not(.hop--beyond)").length;
  el.dataset.shown = String(shown);
  el.dataset.of = String(hops.length);
  /*
    The whole plot is rarely on screen. Saying which part of it this is costs nothing and stops the
    strip reading as the entire route when it is the first thirteen hops of forty.
  */
  el.title = shown >= hops.length ? shown + " jumps ahead" : shown + " of " + hops.length + " jumps ahead";
  return shown;
}

/*
  A route the game flies but did not save (owner, 2026-11-01: re-plotted without neutron jumps, NavRoute.json kept the
  old route): no stars to draw, so the jumps left from the game's FSDTarget, and how to get the strip back.
*/
function UnsavedRoute({ d }: { d: HudSnapshot }) {
  if (!d.navRouteUnsaved) return <div className="jump__unsaved" data-f="unsaved" hidden />;
  const n = d.remainingJumpsInRoute;
  return (
    <div className="jump__unsaved" data-f="unsaved" title="The game re-plotted the route without writing NavRoute.json, so its stars are not known">
      <span className="jump__neutron-k">Route</span> {n != null ? `${n} jump${n === 1 ? "" : "s"} left · ` : ""}
      not saved by the game: plot it again in the galaxy map to see its stars
    </div>
  );
}

/*
  Built and cut only when the hops, the look or the width changed (HUD review 2026-12-10, plan-1.4.6 §88a item 3): it was
  rebuilt on every render of the section, and each hop cut read the layout again (~25 forced layouts per snapshot on a
  long route). The width is watched on its own now: a resized window no longer redraws the sections (theme.ts quiet).
*/
function RouteStrip({ d }: { d: HudSnapshot }) {
  const el = useRef<HTMLDivElement>(null);
  const drawnKey = useRef("");
  const last = useRef(d);
  last.current = d;
  useLayoutEffect(() => {
    if (!el.current) return;
    const root = document.documentElement;
    const key = JSON.stringify(d.liveShipFuelRange?.navRoute ?? null) + "|" + root.className + "|" + root.style.fontSize;
    if (key === drawnKey.current) return;
    drawnKey.current = key;
    renderRouteStrip(d, el.current);
  });
  useEffect(() => {
    const node = el.current;
    if (!node || typeof ResizeObserver !== "function") return;
    let width = -1;
    const ro = new ResizeObserver(() => {
      const w = node.clientWidth;
      const was = width;
      width = w;
      // Shown or hidden is the build's own doing (it cut at the width it had); only a real width change cuts again.
      if (was <= 0 || w <= 0 || w === was) return;
      renderRouteStrip(last.current, node);
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return <div className="jump__route" data-f="route" hidden ref={el} />;
}

/*
  The next jump's dice: age, bodies, metallicity and birth mass of the system the Next jump section names, and its
  chances of biology, a valuable world and (where likely) Stratum Tectonicas (shared/systemHolds.ts), in a grid of two
  columns under the route line. Off unless chosen in the launcher (edexoHudNextDice).
  Asked once per system (server/nextJumpDice.ts: real values first, the dice where none), never per snapshot; a failed
  ask is asked again after half a minute.
*/
const nextDice: { key: string | null; name: string | null; value: NextJumpDiceDTO | null; failedAt: number } = {
  key: null,
  name: null,
  value: null,
  failedAt: 0,
};
const diceListeners = new Set<() => void>();
let diceRev = 0;
const diceChanged = () => {
  diceRev++;
  for (const l of diceListeners) l();
};
function askNextDice(key: string, name: string, address: number | null): void {
  const retry = nextDice.failedAt && Date.now() - nextDice.failedAt > 30000;
  if (!key || (key === nextDice.key && !retry)) return;
  nextDice.key = key;
  nextDice.failedAt = 0;
  // The same system asked again (arrival, its star's scan, the honk): the grid keeps what it shows until the new
  // answer (review 2026-12-11: it hid and showed three times in a few seconds, moving the section each time).
  if (nextDice.name !== name) nextDice.value = null;
  nextDice.name = name;
  /*
    A failure counts only while it is still the system asked for (review 2026-12-11 H3: system A's late failure marked
    B), and brings a re-render half a minute later: the section renders only when its fields change, so parked with
    nothing moving the retry never came.
  */
  const failed = () => {
    if (nextDice.key !== key) return;
    nextDice.failedAt = Date.now();
    setTimeout(diceChanged, 30_500);
  };
  const q = "name=" + encodeURIComponent(name) + (address != null ? "&address=" + address : "");
  fetch(api("/api/hud/next-dice?" + q), { cache: "no-store" })
    .then((r) => {
      if (!r.ok) failed();
      return r.ok ? (r.json() as Promise<NextJumpDiceDTO>) : null;
    })
    .then((j) => {
      // A newer system was asked for meanwhile: this answer is not for it.
      if (nextDice.key !== key) return;
      if (j || nextDice.name !== name) nextDice.value = j;
      diceChanged();
    })
    .catch(failed);
}

function DiceCell({ k, c, wide }: { k: string; c: NextJumpDiceCell | null; wide?: boolean }) {
  return (
    <div
      className={"jump__dice-c" + (c && c.from === "dice" ? " jump__dice-c--dice" : "") + (c?.band ? " jump__dice-c--band-" + c.band : "") + (wide ? " jump__dice-c--wide" : "")}
      title={c ? c.title : undefined}
    >
      <span className="jump__dice-k">{k}</span> <span className="jump__dice-v">{c ? c.text : "—"}</span>
    </div>
  );
}

function NextDice({ d }: { d: HudSnapshot }) {
  useSyncExternalStore(
    (l) => {
      diceListeners.add(l);
      return () => diceListeners.delete(l);
    },
    () => diceRev,
  );
  const on = pref("edexoHudNextDice", "0") === "1";
  const jt = d.jumpTarget;
  const name = jt && jt.starSystem ? jt.starSystem : "";
  const address = jt && Number.isSafeInteger(jt.systemAddress) ? jt.systemAddress : null;
  // Asked again on arrival and when the honk counts the bodies (review 2026-12-10): real values replace the dice.
  const ds = d.dScanBodies;
  // And at every eighth of its bodies: the chances of biology and of a valuable world are those of the bodies left.
  const honk = jt && jt.arrived && ds && ds.systemName === name ? `${ds.total}:${ds.total ? Math.floor((8 * ds.found) / ds.total) : ""}` : "";
  const key = name ? name + "|" + (address ?? "") + "|" + (jt && jt.arrived ? 1 : 0) + "|" + honk : "";
  useLayoutEffect(() => {
    if (on) askNextDice(key, name, address);
  });
  // By name: the same system asked again keeps what it shows until the new answer (askNextDice).
  const v = on && name && nextDice.name === name ? nextDice.value : null;
  const any = !!v && !!(v.age || v.bodies || v.metal || v.birthMass || v.nebula);
  return (
    <div className="jump__dice" data-f="dice" hidden={!any}>
      {any ? (
        <>
          <DiceCell k="Age" c={v!.age} />
          <DiceCell k="Bodies" c={v!.bodies} />
          <DiceCell k="Metal" c={v!.metal} />
          <DiceCell k="Birth mass" c={v!.birthMass} />
          {v!.biology ? <DiceCell k="Biology" c={v!.biology} /> : null}
          {v!.worlds ? <DiceCell k="ELW/WW/AW" c={v!.worlds} /> : null}
          {v!.tectonicas ? <DiceCell k="Stratum Tectonicas" c={v!.tectonicas} wide /> : null}
          {v!.nebula ? <DiceCell k="Planetary nebula" c={v!.nebula} wide /> : null}
        </>
      ) : null}
    </div>
  );
}

function Jump({ d }: { d: HudSnapshot }) {
  const jt = d.jumpTarget as JumpTarget | null | undefined;
  const has = !!(jt && jt.starSystem);
  const k = has ? starKind(jt!.starClass) : null;
  const src = (has && jt!.source) || "jump";
  const status = !has
    ? "No jump"
    : src === "target"
      ? "Targeted"
      : src === "route"
        ? "Next on route"
        : jt!.arrived
          ? "Arrived"
          : "Jumping";
  /*
    The triangle keeps its star-class colour. An earlier version turned it blue for an unvisited
    system and the owner asked for it back: the colour there already answers "is there fuel",
    which is the question the triangle exists for. The note below carries the other fact in words.
  */
  const boxCls = !has ? "jump jump--none" : "jump jump--" + k!.kind + (jt!.arrived ? " jump--arrived" : "") + " jump--src-" + src;
  return (
    <>
      <Head title="Next jump" status={status} />
      <div className={boxCls} data-f="jump">
        <div className="jump__tri" data-f="tri" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d="M12 3 22 20H2Z" />
            <path className="jump__mark" d="M12 9v5M12 16.5v1" />
          </svg>
        </div>
        <div className="jump__body">
          <div className="hud-big jump__sys" data-f="sys">
            {has ? jt!.starSystem : "—"}
          </div>
          <div className="jump__cls">
            <span className="jump__star" data-f="star">
              {has ? k!.label : "—"}
            </span>
            <span className="jump__note" data-f="note">
              {has ? k!.note : ""}
            </span>
          </div>
          <Discovered jt={has ? jt! : null} />
          <div className="jump__disc jump__disc--there" data-f="there" hidden={!atDestination(d)}>
            Arrived at destination
          </div>
        </div>
      </div>
      <RouteStrip d={d} />
      <NextDice d={d} />
      <UnsavedRoute d={d} />
      <NeutronLive d={d} />
      <RefuelBar d={d} />
      <FsdHealth d={d} />
      <BoxelCopied d={d} />
      <NextBoxel d={d} />
      <NextHunt d={d} />
    </>
  );
}

export const jump: HudSection = {
  // What it reads of the snapshot: drawn again only when one of these changed (Panel.tsx; tests/hudSectionKeys.test.tsx).
  keys: ["boxelCopied", "currentSystemAddress", "dScanBodies", "fsdHealth", "huntRev", "jumpTarget", "jumponium", "liveShipFuelRange", "navRouteUnsaved", "neutronLive", "remainingJumpsInRoute"],
  title: "Next jump",
  render: (d) => <Jump d={d} />,
};
